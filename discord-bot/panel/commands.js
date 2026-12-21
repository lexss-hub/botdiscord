const { SlashCommandBuilder, InteractionContextType, PermissionFlagsBits, ChannelType } = require('discord.js');
const {
  card, ui, COLORS, code, esc, ts, maskKey, successCard, warnCard, errorCard, infoCard,
} = require('./ui');
const { buildPanelCard } = require('./panel');
const { NAMES, DEFINITIONS } = require('./settings');

const base = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description).setContexts(InteractionContextType.Guild);
const userOpt = (o, desc = 'User') => o.setName('user').setDescription(desc).setRequired(true);
const who = (u) => u.tag ?? u.username;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
const reply = (interaction, ...cards) => interaction.editReply(ui(...cards));

/** Owner = Administrator permission or the owner role. Staff = owner or the staff role. */
function accessOf(interaction, settings) {
  const hasRole = (id) => Boolean(id && interaction.member?.roles?.cache?.has(id));
  const owner = Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) || hasRole(settings.get('owner_role'));
  return { owner, staff: owner || hasRole(settings.get('staff_role')) };
}

function formatSetting(name, value, settings) {
  const def = DEFINITIONS[name];
  if (value === null || value === undefined) return '`not set`';
  if (def.type === 'role') return `<@&${value}>`;
  if (def.type === 'channel') return `<#${value}>`;
  return code(String(value).length > 70 ? `${String(value).slice(0, 69)}…` : value);
}

const defs = [];
const add = (def) => defs.push(def);

// ======================= staff: whitelist / blacklist =======================
add({
  access: 'staff',
  builder: base('whitelist', 'Manage whitelist')
    .addSubcommand((s) => s.setName('add').setDescription('Add user').addUserOption((o) => userOpt(o)))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove user').addUserOption((o) => userOpt(o)))
    .addSubcommand((s) => s.setName('list').setDescription('List whitelist')),
  async run(interaction, { keys, models, log }) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const rows = await models.Whitelist.findAll({ limit: 40, order: [['addedAt', 'DESC']] });
      const lines = rows.map((d, i) => `${i + 1}. **${esc(d.discordTag)}** — ${code(d.key)}`).join('\n') || 'Empty';
      return reply(interaction, card({ title: 'Whitelist', color: COLORS.dark }).text(lines));
    }
    const target = interaction.options.getUser('user', true);
    if (sub === 'add') {
      const r = await keys.whitelistAdd({ userId: target.id, discordTag: who(target), addedBy: who(interaction.user) });
      if (!r.ok) return reply(interaction, warnCard('Already Whitelisted', `${esc(who(target))} is already whitelisted.`));
      await log({ title: 'WHITELIST ADD', executor: who(interaction.user), target: who(target), action: 'Add', extra: `Key ${maskKey(r.key)}` });
      return reply(interaction, successCard('Whitelisted', `**${esc(who(target))}** was whitelisted.\nKey: ${code(r.key)}`));
    }
    const r = await keys.whitelistRemove(target.id);
    if (!r.ok) return reply(interaction, warnCard('Not Whitelisted', `${esc(who(target))} is not on the whitelist.`));
    await log({ title: 'WHITELIST REMOVE', executor: who(interaction.user), target: who(target), action: 'Remove' });
    return reply(interaction, successCard('Removed', `**${esc(who(target))}** was removed from the whitelist.`));
  },
});

add({
  access: 'staff',
  builder: base('blacklist', 'Manage blacklist')
    .addSubcommand((s) => s.setName('add').setDescription('Add user (deletes their keys and whitelist entry)').addUserOption((o) => userOpt(o))
      .addStringOption((o) => o.setName('reason').setDescription('Reason').setMaxLength(100)))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove user').addUserOption((o) => userOpt(o)))
    .addSubcommand((s) => s.setName('list').setDescription('List blacklist')),
  async run(interaction, { keys, models, log }) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const rows = await models.Blacklist.findAll({ limit: 40, order: [['addedAt', 'DESC']] });
      const lines = rows.map((d, i) => `${i + 1}. **${esc(d.discordTag)}** (${code(d.userId)})${d.reason ? ` — ${esc(d.reason)}` : ''}`).join('\n') || 'Empty';
      return reply(interaction, card({ title: 'Blacklist', color: COLORS.dark }).text(lines));
    }
    const target = interaction.options.getUser('user', true);
    if (sub === 'add') {
      const r = await keys.blacklistAdd({ userId: target.id, discordTag: who(target), addedBy: who(interaction.user), reason: interaction.options.getString('reason') });
      if (!r.ok) return reply(interaction, warnCard('Already Blacklisted', `${esc(who(target))} is already blacklisted.`));
      await log({ title: 'BLACKLIST ADD', executor: who(interaction.user), target: who(target), action: 'Add', extra: `Keys deleted: ${r.deleted}` });
      return reply(interaction, successCard('Blacklisted', `**${esc(who(target))}** was blacklisted. ${r.deleted} key(s) deleted.`));
    }
    const r = await keys.blacklistRemove(target.id);
    if (!r.ok) return reply(interaction, warnCard('Not Blacklisted', `${esc(who(target))} is not blacklisted.`));
    await log({ title: 'BLACKLIST REMOVE', executor: who(interaction.user), target: who(target), action: 'Remove' });
    return reply(interaction, successCard('Unblacklisted', `**${esc(who(target))}** was removed from the blacklist.`));
  },
});

// ======================= staff: keys =======================
add({
  access: 'staff',
  builder: base('genkey', 'Generate keys (users redeem them with the panel)')
    .addIntegerOption((o) => o.setName('amount').setDescription('How many keys (1-50)').setRequired(true).setMinValue(1).setMaxValue(50))
    .addIntegerOption((o) => o.setName('days').setDescription('Valid for this many days after redeem (empty = lifetime)').setMinValue(1).setMaxValue(3650))
    .addUserOption((o) => o.setName('user').setDescription('Send the keys to this user by DM')),
  async run(interaction, { keys, log }) {
    const amount = interaction.options.getInteger('amount', true);
    const days = interaction.options.getInteger('days');
    const target = interaction.options.getUser('user');
    const list = await keys.generateKeys({ amount, days, createdBy: who(interaction.user) });
    await log({ title: 'GENKEY', executor: who(interaction.user), target: target ? who(target) : 'Channel', action: 'Generate', extra: `Amount: ${amount}${days ? `, ${days} days` : ', lifetime'}` });

    const keyCard = card({ title: 'Generated Keys', color: COLORS.green })
      .text(`${amount} key(s) · ${days ? `valid ${days} day(s) after redeem` : 'lifetime'}\n\`\`\`\n${list.join('\n')}\n\`\`\``);
    if (target) {
      try {
        await target.send(ui(keyCard));
        return reply(interaction, successCard('Keys Sent', `Sent ${amount} key(s) to **${esc(who(target))}** by DM.`));
      } catch {
        return reply(interaction, warnCard('DM Failed', `Could not DM ${esc(who(target))}. The keys are below.`), keyCard);
      }
    }
    return reply(interaction, keyCard);
  },
});

add({
  access: 'staff',
  builder: base('removekey', 'Remove a user\'s keys (whitelist keys are kept)').addUserOption((o) => userOpt(o)),
  async run(interaction, { keys, log }) {
    const target = interaction.options.getUser('user', true);
    const { removed } = await keys.removeKeys(target.id);
    await log({ title: 'REMOVE KEY', executor: who(interaction.user), target: who(target), action: 'Remove', extra: `${removed} key(s)` });
    return reply(interaction, removed ? successCard('Keys Removed', `Removed ${removed} key(s) from **${esc(who(target))}**.`) : infoCard('Nothing Removed', `${esc(who(target))} has no removable keys. Whitelisted users are managed with \`/whitelist remove\`.`));
  },
});

add({
  access: 'staff',
  builder: base('sethwidlimit', 'Set how many devices a user\'s keys allow')
    .addUserOption((o) => userOpt(o))
    .addIntegerOption((o) => o.setName('limit').setDescription('Devices (1-10)').setRequired(true).setMinValue(1).setMaxValue(10)),
  async run(interaction, { keys, log }) {
    const target = interaction.options.getUser('user', true);
    const limit = interaction.options.getInteger('limit', true);
    const { changed } = await keys.setHwidLimit(target.id, limit);
    if (!changed) return reply(interaction, warnCard('No Keys', `${esc(who(target))} has no keys.`));
    await log({ title: 'SET HWID LIMIT', executor: who(interaction.user), target: who(target), action: `Limit ${limit}` });
    return reply(interaction, successCard('HWID Limit Set', `**${esc(who(target))}** can now use ${limit} device(s) per key.`));
  },
});

add({
  access: 'staff',
  builder: base('checkkey', 'Show a user\'s keys, devices and Roblox activity').addUserOption((o) => userOpt(o)),
  async run(interaction, { keys, models }) {
    const target = interaction.options.getUser('user', true);
    const summary = await keys.accountSummary(target.id);
    const rows = await models.Key.findAll({ where: { userId: target.id }, limit: 5 });
    const head = `• **User:** <@${target.id}> (${code(target.username)})\n• **State:** ${code(summary.state)}`;
    if (rows.length === 0) return reply(interaction, card({ title: 'Key Check', color: COLORS.dark }).text(head).text('No key is linked to this user.'));
    const lines = rows.map((k) => {
      const devices = (k.hwid || '').split(',').filter(Boolean).length;
      const expiry = k.isWhitelisted || !k.expiresAt ? 'never' : day(k.expiresAt);
      return `${code(k.id)}\n   expires ${expiry} · devices ${devices}/${k.hwidLimit ?? 1} · activated in Roblox: ${k.isUsed ? 'yes' : 'no'}${k.usedBy ? ` · Roblox: ${esc(k.usedBy)}` : ''}${k.placeId ? ` · place ${k.placeId}` : ''}`;
    });
    return reply(interaction, card({ title: 'Key Check', color: COLORS.dark }).text(head).text(lines.join('\n')));
  },
});

add({
  access: 'staff',
  builder: base('resethwid', 'Reset a user\'s devices (no cooldown)').addUserOption((o) => userOpt(o)),
  async run(interaction, { keys, log }) {
    const target = interaction.options.getUser('user', true);
    const r = await keys.resetHwidAsStaff(target.id);
    if (!r.ok) return reply(interaction, warnCard('No Keys', `${esc(who(target))} has no keys.`));
    await log({ title: 'HWID RESET (STAFF)', executor: who(interaction.user), target: who(target), action: 'Reset', extra: `${r.count} key(s)` });
    return reply(interaction, successCard('HWID Reset', `Cleared the registered devices on ${r.count} key(s) of **${esc(who(target))}**.`));
  },
});

// ======================= staff: VIP role =======================
add({
  access: 'staff',
  builder: base('syncvip', 'Give the premium role to everyone with an active key')
    .addBooleanOption((o) => o.setName('remove_unlinked').setDescription('Also take the role away from members who have no active key')),
  async run(interaction, { keys, settings, log }) {
    const roleId = settings.get('premium_role');
    if (!roleId) return reply(interaction, warnCard('No Premium Role', 'Set one first with `/config set`.'));
    const removeUnlinked = interaction.options.getBoolean('remove_unlinked') ?? false;
    const guild = interaction.guild;
    const holders = new Set(await keys.activeKeyHolders());
    let added = 0; let already = 0; let gone = 0; let failed = 0; let removed = 0;

    for (const id of holders) {
      const member = await guild.members.fetch(id).catch(() => null);
      if (!member) { gone += 1; continue; }
      if (member.roles.cache.has(roleId)) { already += 1; continue; }
      try { await member.roles.add(roleId, 'Lexs Hub /syncvip'); added += 1; } catch { failed += 1; }
    }
    if (removeUnlinked) {
      await guild.members.fetch();
      for (const member of guild.members.cache.values()) {
        if (member.user.bot || holders.has(member.id) || !member.roles.cache.has(roleId)) continue;
        try { await member.roles.remove(roleId, 'Lexs Hub /syncvip (no active key)'); removed += 1; } catch { failed += 1; }
      }
    }
    await log({ title: 'SYNC VIP', executor: who(interaction.user), target: `<@&${roleId}>`, action: 'Sync', extra: `added ${added}, removed ${removed}, failed ${failed}` });
    return reply(interaction, successCard('VIP Role Synced', [
      `• **Key holders:** ${holders.size}`, `• **Role added:** ${added}`, `• **Already had it:** ${already}`,
      `• **Not in server:** ${gone}`, removeUnlinked ? `• **Role removed (no key):** ${removed}` : null, failed ? `• **Failed (check my permissions):** ${failed}` : null,
    ].filter(Boolean).join('\n')));
  },
});

add({
  access: 'staff',
  builder: base('listvip', 'List members who have the premium role but no active key'),
  async run(interaction, { keys, settings }) {
    const roleId = settings.get('premium_role');
    if (!roleId) return reply(interaction, warnCard('No Premium Role', 'Set one first with `/config set`.'));
    const holders = new Set(await keys.activeKeyHolders());
    await interaction.guild.members.fetch();
    const orphans = [...interaction.guild.members.cache.values()].filter((m) => !m.user.bot && m.roles.cache.has(roleId) && !holders.has(m.id));
    const lines = orphans.slice(0, 40).map((m, i) => `${i + 1}. <@${m.id}> (${code(m.user.username)})`).join('\n');
    return reply(interaction, card({ title: 'VIP Without Key', color: COLORS.dark })
      .text(orphans.length ? `${orphans.length} member(s) have <@&${roleId}> without an active key:\n${lines}${orphans.length > 40 ? `\n…and ${orphans.length - 40} more` : ''}` : 'Everyone with the premium role has an active key.'));
  },
});

add({
  access: 'staff',
  builder: base('stats', 'View key system statistics'),
  async run(interaction, { keys }) {
    const s = await keys.stats();
    return reply(interaction, card({ title: 'Key System Stats', color: COLORS.dark }).text([
      `• **Keys (redeemed):** ${s.total}`, `• **Active:** ${s.active}`, `• **Expired:** ${s.expired}`,
      `• **Activated in Roblox:** ${s.activatedInRoblox}`, `• **Generated, not redeemed yet:** ${s.unredeemed}`,
      `• **Whitelist:** ${s.whitelist}`, `• **Blacklist:** ${s.blacklist}`,
    ].join('\n')));
  },
});

// ======================= owner: panel + settings =======================
add({
  access: 'owner',
  builder: base('panel', 'Premium control panel')
    .addSubcommand((s) => s.setName('send').setDescription('Post the control panel (Get Script, Redeem Key, Get Role, Reset HWID, Info Premium)')
      .addChannelOption((o) => o.setName('channel').setDescription('Where to post it (default: this channel)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))),
  async run(interaction, { settings, log }) {
    const picked = interaction.options.getChannel('channel');
    const channel = picked ? await interaction.guild.channels.fetch(picked.id) : interaction.channel;
    const perms = channel?.permissionsFor(interaction.guild.members.me);
    if (!channel || !perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
      return reply(interaction, errorCard('Cannot Post There', 'I need View Channel and Send Messages in that channel.'));
    }
    const message = await channel.send({ ...ui(buildPanelCard(settings.get('panel_name'))), allowedMentions: { parse: [] } });
    await log({ title: 'PANEL POSTED', executor: who(interaction.user), target: `#${channel.name}`, action: 'Send' });
    return reply(interaction, successCard('Panel Posted', `The control panel is live in <#${channel.id}>. [Jump to message](${message.url})`));
  },
});

add({
  access: 'owner',
  builder: base('config', 'Change the panel settings without editing files')
    .addSubcommand((s) => s.setName('show').setDescription('Show all settings'))
    .addSubcommand((s) => s.setName('set').setDescription('Change a setting')
      .addStringOption((o) => o.setName('name').setDescription('Setting').setRequired(true).addChoices(...NAMES.map((n) => ({ name: n, value: n }))))
      .addStringOption((o) => o.setName('value').setDescription('New value (role/channel mention or ID, https link, number or text)').setRequired(true).setMaxLength(500)))
    .addSubcommand((s) => s.setName('reset').setDescription('Go back to the default of a setting')
      .addStringOption((o) => o.setName('name').setDescription('Setting').setRequired(true).addChoices(...NAMES.map((n) => ({ name: n, value: n }))))),
  async run(interaction, { settings, log }) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'show') {
      const lines = NAMES.map((n) => `• **${n}:** ${formatSetting(n, settings.get(n), settings)}${settings.isCustom(n) ? '' : ' _(default)_'}\n  -# ${DEFINITIONS[n].help}`);
      return reply(interaction, card({ title: 'Panel Settings', color: COLORS.dark }).text(lines.join('\n')));
    }
    const name = interaction.options.getString('name', true);
    if (sub === 'reset') {
      await settings.reset(name);
      await log({ title: 'CONFIG', executor: who(interaction.user), target: name, action: 'Reset' });
      return reply(interaction, successCard('Setting Reset', `${code(name)} is back to its default: ${formatSetting(name, settings.get(name), settings)}`));
    }
    const result = await settings.set(name, interaction.options.getString('value', true));
    if (!result.ok) return reply(interaction, errorCard('Invalid Value', result.error));
    await log({ title: 'CONFIG', executor: who(interaction.user), target: name, action: 'Set' });
    return reply(interaction, successCard('Setting Saved', `${code(name)} is now ${formatSetting(name, settings.get(name), settings)}`));
  },
});

const commandMap = new Map(defs.map((d) => [d.builder.name, d]));
const commandJson = () => defs.map((d) => d.builder.toJSON());

module.exports = { defs, commandMap, commandJson, accessOf, formatSetting };
