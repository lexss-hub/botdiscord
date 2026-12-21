const { Sequelize, DataTypes } = require('sequelize');

/**
 * Same tables and columns as your old panel bot AND worker.js combined, so the existing
 * database.sqlite keeps working. Missing columns are added automatically (see ensureColumns).
 */
function createDb({ storage, dialectModule } = {}) {
  const sequelize = new Sequelize({
    dialect: 'sqlite',
    storage,
    logging: false,
    pool: { acquire: 10_000 }, // a broken database path fails in 10s instead of Sequelize's default 60s
    ...(dialectModule ? { dialectModule } : {}),
  });

  const Key = sequelize.define('Key', {
    id: { type: DataTypes.STRING, primaryKey: true },
    userId: { type: DataTypes.STRING },
    discordTag: { type: DataTypes.STRING },
    hwid: { type: DataTypes.TEXT, defaultValue: '' },
    hwidLimit: { type: DataTypes.INTEGER, defaultValue: 1 },
    feature: { type: DataTypes.STRING },
    expiresAt: { type: DataTypes.DATE },
    isWhitelisted: { type: DataTypes.BOOLEAN, defaultValue: false },
    isUsed: { type: DataTypes.BOOLEAN, defaultValue: false },
    usedAt: { type: DataTypes.DATE },
    createdAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    createdBy: { type: DataTypes.STRING },
    status: { type: DataTypes.STRING, defaultValue: 'active' },
    // Filled in by worker.js when the key is first activated from Roblox:
    gameId: { type: DataTypes.INTEGER },
    placeId: { type: DataTypes.INTEGER },
    usedBy: { type: DataTypes.STRING },
  }, { timestamps: false });

  const Whitelist = sequelize.define('Whitelist', {
    userId: { type: DataTypes.STRING, primaryKey: true },
    discordTag: { type: DataTypes.STRING },
    key: { type: DataTypes.STRING },
    addedBy: { type: DataTypes.STRING },
    addedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  }, { timestamps: false });

  const Blacklist = sequelize.define('Blacklist', {
    userId: { type: DataTypes.STRING, primaryKey: true },
    discordTag: { type: DataTypes.STRING },
    reason: { type: DataTypes.STRING },
    addedBy: { type: DataTypes.STRING },
    addedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
  }, { timestamps: false });

  const GeneratedKey = sequelize.define('GeneratedKey', {
    id: { type: DataTypes.STRING, primaryKey: true },
    createdBy: { type: DataTypes.STRING },
    createdAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    expiresInDays: { type: DataTypes.INTEGER },
    status: { type: DataTypes.STRING, defaultValue: 'pending' },
  }, { timestamps: false });

  // New tables (created automatically; they do not touch your existing ones):
  const BotSetting = sequelize.define('BotSetting', {
    name: { type: DataTypes.STRING, primaryKey: true },
    value: { type: DataTypes.TEXT },
  }, { timestamps: false });

  const HwidReset = sequelize.define('HwidReset', {
    userId: { type: DataTypes.STRING, primaryKey: true },
    lastAt: { type: DataTypes.DATE },
  }, { timestamps: false });

  const models = { Key, Whitelist, Blacklist, GeneratedKey, BotSetting, HwidReset };

  /**
   * sequelize.sync() creates missing tables but never adds columns to existing ones. An older
   * database (made by the panel bot) therefore lacks gameId/placeId/usedBy, which makes worker.js
   * fail with "no such column". This adds every column the models expect and reports what it added.
   */
  async function ensureColumns() {
    const qi = sequelize.getQueryInterface();
    const added = [];
    for (const model of Object.values(models)) {
      const table = model.getTableName();
      const existing = await qi.describeTable(table);
      for (const [attr, def] of Object.entries(model.rawAttributes)) {
        const column = def.field || attr;
        if (existing[column] || def.primaryKey) continue;
        await qi.addColumn(table, column, { type: def.type, allowNull: true, defaultValue: def.defaultValue instanceof Function ? undefined : def.defaultValue });
        added.push(`${table}.${column}`);
      }
    }
    return added;
  }

  async function init() {
    await sequelize.authenticate();
    await sequelize.sync(); // creates tables that do not exist yet
    const addedColumns = await ensureColumns();
    return { addedColumns };
  }

  return { sequelize, models, init, ensureColumns };
}

module.exports = { createDb };
