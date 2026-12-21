const shim = require('./sqlite3-shim');
const { createDb } = require('../../panel/db');
const { createSettings } = require('../../panel/settings');

/** Real Sequelize models on SQLite (through the test-only shim). */
async function makeTestDb({ storage = ':memory:', env = {} } = {}) {
  const db = createDb({ storage, dialectModule: shim });
  const result = await db.init();
  const settings = createSettings({ BotSetting: db.models.BotSetting, env });
  await settings.load();
  return { ...db, settings, initResult: result };
}

module.exports = { makeTestDb };
