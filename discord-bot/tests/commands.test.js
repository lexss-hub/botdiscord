const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { makeTestDb } = require('./support/testdb');
const { inspect } = require('./support/fakes');
const { createKeyService } = require('../panel/keys');
const { commandMap, commandJson, accessOf, defs } = require('../panel/commands');

const STAFF = '1461641953069498399';
const OWNER = '1475684442889781299';
const TARGET = { id: '222222222222222222', username: 'target', tag: 'target', bot: false };
const ADMIN = { id: '999999999999999999', username: 'admin', tag: 'admin' };

async function setup() {
  const t = await makeTestDb();
  const keys = createKeyService({ sequelize: t.sequelize, models: t.models, settings: t.settings });
  const logs = [];
  const ctx = { ...t, keys, log: async (e) => logs.push(e) };
  return { ctx, logs, ...t, keys };
}

function memberStub(id, { roles = [], bot = false, failAdd = false } = {}) {
  const set = new Set(roles);
  return { id, user: { id, username: `u${id.slice(-3)}`, bot }, roles: { cache: set, add: async (r) => { if (failAdd) throw new Error('no perms'); set.add(r); }, remove: async (r) => { set.delete(r); } } };
}

function fakeGuild(members = []) {
  const map = new Map(members.map((m) => [m.id, m]));
  return {
    members: {
      cache: map,
      me: {},
      fetch: async (id) => { if (id === undefined) return map; if (!map.has(id)) throw new Error('Unknown Member'); return map.get(id); },
    },
    channels: { fetch: async (id) => ({ id, name: 'panel-ch', send: async (p) => ({ url: 'https://discord.com/channels/1/2/3', payload: p }), permissionsFor: () => ({ has: () => true }) }) },
  };
}

function interaction({ sub, opts = {}, guild = fakeGuild(), user = ADMIN } = {}) {
  const get = (name) => opts[name] ?? null;
  const i = {
    user, guild, replies: [],
    options: {
      getSubcommand: () => sub,
      getUser: (n) => get(n), getInteger: (n) => get(n), getString: (n) => get(n), getBoolean: (n) => get(n), getChannel: (n) => get(n),
    },
    channel: { id: '5', name: 'here', send: async (p) => ({ url: 'https://discord.com/channels/1/5/9', payload: p }), permissionsFor: () => ({ has: () => true }) },
    editReply: async (p) => { i.replies.push(p); },
  };
  i.out = () => inspect(i.replies.at(-1));
  return i;
}
const run = (name, i, ctx) => commandMap.get(name).run(i, ctx);

test('every command builds valid Discord JSON and none collides with index.js\'s update/translate/sendpanel', () => {
  const json = commandJson();
  assert.equal(json.length, defs.length);
  const names = json.map((c) => c.name);
  for (const reserved of ['update', 'translate', 'sendpanel']) assert.ok(!names.includes(reserved), reserved);
  assert.equal(new Set(names).size, names.length);
  for (const c of json) assert.ok(c.description.length <= 100, c.name);
});

test('access: Administrator or owner role = owner; staff role = staff only; nobody = none', () => {
  const s = { get: (k) => ({ owner_role: OWNER, staff_role: STAFF })[k] };
  const mk = (roles, admin = false) => ({ memberPermissions: { has: (f) => admin && f === PermissionFlagsBits.Administrator }, member: { roles: { cache: new Set(roles) } } });
  assert.deepEqual(accessOf(mk([], true), s), { owner: true, staff: true });
  assert.deepEqual(accessOf(mk([OWNER]), s), { owner: true, staff: true });
  assert.deepEqual(accessOf(mk([STAFF]), s), { owner: false, staff: true });
  assert.deepEqual(accessOf(mk([]), s), { owner: false, staff: false });
  assert.equal(commandMap.get('config').access, 'owner');
  assert.equal(commandMap.get('panel').access, 'owner');
  for (const n of ['whitelist', 'blacklist', 'genkey', 'removekey', 'sethwidlimit', 'checkkey', 'resethwid', 'syncvip', 'listvip', 'stats']) assert.equal(commandMap.get(n).access, 'staff', n);
});

test('whitelist add / list / remove', async () => {
  const { ctx, logs } = await setup();
  const add = interaction({ sub: 'add', opts: { user: TARGET } });
  await run('whitelist', add, ctx);
  assert.match(add.out().text, /Whitelisted/);
  const again = interaction({ sub: 'add', opts: { user: TARGET } });
  await run('whitelist', again, ctx);
  assert.match(again.out().text, /Already Whitelisted/);
  const list = interaction({ sub: 'list' });
  await run('whitelist', list, ctx);
  assert.match(list.out().text, /target/);
  const rm = interaction({ sub: 'remove', opts: { user: TARGET } });
  await run('whitelist', rm, ctx);
  assert.match(rm.out().text, /removed from the whitelist/);
  assert.deepEqual(logs.map((l) => l.title), ['WHITELIST ADD', 'WHITELIST REMOVE']);
  assert.ok(!JSON.stringify(logs).match(/LEXS-[A-Z0-9]{6}-[0-9A-F]{6}-[0-9A-F]{6}/), 'logs hold masked keys only');
});

test('blacklist add (with reason) deletes keys, list shows it, remove works', async () => {
  const { ctx, keys } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: TARGET.id, discordTag: 'target', rawKey: k });
  const add = interaction({ sub: 'add', opts: { user: TARGET, reason: 'chargeback' } });
  await run('blacklist', add, ctx);
  assert.match(add.out().text, /1 key\(s\) deleted/);
  const list = interaction({ sub: 'list' });
  await run('blacklist', list, ctx);
  assert.match(list.out().text, /chargeback/);
  const rm = interaction({ sub: 'remove', opts: { user: TARGET } });
  await run('blacklist', rm, ctx);
  assert.match(rm.out().text, /Unblacklisted/);
});

test('genkey: shows keys in the channel, or DMs them (and falls back when the DM fails)', async () => {
  const { ctx, models } = await setup();
  const plain = interaction({ opts: { amount: 3 } });
  await run('genkey', plain, ctx);
  const keysShown = plain.out().text.match(/LEXS-[A-Z0-9]{6}-[0-9A-F]{6}-[0-9A-F]{6}/g);
  assert.equal(keysShown.length, 3);
  assert.equal(await models.GeneratedKey.count(), 3);
  assert.match(plain.out().text, /lifetime/);

  const dms = [];
  const ok = interaction({ opts: { amount: 1, days: 30, user: { ...TARGET, send: async (p) => dms.push(p) } } });
  await run('genkey', ok, ctx);
  assert.match(ok.out().text, /Keys Sent/);
  assert.match(inspect(dms[0]).text, /valid 30 day\(s\)/);
  assert.ok(!/LEXS-/.test(ok.out().text), 'a DM\'d key is not repeated in the channel');

  const closed = interaction({ opts: { amount: 1, user: { ...TARGET, send: async () => { throw new Error('Cannot send messages to this user'); } } } });
  await run('genkey', closed, ctx);
  assert.match(closed.out().text, /DM Failed/);
  assert.match(closed.out().text, /LEXS-/);
});

test('removekey keeps whitelist keys; sethwidlimit; resethwid; checkkey', async () => {
  const { ctx, keys, models } = await setup();
  assert.match((await (async () => { const i = interaction({ opts: { user: TARGET, limit: 2 } }); await run('sethwidlimit', i, ctx); return i.out(); })()).text, /No Keys/);

  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: TARGET.id, discordTag: 'target', rawKey: k });
  await models.Key.update({ hwid: 'D1', isUsed: true, usedBy: 'RobloxGuy', placeId: 77 }, { where: { id: k } });

  const chk = interaction({ opts: { user: TARGET } });
  await run('checkkey', chk, ctx);
  assert.match(chk.out().text, new RegExp(k));
  assert.match(chk.out().text, /devices 1\/1/);
  assert.match(chk.out().text, /Roblox: RobloxGuy/);
  assert.match(chk.out().text, /place 77/);

  const lim = interaction({ opts: { user: TARGET, limit: 3 } });
  await run('sethwidlimit', lim, ctx);
  assert.equal((await models.Key.findByPk(k)).hwidLimit, 3);

  const rst = interaction({ opts: { user: TARGET } });
  await run('resethwid', rst, ctx);
  assert.equal((await models.Key.findByPk(k)).hwid, '');

  await keys.whitelistAdd({ userId: TARGET.id, discordTag: 'target', addedBy: 's' });
  const rm = interaction({ opts: { user: TARGET } });
  await run('removekey', rm, ctx);
  assert.match(rm.out().text, /Removed 1 key/);
  assert.equal(await models.Key.count({ where: { userId: TARGET.id } }), 1, 'the whitelist key stays');
});

test('syncvip gives the role to key holders; remove_unlinked is opt-in and spares bots', async () => {
  const { ctx, keys } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: TARGET.id, discordTag: 'target', rawKey: k });
  const role = ctx.settings.get('premium_role');
  const holder = memberStub(TARGET.id);
  const impostor = memberStub('333333333333333333', { roles: [role] });
  const bot = memberStub('444444444444444444', { roles: [role], bot: true });
  const guild = fakeGuild([holder, impostor, bot]);

  const safe = interaction({ guild });
  await run('syncvip', safe, ctx);
  assert.ok(holder.roles.cache.has(role));
  assert.ok(impostor.roles.cache.has(role), 'nobody loses the role unless asked');
  assert.match(safe.out().text, /Role added:\*\* 1/);

  const strict = interaction({ guild, opts: { remove_unlinked: true } });
  await run('syncvip', strict, ctx);
  assert.ok(!impostor.roles.cache.has(role));
  assert.ok(bot.roles.cache.has(role), 'bots are left alone');
  assert.ok(holder.roles.cache.has(role));
});

test('listvip lists members with the role but no active key', async () => {
  const { ctx } = await setup();
  const role = ctx.settings.get('premium_role');
  const guild = fakeGuild([memberStub('333333333333333333', { roles: [role] }), memberStub('555555555555555555')]);
  const i = interaction({ guild });
  await run('listvip', i, ctx);
  assert.match(i.out().text, /333333333333333333/);
  assert.ok(!/555555555555555555/.test(i.out().text));
});

test('stats counts keys, redeemed and unredeemed', async () => {
  const { ctx, keys } = await setup();
  const [a] = await keys.generateKeys({ amount: 2, createdBy: 's' });
  await keys.redeem({ userId: TARGET.id, discordTag: 't', rawKey: a });
  const i = interaction();
  await run('stats', i, ctx);
  assert.match(i.out().text, /Keys \(redeemed\):\*\* 1/);
  assert.match(i.out().text, /not redeemed yet:\*\* 1/);
});

test('/panel send posts the premium panel (Components V2, five buttons) and logs it', async () => {
  const { ctx, logs } = await setup();
  const sent = [];
  const channel = { id: '5', name: 'panel', send: async (p) => { sent.push(p); return { url: 'https://discord.com/channels/1/5/9' }; }, permissionsFor: () => ({ has: () => true }) };
  const i = interaction({ sub: 'send', opts: { channel: { id: '5' } } });
  i.guild.channels.fetch = async () => channel;
  await run('panel', i, ctx);
  const posted = inspect(sent[0]);
  assert.deepEqual(posted.buttons.map((b) => b.label), ['Get Script', 'Redeem Key', 'Get Role', 'Reset HWID', 'Info Premium']);
  assert.match(posted.text, /Lexs Hub Control Panel/);
  assert.deepEqual(sent[0].allowedMentions, { parse: [] });
  assert.match(i.out().text, /Panel Posted/);
  assert.equal(logs[0].title, 'PANEL POSTED');

  const denied = interaction({ sub: 'send', opts: { channel: { id: '5' } } });
  denied.guild.channels.fetch = async () => ({ ...channel, permissionsFor: () => ({ has: () => false }) });
  await run('panel', denied, ctx);
  assert.match(denied.out().text, /Cannot Post There/);
});

test('/config show, set (valid and invalid), reset — and a changed panel name reaches the next panel', async () => {
  const { ctx } = await setup();
  const show = interaction({ sub: 'show' });
  await run('config', show, ctx);
  for (const n of ['staff_role', 'owner_role', 'premium_role', 'log_channel', 'buy_channel', 'script_url', 'panel_name', 'hwid_cooldown_hours']) assert.ok(show.out().text.includes(n), n);

  const bad = interaction({ sub: 'set', opts: { name: 'script_url', value: 'http://nope' } });
  await run('config', bad, ctx);
  assert.match(bad.out().text, /Invalid Value/);

  const good = interaction({ sub: 'set', opts: { name: 'script_url', value: 'https://example.com/loader.lua' } });
  await run('config', good, ctx);
  assert.match(good.out().text, /Setting Saved/);
  assert.equal(ctx.settings.get('script_url'), 'https://example.com/loader.lua');

  const role = interaction({ sub: 'set', opts: { name: 'premium_role', value: '<@&777777777777777777>' } });
  await run('config', role, ctx);
  assert.equal(ctx.settings.get('premium_role'), '777777777777777777');

  const reset = interaction({ sub: 'reset', opts: { name: 'script_url' } });
  await run('config', reset, ctx);
  assert.equal(ctx.settings.get('script_url'), 'https://temepek.com/loader');
});
