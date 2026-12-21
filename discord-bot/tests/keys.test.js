const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeTestDb } = require('./support/testdb');
const { createKeyService, generateKey, normalizeKey, isActive, buildScript } = require('../panel/keys');

const U1 = '111111111111111111';
const U2 = '222222222222222222';
let now = new Date('2026-06-01T00:00:00Z');

async function setup() {
  const t = await makeTestDb();
  const keys = createKeyService({ sequelize: t.sequelize, models: t.models, settings: t.settings, clock: () => now });
  return { ...t, keys };
}

test('generated keys have the LEXS-xxxxxx-xxxxxx-xxxxxx format and are unique', () => {
  const seen = new Set(Array.from({ length: 200 }, generateKey));
  assert.equal(seen.size, 200);
  for (const k of seen) assert.match(k, /^LEXS-[A-Z0-9]{6}-[0-9A-F]{6}-[0-9A-F]{6}$/);
});

test('normalizeKey trims, uppercases and rejects junk', () => {
  assert.equal(normalizeKey('  lexs-abc123-aaaaaa-bbbbbb '), 'LEXS-ABC123-AAAAAA-BBBBBB');
  for (const bad of ['', '   ', 'a b', 'short', "x'; DROP TABLE Keys;--", 'K'.repeat(80), null, undefined]) assert.equal(normalizeKey(bad), null, String(bad));
});

test('buildScript produces exactly the script_key + loadstring format your key UI reads', () => {
  assert.equal(
    buildScript('LEXS-AAAAAA-111111-222222', 'https://example.com/loader.lua'),
    'script_key="LEXS-AAAAAA-111111-222222";\nloadstring(game:HttpGet("https://example.com/loader.lua"))()',
  );
});

test('redeem: a generated key links to the user, becomes a Key row and is consumed', async () => {
  const { keys, models } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 'staff#1' });
  const r = await keys.redeem({ userId: U1, discordTag: 'user1', rawKey: k.toLowerCase() });
  assert.equal(r.ok, true);
  assert.equal(r.expiresAt, null);
  assert.equal(await models.GeneratedKey.findByPk(k), null);
  const row = await models.Key.findByPk(k);
  assert.equal(row.userId, U1);
  assert.equal(row.isUsed, false, 'not activated in Roblox yet');
  assert.equal(row.hwid, '');
  assert.equal((await keys.accountSummary(U1)).state, 'active');
});

test('redeem: keys with a duration get an expiry from the redeem time', async () => {
  const { keys, models } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, days: 30, createdBy: 's' });
  const r = await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  assert.equal(r.expiresAt.toISOString(), '2026-07-01T00:00:00.000Z');
  assert.equal((await models.Key.findByPk(k)).expiresAt.toISOString(), '2026-07-01T00:00:00.000Z');
});

test('redeem: invalid, already used and blacklisted are all refused with a reason', async () => {
  const { keys } = await setup();
  assert.deepEqual(await keys.redeem({ userId: U1, discordTag: 'u', rawKey: 'LEXS-NOPE00-AAAAAA-BBBBBB' }), { ok: false, reason: 'invalid' });
  assert.equal((await keys.redeem({ userId: U1, discordTag: 'u', rawKey: 'bad key' })).reason, 'invalid');
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  assert.equal((await keys.redeem({ userId: U2, discordTag: 'v', rawKey: k })).reason, 'used');
  await keys.blacklistAdd({ userId: U2, discordTag: 'v', addedBy: 's' });
  const [k2] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  assert.equal((await keys.redeem({ userId: U2, discordTag: 'v', rawKey: k2 })).reason, 'blacklisted');
});

test('redeem: two people racing for one key — exactly one wins', async () => {
  const { keys, models } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  const results = await Promise.all([
    keys.redeem({ userId: U1, discordTag: 'a', rawKey: k }),
    keys.redeem({ userId: U2, discordTag: 'b', rawKey: k }),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.filter((r) => !r.ok && r.reason === 'used').length, 1);
  assert.equal(await models.Key.count({ where: { id: k } }), 1);
});

test('account state: none -> active -> expired, and whitelist keys never expire', async () => {
  const { keys, models } = await setup();
  assert.equal((await keys.accountSummary(U1)).state, 'none');
  const [k] = await keys.generateKeys({ amount: 1, days: 1, createdBy: 's' });
  await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  assert.equal((await keys.accountSummary(U1)).state, 'active');
  now = new Date('2026-06-03T00:00:00Z');
  const s = await keys.accountSummary(U1);
  assert.equal(s.state, 'expired');
  assert.equal(s.best.id, k);
  await keys.whitelistAdd({ userId: U1, discordTag: 'u', addedBy: 's' });
  assert.equal((await keys.accountSummary(U1)).state, 'active');
  assert.equal(await models.Key.count({ where: { userId: U1 } }), 2);
  now = new Date('2026-06-01T00:00:00Z');
});

test('isActive handles null expiry, whitelist and past/future dates', () => {
  const n = new Date('2026-06-01T00:00:00Z');
  assert.equal(isActive({ expiresAt: null }, n), true);
  assert.equal(isActive({ expiresAt: '2026-01-01T00:00:00Z' }, n), false);
  assert.equal(isActive({ expiresAt: '2026-01-01T00:00:00Z', isWhitelisted: true }, n), true);
  assert.equal(isActive({ expiresAt: '2027-01-01T00:00:00Z' }, n), true);
});

test('reset HWID: requires an active key, clears devices, enforces the cooldown, and nothing-to-reset does not burn it', async () => {
  const { keys, models, settings } = await setup();
  assert.equal((await keys.resetHwid(U1)).reason, 'none');

  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  assert.equal((await keys.resetHwid(U1)).reason, 'nothing', 'no device registered yet');

  await models.Key.update({ hwid: 'DEVICE-A', isUsed: true }, { where: { id: k } });
  const r = await keys.resetHwid(U1);
  assert.deepEqual(r, { ok: true, count: 1 });
  assert.equal((await models.Key.findByPk(k)).hwid, '');
  assert.equal((await models.Key.findByPk(k)).isUsed, true, 'activation history is kept');

  await models.Key.update({ hwid: 'DEVICE-B' }, { where: { id: k } });
  const again = await keys.resetHwid(U1);
  assert.equal(again.reason, 'cooldown');
  assert.equal(again.retryAt.toISOString(), '2026-06-01T12:00:00.000Z');

  await settings.set('hwid_cooldown_hours', '0');
  assert.equal((await keys.resetHwid(U1)).ok, true, 'cooldown 0 disables the limit');
});

test('reset HWID is refused for expired keys and blacklisted users', async () => {
  const { keys, models } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, days: 1, createdBy: 's' });
  await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  await models.Key.update({ hwid: 'D' }, { where: { id: k } });
  now = new Date('2026-07-01T00:00:00Z');
  assert.equal((await keys.resetHwid(U1)).reason, 'expired');
  now = new Date('2026-06-01T00:00:00Z');
  await models.Blacklist.create({ userId: U1, discordTag: 'u' });
  assert.equal((await keys.resetHwid(U1)).reason, 'blacklisted');
});

test('staff reset ignores the cooldown', async () => {
  const { keys, models } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  await models.Key.update({ hwid: 'D' }, { where: { id: k } });
  await keys.resetHwid(U1);
  await models.Key.update({ hwid: 'D2' }, { where: { id: k } });
  assert.equal((await keys.resetHwidAsStaff(U1)).ok, true);
  assert.equal((await models.Key.findByPk(k)).hwid, '');
});

test('whitelist add/remove and blacklist cascade (keys + whitelist removed, as in the old bot)', async () => {
  const { keys, models } = await setup();
  const w = await keys.whitelistAdd({ userId: U1, discordTag: 'u', addedBy: 's' });
  assert.equal(w.ok, true);
  assert.equal((await keys.whitelistAdd({ userId: U1, discordTag: 'u', addedBy: 's' })).reason, 'exists');
  const row = await models.Key.findByPk(w.key);
  assert.equal(row.isWhitelisted, true);
  assert.equal(row.isUsed, true);
  assert.equal((await keys.blacklistAdd({ userId: U1, discordTag: 'u', addedBy: 's' })).deleted, 1);
  assert.equal(await models.Whitelist.count(), 0);
  assert.equal((await keys.accountSummary(U1)).state, 'blacklisted');
  assert.equal((await keys.blacklistRemove(U1)).ok, true);
  assert.equal((await keys.blacklistRemove(U1)).reason, 'missing');
  assert.equal((await keys.whitelistRemove(U2)).reason, 'missing');
});

test('removeKeys keeps whitelist keys; setHwidLimit and stats work', async () => {
  const { keys } = await setup();
  const [k] = await keys.generateKeys({ amount: 1, createdBy: 's' });
  await keys.redeem({ userId: U1, discordTag: 'u', rawKey: k });
  await keys.whitelistAdd({ userId: U1, discordTag: 'u', addedBy: 's' });
  assert.equal((await keys.setHwidLimit(U1, 3)).changed, 2);
  assert.equal((await keys.removeKeys(U1)).removed, 1);
  const s = await keys.stats();
  assert.equal(s.total, 1);
  assert.equal(s.whitelist, 1);
  assert.deepEqual((await keys.activeKeyHolders()), [U1]);
});
