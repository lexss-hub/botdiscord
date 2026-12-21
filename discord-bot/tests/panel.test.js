const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MessageFlags } = require('discord.js');
const { makeTestDb } = require('./support/testdb');
const { inspect, fakeInteraction, permissionError } = require('./support/fakes');
const { createKeyService } = require('../panel/keys');
const { buildPanelCard, createPanelHandlers, panelRoutes, IDS } = require('../panel/panel');
const { toContainer, ui } = require('../panel/ui');

const U = '111111111111111111';
const PREMIUM_ROLE = '1434842978932752405';
let now = new Date('2026-06-01T00:00:00Z');

async function setup() {
  const t = await makeTestDb();
  const keys = createKeyService({ sequelize: t.sequelize, models: t.models, settings: t.settings, clock: () => now });
  const logs = [];
  const handlers = createPanelHandlers({ keys, settings: t.settings, log: async (e) => logs.push(e) });
  const redeemed = async (userId = U, days) => {
    const [k] = await keys.generateKeys({ amount: 1, days, createdBy: 'staff' });
    await keys.redeem({ userId, discordTag: 'buyer', rawKey: k });
    return k;
  };
  return { ...t, keys, handlers, logs, redeemed };
}

test('the panel message matches the screenshot: title, intro, divider, five grey buttons, no accent bar or footer', () => {
  const payload = ui(buildPanelCard('Lexs Hub'));
  const i = inspect(payload);
  assert.ok(payload.flags & MessageFlags.IsComponentsV2);
  assert.match(i.text, /## Lexs Hub Control Panel/);
  assert.match(i.text, /Manage your script access for Lexs Hub project\./);
  assert.match(i.text, /Already a buyer\? Use the buttons below to get your script, redeem your key, or reset your HWID\./);
  assert.deepEqual(i.buttons.map((b) => b.label), ['Get Script', 'Redeem Key', 'Get Role', 'Reset HWID', 'Info Premium']);
  assert.deepEqual(i.buttons.map((b) => b.id), [IDS.script, IDS.redeem, IDS.role, IDS.hwid, IDS.info]);
  assert.ok(i.buttons.every((b) => b.style === 2), 'all buttons are Secondary like the screenshot');
  assert.equal(i.accents[0], undefined, 'no coloured bar');
  assert.ok(!/<t:/.test(i.text), 'no timestamp footer');
  assert.ok(toContainer(buildPanelCard('x')).toJSON().components.length > 0, 'the real builder accepts it');
});

test('Info Premium without a key shows the card from the screenshot, with Redeem Key and Get Key / Buy', async () => {
  const { handlers } = await setup();
  const i = fakeInteraction({ username: 'lexszz' });
  const { settings } = await makeTestDb();
  await handlers.info(i);
  const r = i.last();
  assert.match(r.text, /## Premium User Information/);
  assert.match(r.text, /\*\*User:\*\* <@111111111111111111> \(`lexszz`\)/);
  assert.match(r.text, /\*\*Discord ID:\*\* `111111111111111111`/);
  assert.match(r.text, /\*\*Account Status:\*\* `Unlinked \/ No Active License`/);
  assert.match(r.text, /\*\*Premium Role:\*\* `Not Found`/);
  assert.match(r.text, /No Premium License Key is currently linked to this Discord account\./);
  assert.match(r.text, /click the \*\*Redeem Key\*\* button below to link it\./);
  assert.equal(r.accents[0], 0xfaa61a, 'orange bar like the screenshot');
  const redeem = r.buttons.find((b) => b.label === 'Redeem Key');
  const buy = r.buttons.find((b) => b.label === 'Get Key / Buy');
  assert.equal(redeem.style, 1, 'Redeem Key is the blurple primary button');
  assert.equal(redeem.id, IDS.redeem);
  assert.equal(buy.style, 5, 'Get Key / Buy is a link button');
  assert.equal(buy.url, `https://discord.com/channels/1421113462339272847/${settings.get('buy_channel')}`);
});

test('a key that was generated but NOT redeemed counts as no key', async () => {
  const { handlers, keys } = await setup();
  await keys.generateKeys({ amount: 1, createdBy: 'staff' }); // exists, but nobody redeemed it
  const i = fakeInteraction();
  await handlers.info(i);
  assert.match(i.last().text, /Unlinked \/ No Active License/);
});

test('Get Script, Get Role and Reset HWID are refused without a redeemed key', async () => {
  const { handlers, keys, models } = await setup();
  const [pending] = await keys.generateKeys({ amount: 1, createdBy: 'staff' });
  for (const [name, action] of [['script', 'Get Script'], ['role', 'Get Role'], ['hwid', 'Reset HWID'], ['copyScript', 'Get Script']]) {
    const i = fakeInteraction();
    await handlers[name](i);
    const r = i.last();
    assert.match(r.text, new RegExp(`## Access Denied: ${action}`), name);
    assert.match(r.text, /must redeem a valid Premium key/);
    assert.match(r.text, /Unlinked \/ No Active License/);
    assert.equal(r.accents[0], 0xe11d2e, 'red refusal');
    assert.ok(r.buttons.some((b) => b.label === 'Redeem Key'), 'offers the way forward');
    assert.ok(!/script_key|loadstring/.test(r.text), 'nothing about the script is revealed');
    assert.equal(i.member.roles.cache.size, 0, 'no role was granted');
  }
  assert.ok(await models.GeneratedKey.findByPk(pending), 'the unredeemed key was not touched');
});

test('expired keys and blacklisted users are refused too', async () => {
  const { handlers, redeemed, models } = await setup();
  await redeemed(U, 1);
  now = new Date('2026-06-05T00:00:00Z');
  const i = fakeInteraction();
  await handlers.script(i);
  assert.match(i.last().text, /Access Denied: Get Script/);
  assert.match(i.last().text, /Expired \(2026-06-02\)/);
  assert.match(i.last().text, /has expired/);
  now = new Date('2026-06-01T00:00:00Z');

  await models.Blacklist.create({ userId: '222222222222222222', discordTag: 'bad' });
  const b = fakeInteraction({ userId: '222222222222222222' });
  await handlers.hwid(b);
  assert.match(b.last().text, /blacklisted/i);
  assert.ok(!b.last().buttons.some((x) => x.label === 'Redeem Key'), 'blacklisted users get no redeem button');
});

test('Get Script returns script_key + loader in the exact format, with the key masked elsewhere', async () => {
  const { handlers, redeemed, settings } = await setup();
  await settings.set('script_url', 'https://example.com/loaders/main.lua');
  const key = await redeemed();
  const i = fakeInteraction();
  await handlers.script(i);
  const r = i.last();
  assert.ok(r.text.includes(`script_key="${key}";\nloadstring(game:HttpGet("https://example.com/loaders/main.lua"))()`));
  assert.match(r.text, /```lua\nscript_key=/);
  assert.equal((r.text.match(new RegExp(key, 'g')) || []).length, 1, 'the full key appears only inside the script');
  assert.ok(r.buttons.some((b) => b.label === 'Copy (Mobile)' && b.id === IDS.copyScript));
});

test('Copy (Mobile) sends the same script without a code fence', async () => {
  const { handlers, redeemed } = await setup();
  const key = await redeemed();
  const i = fakeInteraction();
  await handlers.copyScript(i);
  assert.ok(i.last().text.includes(`script_key="${key}";`));
  assert.ok(!i.last().text.includes('```'));
});

test('Redeem Key button opens a modal with a key input', async () => {
  const { handlers } = await setup();
  const i = fakeInteraction();
  await handlers.showRedeemModal(i);
  const m = i.modal.toJSON();
  assert.equal(m.custom_id, IDS.redeemModal);
  assert.equal(m.components[0].components[0].custom_id, 'key_input');
  assert.equal(m.components[0].components[0].required, true);
});

test('redeeming a valid key links it, grants the role, logs it, and unlocks the panel', async () => {
  const { handlers, keys, logs } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 'staff' });
  const i = fakeInteraction({ modalKey: `  ${k.toLowerCase()} ` });
  await handlers.redeemSubmit(i);
  const r = i.last();
  assert.match(r.text, /Key Redeemed/);
  assert.ok(i.member.roles.cache.has(PREMIUM_ROLE), 'premium role granted');
  assert.ok(!r.text.includes(k), 'the full key is not echoed back');
  assert.equal(logs[0].title, 'REDEEM');
  assert.ok(!JSON.stringify(logs).includes(k), 'the log never contains the full key');

  const after = fakeInteraction();
  await handlers.script(after);
  assert.match(after.last().text, /Your Script/);
});

test('redeem failures: invalid, already used, blacklisted', async () => {
  const { handlers, keys, models } = await setup();
  const bad = fakeInteraction({ modalKey: 'LEXS-NOPE00-AAAAAA-BBBBBB' });
  await handlers.redeemSubmit(bad);
  assert.match(bad.last().text, /Invalid Key/);

  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await handlers.redeemSubmit(fakeInteraction({ modalKey: k }));
  const second = fakeInteraction({ userId: '222222222222222222', modalKey: k });
  await handlers.redeemSubmit(second);
  assert.match(second.last().text, /Key Already Used/);
  assert.equal(second.member.roles.cache.size, 0);

  await models.Blacklist.create({ userId: '333333333333333333', discordTag: 'x' });
  const [k2] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  const black = fakeInteraction({ userId: '333333333333333333', modalKey: k2 });
  await handlers.redeemSubmit(black);
  assert.match(black.last().text, /Blacklisted/);
  assert.ok(await models.GeneratedKey.findByPk(k2), 'a blacklisted user does not consume the key');
});

test('Get Role: grants once, then reports it is already there; permission problems become a clear message', async () => {
  const { handlers, redeemed } = await setup();
  await redeemed();
  const i = fakeInteraction();
  await handlers.role(i);
  assert.match(i.last().text, /You received <@&1434842978932752405>/);
  await handlers.role(i);
  assert.match(i.last().text, /already have/);

  const noPerm = fakeInteraction({ addRole: async () => { throw permissionError(); } });
  await handlers.role(noPerm);
  assert.match(noPerm.last().text, /Manage Roles/);
});

test('Reset HWID: success clears the device, then cooldown, and "nothing to reset" before first use', async () => {
  const { handlers, redeemed, models } = await setup();
  const key = await redeemed();

  const early = fakeInteraction();
  await handlers.hwid(early);
  assert.match(early.last().text, /Nothing To Reset/);

  await models.Key.update({ hwid: 'DEVICE-1', isUsed: true }, { where: { id: key } });
  const ok = fakeInteraction();
  await handlers.hwid(ok);
  assert.match(ok.last().text, /HWID Reset/);
  assert.equal((await models.Key.findByPk(key)).hwid, '');

  await models.Key.update({ hwid: 'DEVICE-2' }, { where: { id: key } });
  const again = fakeInteraction();
  await handlers.hwid(again);
  assert.match(again.last().text, /Reset On Cooldown/);
  assert.match(again.last().text, /<t:\d+:R>/);
  assert.equal((await models.Key.findByPk(key)).hwid, 'DEVICE-2', 'a refused reset changes nothing');
});

test('Info Premium with an active key shows status, masked key, devices and Roblox account', async () => {
  const { handlers, redeemed, models } = await setup();
  const key = await redeemed(U, 30);
  await models.Key.update({ hwid: 'D1', usedBy: 'RobloxGuy', isUsed: true }, { where: { id: key } });
  const i = fakeInteraction({ roles: [PREMIUM_ROLE] });
  await handlers.info(i);
  const r = i.last();
  assert.match(r.text, /Active \(until 2026-07-01\)/);
  assert.match(r.text, /\*\*Premium Role:\*\* `Granted`/);
  assert.match(r.text, /\*\*Devices:\*\* `1\/1`/);
  assert.match(r.text, /\*\*Roblox Account:\*\* `RobloxGuy`/);
  assert.ok(!r.text.includes(key), 'masked');
  assert.equal(r.accents[0], 0x3ba55d);
});

test('every panel button id is routed, and only the redeem button skips deferring (it opens a modal)', async () => {
  const { handlers } = await setup();
  const routes = panelRoutes(handlers);
  for (const id of Object.values(IDS)) assert.ok(routes[id], `missing route for ${id}`);
  assert.deepEqual(Object.entries(routes).filter(([, r]) => r.defer === false).map(([id]) => id), [IDS.redeem]);
});
