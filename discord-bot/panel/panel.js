const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, DiscordAPIError,
} = require('discord.js');
const {
  card, ui, COLORS, code, ts, maskKey, successCard, warnCard, errorCard, infoCard,
} = require('./ui');
const { buildScript } = require('./keys');
const { channelLink } = require('./settings');

const IDS = Object.freeze({
  script: 'panel:script',
  redeem: 'panel:redeem',
  role: 'panel:role',
  hwid: 'panel:hwid',
  info: 'panel:info',
  redeemModal: 'panel:redeem_modal',
  copyScript: 'panel:copy_script',
});

const secondary = (id, label) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Secondary);

/** The public panel message (see the screenshot): title, intro, divider, five buttons. No accent bar, no footer. */
function buildPanelCard(name) {
  return card({ title: `${name} Control Panel`, color: null, footer: false })
    .text(`Manage your script access for ${name} project.\n\nAlready a buyer? Use the buttons below to get your script, redeem your key, or reset your HWID.`)
    .sep()
    .rows(new ActionRowBuilder().addComponents(
      secondary(IDS.script, 'Get Script'),
      secondary(IDS.redeem, 'Redeem Key'),
      secondary(IDS.role, 'Get Role'),
      secondary(IDS.hwid, 'Reset HWID'),
      secondary(IDS.info, 'Info Premium'),
    ));
}

const day = (d) => new Date(d).toISOString().slice(0, 10);

function statusText(summary) {
  if (summary.state === 'active') {
    const k = summary.best;
    return k.isWhitelisted || !k.expiresAt ? 'Active (Lifetime)' : `Active (until ${day(k.expiresAt)})`;
  }
  if (summary.state === 'expired') return `Expired (${day(summary.best.expiresAt)})`;
  if (summary.state === 'blacklisted') return 'Blacklisted';
  return 'Unlinked / No Active License';
}

/** The four bullet lines from the screenshot. */
function accountLines({ user, member, summary, premiumRoleId }) {
  const hasRole = Boolean(premiumRoleId && member?.roles?.cache?.has(premiumRoleId));
  return [
    `• **User:** <@${user.id}> (${code(user.username)})`,
    `• **Discord ID:** ${code(user.id)}`,
    `• **Account Status:** ${code(statusText(summary))}`,
    `• **Premium Role:** ${code(hasRole ? 'Granted' : 'Not Found')}`,
  ].join('\n');
}

function entryButtons(settings, guildId, summary) {
  if (summary.state === 'blacklisted') return null;
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(IDS.redeem).setLabel('Redeem Key').setStyle(ButtonStyle.Primary));
  const buy = channelLink(guildId, settings.get('buy_channel'));
  if (buy) row.addComponents(new ButtonBuilder().setLabel('Get Key / Buy').setStyle(ButtonStyle.Link).setURL(buy));
  return row;
}

/**
 * The card from the screenshot. With `action` it is the refusal shown when someone presses
 * Get Script / Get Role / Reset HWID without a redeemed key.
 */
function noLicenseCard({ user, member, summary, settings, guildId, action }) {
  const lines = accountLines({ user, member, summary, premiumRoleId: settings.get('premium_role') });
  const explain = {
    none: 'No Premium License Key is currently linked to this Discord account.\nIf you already own a key, please click the **Redeem Key** button below to link it.',
    expired: 'Your Premium License Key has expired.\nAfter renewing, click the **Redeem Key** button below to link your new key.',
    blacklisted: 'This Discord account is blacklisted from Premium access. Contact the staff if you think this is a mistake.',
  }[summary.state] ?? '';
  const c = card({ title: action ? `Access Denied: ${action}` : 'Premium User Information', color: action ? COLORS.red : COLORS.orange, footer: false })
    .text(lines);
  if (action && summary.state !== 'blacklisted') c.text(`You must redeem a valid Premium key before you can use **${action}**.`);
  c.text(explain);
  const row = entryButtons(settings, guildId, summary);
  if (row) c.sep().rows(row);
  return c;
}

/** Info Premium for someone who does have an active key. */
function activeInfoCard({ user, member, summary, settings }) {
  const k = summary.best;
  const devices = (k.hwid || '').split(',').filter(Boolean).length;
  const lines = [
    accountLines({ user, member, summary, premiumRoleId: settings.get('premium_role') }),
    `• **License Key:** ${code(maskKey(k.id))}${summary.active.length > 1 ? ` (+${summary.active.length - 1} more)` : ''}`,
    `• **Devices:** ${code(`${devices}/${k.hwidLimit ?? 1}`)}`,
    `• **Roblox Account:** ${code(k.usedBy || 'Not activated yet')}`,
  ].join('\n');
  return card({ title: 'Premium User Information', color: COLORS.green, footer: false })
    .text(lines)
    .text('Your Premium License is active. Press **Get Script** on the panel to receive your loader.');
}

async function grantRole(interaction, settings) {
  const roleId = settings.get('premium_role');
  if (!roleId) return { ok: false, text: 'No premium role is configured yet (an owner can set it with `/config`).' };
  if (interaction.member?.roles?.cache?.has(roleId)) return { ok: true, text: `You already have <@&${roleId}>.` };
  try {
    await interaction.member.roles.add(roleId, 'Lexs Hub: redeemed key');
    return { ok: true, text: `You received <@&${roleId}>.` };
  } catch (err) {
    if (err instanceof DiscordAPIError && [50013, 50001, 10011].includes(err.code)) {
      return { ok: false, text: 'I could not give the role. A server admin must give me **Manage Roles** and move my role above the premium role.' };
    }
    throw err;
  }
}

function createPanelHandlers({ keys, settings, log }) {
  const guildIdOf = (i) => i.guildId;

  async function requireLicense(interaction, action) {
    const summary = await keys.accountSummary(interaction.user.id);
    if (summary.state === 'active') return { summary };
    await interaction.editReply(ui(noLicenseCard({
      user: interaction.user, member: interaction.member, summary, settings, guildId: guildIdOf(interaction), action,
    })));
    return null;
  }

  const scriptCard = (key) => {
    const script = buildScript(key, settings.get('script_url'));
    return { script, card: card({ title: 'Your Script', color: COLORS.teal, footer: false })
      .text(`Key: ${code(maskKey(key))}\nCopy the script below and run it in your executor. The key is already inside, so the key UI is skipped.\n\`\`\`lua\n${script}\n\`\`\``)
      .rows(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(IDS.copyScript).setLabel('Copy (Mobile)').setStyle(ButtonStyle.Secondary))) };
  };

  return {
    async script(interaction) {
      const ok = await requireLicense(interaction, 'Get Script');
      if (!ok) return;
      await interaction.editReply(ui(scriptCard(ok.summary.best.id).card));
    },

    /** Mobile users copy raw text, so this sends the script without a code fence. */
    async copyScript(interaction) {
      const ok = await requireLicense(interaction, 'Get Script');
      if (!ok) return;
      const { script } = scriptCard(ok.summary.best.id);
      await interaction.editReply(ui(card({ title: 'Mobile Copy', color: COLORS.teal, footer: false }).text(script)));
    },

    async showRedeemModal(interaction) {
      const modal = new ModalBuilder().setCustomId(IDS.redeemModal).setTitle('Redeem Key').addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('key_input').setLabel('Your license key').setPlaceholder('LEXS-XXXXXX-XXXXXX-XXXXXX')
            .setStyle(TextInputStyle.Short).setMinLength(6).setMaxLength(64).setRequired(true),
        ),
      );
      await interaction.showModal(modal);
    },

    async redeemSubmit(interaction) {
      const raw = interaction.fields.getTextInputValue('key_input');
      const result = await keys.redeem({ userId: interaction.user.id, discordTag: interaction.user.tag ?? interaction.user.username, rawKey: raw });
      if (!result.ok) {
        const msg = {
          invalid: ['Invalid Key', 'That key does not exist or is not written correctly. Check it and try again.'],
          used: ['Key Already Used', 'This key has already been redeemed.'],
          blacklisted: ['Blacklisted', 'This Discord account is blacklisted and cannot redeem keys.'],
          busy: ['Try Again', 'The system is busy right now. Please press Redeem Key again in a few seconds.'],
        }[result.reason] ?? ['Could Not Redeem', 'Something went wrong. Please try again.'];
        return interaction.editReply(ui(errorCard(msg[0], msg[1])));
      }
      const role = await grantRole(interaction, settings);
      await log({ title: 'REDEEM', executor: interaction.user.tag ?? interaction.user.username, target: maskKey(result.key), action: 'Redeem', extra: role.ok ? 'Role granted' : 'Role NOT granted' });
      const c = successCard('Key Redeemed', 'Your key is now linked to your Discord account.')
        .text([
          `• **Key:** ${code(maskKey(result.key))}`,
          `• **Expires:** ${code(result.expiresAt ? day(result.expiresAt) : 'Never (lifetime)')}`,
          `• **Role:** ${role.text}`,
        ].join('\n'))
        .text('Next: press **Get Script** on the panel. The key activates the first time you run the script in Roblox.');
      return interaction.editReply(ui(c));
    },

    async role(interaction) {
      const ok = await requireLicense(interaction, 'Get Role');
      if (!ok) return;
      const r = await grantRole(interaction, settings);
      await interaction.editReply(ui(r.ok ? successCard('Premium Role', r.text) : warnCard('Role Not Assigned', r.text)));
    },

    async hwid(interaction) {
      const ok = await requireLicense(interaction, 'Reset HWID');
      if (!ok) return;
      const r = await keys.resetHwid(interaction.user.id);
      if (r.ok) {
        await log({ title: 'HWID RESET', executor: interaction.user.tag ?? interaction.user.username, target: maskKey(ok.summary.best.id), action: 'Reset', extra: `${r.count} key(s)` });
        return interaction.editReply(ui(successCard('HWID Reset', `Your device registration was cleared (${r.count} key${r.count > 1 ? 's' : ''}). Run the script on your new device now to register it.`)));
      }
      const by = {
        nothing: () => infoCard('Nothing To Reset', 'No device is registered on your key yet. Run the script once in Roblox first.'),
        cooldown: () => warnCard('Reset On Cooldown', `You can reset your HWID again ${ts(r.retryAt)}.`),
      }[r.reason];
      return interaction.editReply(ui(by ? by() : errorCard('Could Not Reset', 'Please try again later.')));
    },

    async info(interaction) {
      const summary = await keys.accountSummary(interaction.user.id);
      const base = { user: interaction.user, member: interaction.member, summary, settings, guildId: guildIdOf(interaction) };
      await interaction.editReply(ui(summary.state === 'active' ? activeInfoCard(base) : noLicenseCard(base)));
    },
  };
}

/** customId -> routing info used by the interaction router. */
function panelRoutes(h) {
  return {
    [IDS.script]: { run: h.script, cooldownMs: 5000, label: 'panel script' },
    [IDS.copyScript]: { run: h.copyScript, cooldownMs: 3000, label: 'panel copy-script' },
    [IDS.redeem]: { run: h.showRedeemModal, cooldownMs: 2000, defer: false, label: 'panel redeem' },
    [IDS.redeemModal]: { run: h.redeemSubmit, cooldownMs: 8000, label: 'panel redeem-submit' },
    [IDS.role]: { run: h.role, cooldownMs: 5000, label: 'panel role' },
    [IDS.hwid]: { run: h.hwid, cooldownMs: 8000, label: 'panel hwid' },
    [IDS.info]: { run: h.info, cooldownMs: 3000, label: 'panel info' },
  };
}

module.exports = { IDS, buildPanelCard, noLicenseCard, activeInfoCard, accountLines, statusText, createPanelHandlers, panelRoutes };
