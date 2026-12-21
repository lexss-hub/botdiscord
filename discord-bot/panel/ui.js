// Components V2 helpers: every message the bot sends is a container with text, separators and buttons.
const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MessageFlags,
} = require('discord.js');

const COLORS = Object.freeze({
  dark: 0x1e1f22, gray: 0x2b2d31, red: 0xe11d2e, green: 0x3ba55d, orange: 0xfaa61a, blurple: 0x5865f2, teal: 0x0f6b73,
});

// Discord caps the TOTAL text of one Components V2 message at 4000 characters; stay safely below.
const TEXT_BUDGET = 3800;
const NOTE = '\n… (output truncated)';

const code = (v) => `\`${String(v ?? '—').replace(/`/g, "'").slice(0, 200)}\``;
const esc = (v) => String(v ?? '—').replace(/([\\*_`~|>#[\]])/g, '\\$1');
const ts = (value, style = 'R') => {
  if (!value) return '—';
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(ms) ? '—' : `<t:${Math.floor(ms / 1000)}:${style}>`;
};
const maskKey = (key) => {
  const k = String(key ?? '');
  if (k.length <= 10) return `${k.slice(0, 2)}…`;
  return `${k.slice(0, 6)}…${k.slice(-4)}`;
};

class Card {
  /** @param {{title?:string, color?:number|null, footer?:string|false}} opts color null = no accent bar */
  constructor({ title, color = COLORS.gray, footer = 'Lexs Hub' } = {}) {
    this.color = color;
    this.footer = footer;
    this.blocks = [];
    if (title) this.blocks.push({ type: 'text', content: `## ${title}` });
  }

  text(content) {
    if (content) this.blocks.push({ type: 'text', content: String(content) });
    return this;
  }

  sep() {
    this.blocks.push({ type: 'separator' });
    return this;
  }

  rows(...rows) {
    for (const r of rows.flat()) this.blocks.push({ type: 'row', row: r });
    return this;
  }

  layout(now = Date.now()) {
    const footerText = this.footer ? `-# ${this.footer} • <t:${Math.floor(now / 1000)}:R>` : null;
    const total = this.blocks.filter((b) => b.type === 'text').reduce((n, b) => n + b.content.length, 0);
    const overflow = total + (footerText?.length ?? 0) > TEXT_BUDGET;
    let remaining = TEXT_BUDGET - (footerText?.length ?? 0) - (overflow ? NOTE.length : 0);

    const out = [];
    let lastText = -1;
    for (const b of this.blocks) {
      if (b.type !== 'text') {
        out.push(b);
        continue;
      }
      if (remaining <= 0) continue;
      let content = b.content.length > remaining ? `${b.content.slice(0, Math.max(0, remaining - 1))}…` : b.content;
      if ((content.match(/```/g) || []).length % 2 === 1) content += '\n```'; // never leave a code fence open
      remaining -= b.content.length > content.length ? remaining : content.length;
      out.push({ type: 'text', content });
      lastText = out.length - 1;
    }
    if (overflow && lastText >= 0) out[lastText] = { type: 'text', content: out[lastText].content + NOTE };
    if (footerText) out.push({ type: 'separator' }, { type: 'text', content: footerText });
    return { accent: this.color, blocks: out };
  }

  plainText(now) {
    return this.layout(now).blocks.filter((b) => b.type === 'text').map((b) => b.content).join('\n');
  }
}

const card = (opts) => new Card(opts);

function toContainer(c) {
  const { accent, blocks } = c.layout();
  const container = new ContainerBuilder();
  if (accent !== null && accent !== undefined) container.setAccentColor(accent);
  for (const b of blocks) {
    if (b.type === 'text') container.addTextDisplayComponents(new TextDisplayBuilder().setContent(b.content));
    else if (b.type === 'separator') container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    else container.addActionRowComponents(b.row);
  }
  return container;
}

/** Message payload for one or more cards. V2 messages cannot carry `content` or `embeds`. */
const ui = (...cards) => ({ components: cards.map(toContainer), flags: MessageFlags.IsComponentsV2 });
/** Same, ephemeral (for replies that are not deferred). */
const uiEphemeral = (...cards) => ({ ...ui(...cards), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });

const successCard = (title, body) => card({ title: `✅ ${title}`, color: COLORS.green }).text(body);
const infoCard = (title, body) => card({ title: `ℹ️ ${title}`, color: COLORS.dark }).text(body);
const warnCard = (title, body) => card({ title: `⚠️ ${title}`, color: COLORS.orange }).text(body);
const errorCard = (title, body) => card({ title: `❌ ${title}`, color: COLORS.red }).text(body);

module.exports = {
  COLORS, TEXT_BUDGET, Card, card, toContainer, ui, uiEphemeral,
  successCard, infoCard, warnCard, errorCard, code, esc, ts, maskKey,
};
