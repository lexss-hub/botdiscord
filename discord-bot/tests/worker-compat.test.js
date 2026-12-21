// Runs the REAL, UNCHANGED worker.js against the database the bot manages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { install, fakeExpress, makeRes } = require('./support/fake-modules');
const shim = require('./support/sqlite3-shim');
const { createDb } = require('../panel/db');
const { createSettings } = require('../panel/settings');
const { createKeyService } = require('../panel/keys');

const U1 = '111111111111111111';
const WORKER = path.join(__dirname, '..', 'worker.js');

// The exact schema of the database.sqlite that came with the panel bot (no gameId/placeId/usedBy).
const LEGACY_SQL = `
CREATE TABLE Keys (id VARCHAR(255) PRIMARY KEY, userId VARCHAR(255), discordTag VARCHAR(255), hwid TEXT DEFAULT '', hwidLimit INTEGER DEFAULT 1, feature VARCHAR(255), expiresAt DATETIME, isWhitelisted TINYINT(1) DEFAULT 0, isUsed TINYINT(1) DEFAULT 0, usedAt DATETIME, createdAt DATETIME, createdBy VARCHAR(255), status VARCHAR(255) DEFAULT 'active');
CREATE TABLE Whitelists (userId VARCHAR(255) PRIMARY KEY, discordTag VARCHAR(255), key VARCHAR(255), addedBy VARCHAR(255), addedAt DATETIME);
CREATE TABLE Blacklists (userId VARCHAR(255) PRIMARY KEY, discordTag VARCHAR(255), reason VARCHAR(255), addedBy VARCHAR(255), addedAt DATETIME);
CREATE TABLE GeneratedKeys (id VARCHAR(255) PRIMARY KEY, createdBy VARCHAR(255), createdAt DATETIME, expiresInDays INTEGER, status VARCHAR(255) DEFAULT 'pending');
INSERT INTO Keys (id, userId, discordTag, isWhitelisted, isUsed, createdAt, status) VALUES ('LEXS-OLD000-AAAAAA-BBBBBB', '999999999999999999', 'owner', 1, 1, '2026-01-01 00:00:00.000 +00:00', 'active');
`;

test('legacy database + unchanged worker.js: 500 before the bot migrates it, full Roblox flow after', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lexs-'));
  const dbFile = path.join(dir, 'database.sqlite');
  const raw = new DatabaseSync(dbFile);
  raw.exec(LEGACY_SQL);
  raw.close();

  const previousCwd = process.cwd();
  process.chdir(dir); // worker.js opens 'database.sqlite' relative to the working directory
  const uninstall = install();
  const realError = console.error;
  const realLog = console.log;
  t.after(() => {
    console.error = realError;
    console.log = realLog;
    uninstall();
    process.chdir(previousCwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  console.log = () => {};

  require(WORKER); // starts the real worker
  const app = fakeExpress.lastApp;
  await app.ready;
  const redeem = (body) => {
    const res = makeRes();
    return app.routes.POST['/redeem']({ body }, res).then(() => res);
  };

  // ---- 1) Before the migration: the exact failure the old setup would have had ----
  console.error = () => {};
  const broken = await redeem({ key: 'LEXS-OLD000-AAAAAA-BBBBBB', hwid: 'HW0' });
  assert.equal(broken.statusCode, 500, 'worker.js cannot read Keys without gameId/placeId/usedBy');
  assert.equal(broken.body.status, 'error');

  // ---- 2) The bot starts, migrates, and the same running worker now works ----
  const db = createDb({ storage: dbFile, dialectModule: shim });
  const { addedColumns } = await db.init();
  assert.deepEqual(addedColumns.sort(), ['Keys.gameId', 'Keys.placeId', 'Keys.usedBy']);
  assert.equal(await db.models.Key.count(), 1, 'existing rows are preserved');
  const settings = createSettings({ BotSetting: db.models.BotSetting, env: {} });
  await settings.load();
  const keys = createKeyService({ sequelize: db.sequelize, models: db.models, settings });

  const [key] = await keys.generateKeys({ amount: 1, createdBy: 'staff' });
  assert.equal((await keys.redeem({ userId: U1, discordTag: 'buyer', rawKey: key })).ok, true);

  // First run in Roblox activates the key and records who/where
  const first = await redeem({ key, hwid: 'HW-1', gameId: 1234, placeId: 5678, username: 'RobloxPlayer' });
  assert.deepEqual(first.body, { status: 'premium', message: 'Key activated' });
  const row = await db.models.Key.findByPk(key);
  assert.equal(row.isUsed, true);
  assert.equal(row.hwid, 'HW-1');
  assert.equal(row.usedBy, 'RobloxPlayer');
  assert.equal(row.gameId, 1234);
  assert.equal(row.placeId, 5678);
  assert.equal(row.userId, U1, 'still linked to the Discord user');

  // Same device again
  assert.equal((await redeem({ key, hwid: 'HW-1' })).body.message, 'Welcome back');

  // A second device is blocked at the HWID limit
  const kicked = await redeem({ key, hwid: 'HW-2' });
  assert.deepEqual(kicked.body, { status: 'kick', reason: 'HWID_LIMIT', limit: 1 });

  // The Discord "Reset HWID" button frees the slot, and the new device is accepted
  assert.deepEqual(await keys.resetHwid(U1), { ok: true, count: 1 });
  assert.equal((await redeem({ key, hwid: 'HW-2' })).body.message, 'New device registered');
  assert.equal((await db.models.Key.findByPk(key)).hwid, 'HW-2');

  // Unknown / expired / malformed requests
  assert.equal((await redeem({ key: 'LEXS-NOPE00-AAAAAA-BBBBBB', hwid: 'x' })).body.message, 'Key not found');
  await db.models.Key.update({ expiresAt: new Date('2020-01-01T00:00:00Z') }, { where: { id: key } });
  assert.equal((await redeem({ key, hwid: 'HW-2' })).body.message, 'Key expired');
  const bad = await redeem({ key });
  assert.equal(bad.statusCode, 400);

  // A whitelisted key never expires and can be activated too
  const wl = await keys.whitelistAdd({ userId: '333333333333333333', discordTag: 'vip', addedBy: 'staff' });
  assert.equal((await redeem({ key: wl.key, hwid: 'HW-VIP', username: 'Vip' })).body.status, 'premium');
});
