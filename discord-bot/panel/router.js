const { randomBytes } = require('crypto');
const { DiscordAPIError, MessageFlags } = require('discord.js');
const { commandMap, accessOf } = require('./commands');
const { IDS } = require('./panel');
const { ui, uiEphemeral, errorCard, warnCard, infoCard } = require('./ui');

const PANEL_IDS = new Set(Object.values(IDS));
const PER_USER_PER_MINUTE = 40;

/** Refusals that are the user's doing, not bugs: shown plainly and not logged as errors. */
class Refusal extends Error {
  constructor(title, message) {
    super(message);
    this.title = title;
  }
}

/**
 * Claims the interactions that belong to the panel add-on (its slash commands and `panel:*` buttons/modal),
 * so the original bot never sees them. Everything else is left for index.js.
 */
function createRouter({ whenReady }) {
  const cooldowns = new Map();
  const windows = new Map();

  function claims(interaction) {
    if (interaction.isChatInputCommand?.()) return commandMap.has(interaction.commandName);
    if (interaction.isButton?.() || interaction.isModalSubmit?.()) return PANEL_IDS.has(interaction.customId);
    return false;
  }

  function enforceLimits(userId, label, cooldownMs) {
    const now = Date.now();
    const until = cooldowns.get(`${userId}:${label}`) ?? 0;
    if (until > now) throw new Refusal('Slow down', `Please wait ${Math.ceil((until - now) / 1000)}s before doing that again.`);
    const recent = (windows.get(userId) ?? []).filter((t) => t > now - 60_000);
    if (recent.length >= PER_USER_PER_MINUTE) throw new Refusal('Slow down', 'You are sending actions too quickly. Try again in a minute.');
    recent.push(now);
    windows.set(userId, recent);
    if (cooldownMs > 0) cooldowns.set(`${userId}:${label}`, now + cooldownMs);
    if (windows.size > 5000) for (const [u, list] of windows) if (!list.some((t) => t > now - 60_000)) windows.delete(u);
  }

  async function deliver(interaction, cardPayload) {
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply({ ...cardPayload, allowedMentions: { parse: [] } });
      else await interaction.reply({ ...uiEphemeralFrom(cardPayload), allowedMentions: { parse: [] } });
    } catch (err) {
      console.error('[panel] could not answer the interaction:', err.message);
    }
  }
  const uiEphemeralFrom = (payload) => ({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });

  async function handle(interaction) {
    try {
      const ctx = await whenReady();
      if (!interaction.inGuild?.() || !interaction.guildId) throw new Refusal('Server only', 'Use this inside the server.');

      let run;
      let cooldownMs = 1500;
      let defer = true;
      if (interaction.isChatInputCommand()) {
        const def = commandMap.get(interaction.commandName);
        const access = accessOf(interaction, ctx.settings);
        if (def.access === 'owner' && !access.owner) throw new Refusal('Permission denied', 'This command is for the server owner role or administrators.');
        if (def.access === 'staff' && !access.staff) throw new Refusal('Permission denied', 'This command is for staff only.');
        run = () => def.run(interaction, ctx);
        enforceLimits(interaction.user.id, `cmd:${interaction.commandName}`, cooldownMs);
      } else {
        const route = ctx.routes[interaction.customId];
        if (!route) throw new Refusal('Unavailable', 'That button is no longer available.');
        cooldownMs = route.cooldownMs ?? cooldownMs;
        defer = route.defer !== false;
        run = () => route.run(interaction, ctx);
        enforceLimits(interaction.user.id, route.label, cooldownMs);
      }

      if (defer) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await run();
      if (defer && !interaction.replied) await interaction.editReply(ui(infoCard('Done', 'Finished without output.')));
    } catch (err) {
      if (err instanceof DiscordAPIError && (err.code === 10062 || err.code === 10015)) return; // interaction expired
      if (err instanceof Refusal) return deliver(interaction, ui(warnCard(err.title, err.message)));
      const ref = randomBytes(3).toString('hex');
      console.error(`[panel] error ref ${ref}:`, err);
      const permission = err instanceof DiscordAPIError && [50013, 50001].includes(err.code);
      return deliver(interaction, ui(errorCard(
        permission ? 'Missing Permission' : 'Something Went Wrong',
        permission ? 'I am missing a Discord permission for that. Check my role (View Channel, Send Messages, Manage Roles).' : `Please try again. If it keeps happening, tell staff this reference: \`${ref}\`.`,
      )));
    }
    return undefined;
  }

  return { claims, handle };
}

module.exports = { createRouter, Refusal };
