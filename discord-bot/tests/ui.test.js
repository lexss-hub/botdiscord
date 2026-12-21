const { test } = require('node:test');
const assert = require('node:assert/strict');
const { card, ui, toContainer, TEXT_BUDGET, maskKey, code } = require('../panel/ui');

const textLen = (c) => c.layout().blocks.filter((b) => b.type === 'text').reduce((n, b) => n + b.content.length, 0);

test('a card becomes a valid Components V2 container (real builders validate it)', () => {
  const payload = ui(card({ title: 'Hello', color: 0xfaa61a }).text('body').sep().text('more'));
  const json = payload.components[0].toJSON();
  assert.equal(json.type, 17);
  assert.equal(json.accent_color, 0xfaa61a);
  assert.deepEqual(json.components.map((c) => c.type), [10, 10, 14, 10, 14, 10]); // title, body, sep, more, sep, footer
  assert.ok(payload.flags & 32768, 'IS_COMPONENTS_V2 flag');
});

test('color null means no accent bar, footer false means no footer', () => {
  const json = toContainer(card({ title: 'Panel', color: null, footer: false }).text('x')).toJSON();
  assert.equal(json.accent_color, undefined);
  assert.ok(!JSON.stringify(json).includes('<t:'));
});

test('text never exceeds Discord\'s 4000-character total, and truncation announces itself', () => {
  const big = card({ title: 'Big' }).text('x'.repeat(10_000)).text('y'.repeat(5000));
  assert.ok(textLen(big) <= TEXT_BUDGET, String(textLen(big)));
  assert.match(big.plainText(), /output truncated/);
  const small = card({ title: 'Small' }).text('hi');
  assert.ok(!/truncated/.test(small.plainText()));
  assert.ok(toContainer(big).toJSON().components.length > 0);
});

test('a truncated code block is closed so the rest of the message does not turn into code', () => {
  const c = card({ title: 'Keys' }).text(`\`\`\`\n${'K'.repeat(6000)}\n\`\`\``);
  const text = c.plainText();
  const blocks = text.split('\n').filter((l) => l.startsWith('```')).length;
  assert.equal(blocks % 2, 0, 'even number of fences');
});

test('maskKey and code helpers', () => {
  assert.equal(maskKey('LEXS-ABCDEF-111111-222222'), 'LEXS-A…2222');
  assert.equal(maskKey('short'), 'sh…');
  assert.ok(!code('a`b').slice(1, -1).includes('`'));
});
