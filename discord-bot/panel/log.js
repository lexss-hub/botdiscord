const { card, ui, code } = require('./ui');

/** Audit log to the configured log channel (as a Components V2 message). Never throws, never pings. */
function createLogger({ client, settings }) {
  return async function log({ title, executor, target, action, extra }) {
    console.log(`[panel] ${title} | ${executor ?? 'system'} -> ${target ?? '-'} | ${action ?? ''} ${extra ?? ''}`.trim());
    const channelId = settings.get('log_channel');
    if (!channelId) return false;
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased?.() || typeof channel.send !== 'function') return false;
      const c = card({ title, color: 0x2b2d31 }).text(
        [`• **Executor:** ${code(executor ?? 'System')}`, `• **Target:** ${code(target ?? '-')}`, `• **Action:** ${code(action ?? '-')}`, extra ? `• **Extra:** ${code(extra)}` : null]
          .filter(Boolean).join('\n'),
      );
      await channel.send({ ...ui(c), allowedMentions: { parse: [] } });
      return true;
    } catch (err) {
      console.error('[panel] could not post to the log channel:', err.message);
      return false;
    }
  };
}

module.exports = { createLogger };
