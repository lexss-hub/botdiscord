const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeTestDb } = require('./support/testdb');
const { DEFINITIONS, parseValue } = require('../panel/settings');

test('roles and channels accept mentions or raw IDs and reject junk', () => {
  assert.deepEqual(parseValue('premium_role', '<@&1434842978932752405>'), { ok: true, value: '1434842978932752405' });
  assert.deepEqual(parseValue('log_channel', '<#1441359362529431553>'), { ok: true, value: '1441359362529431553' });
  assert.deepEqual(parseValue('log_channel', '1441359362529431553'), { ok: true, value: '1441359362529431553' });
  assert.equal(parseValue('premium_role', 'everyone').ok, false);
  assert.equal(parseValue('nope', 'x').ok, false);
});

test('urls must be https without spaces or quotes (they are pasted into a Lua string)', () => {
  assert.equal(parseValue('script_url', 'https://example.com/loader.lua').ok, true);
  for (const bad of ['http://example.com/x', 'https://a b', 'https://x.com/"+os.exit()+"', 'javascript:alert(1)', "https://x.com/'", '']) {
    assert.equal(parseValue('script_url', bad).ok, false, bad);
  }
});

test('numbers and text are range checked', () => {
  assert.equal(parseValue('hwid_cooldown_hours', '24').value, '24');
  for (const bad of ['-1', '721', '1.5', 'abc']) assert.equal(parseValue('hwid_cooldown_hours', bad).ok, false, bad);
  assert.equal(parseValue('panel_name', 'LiyHub').ok, true);
  assert.equal(parseValue('panel_name', '').ok, false);
  assert.equal(parseValue('panel_name', 'x'.repeat(41)).ok, false);
});

test('precedence: built-in default < legacy .env value < value set with /config; reset restores', async () => {
  const { settings } = await makeTestDb({ env: { SCRIPT_URL: 'https://legacy.example/loader' } });
  assert.equal(settings.get('premium_role'), DEFINITIONS.premium_role.def);
  assert.equal(settings.get('script_url'), 'https://legacy.example/loader');
  assert.equal(settings.isCustom('script_url'), false);
  assert.equal((await settings.set('script_url', 'https://mine.example/loader')).ok, true);
  assert.equal(settings.get('script_url'), 'https://mine.example/loader');
  assert.equal((await settings.set('script_url', 'http://bad')).ok, false);
  assert.equal(settings.get('script_url'), 'https://mine.example/loader', 'a rejected value changes nothing');
  await settings.reset('script_url');
  assert.equal(settings.get('script_url'), 'https://legacy.example/loader');
});

test('settings persist in the database across a reload; ints come back as numbers', async () => {
  const t = await makeTestDb();
  await t.settings.set('hwid_cooldown_hours', '6');
  const { createSettings } = require('../panel/settings');
  const again = createSettings({ BotSetting: t.models.BotSetting, env: {} });
  await again.load();
  assert.strictEqual(again.get('hwid_cooldown_hours'), 6);
});

test('an invalid legacy .env value is ignored instead of breaking the bot', async () => {
  const { settings } = await makeTestDb({ env: { PREMIUM_ROLE_ID: 'not-an-id' } });
  assert.equal(settings.get('premium_role'), DEFINITIONS.premium_role.def);
});
