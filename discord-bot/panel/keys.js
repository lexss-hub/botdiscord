const crypto = require('crypto');
const { Op } = require('sequelize');

const KEY_PREFIX = 'LEXS';
const KEY_RE = /^[A-Z0-9][A-Z0-9-]{5,63}$/;

/** LEXS-<time>-<random>-<random>, identical format to the old panel bot. */
function generateKey() {
  const timestamp = Date.now().toString(36).toUpperCase();
  const parts = crypto.randomBytes(12).toString('hex').toUpperCase().match(/.{1,6}/g);
  return `${KEY_PREFIX}-${timestamp.slice(-6)}-${parts[0]}-${parts[1]}`;
}

function normalizeKey(raw) {
  const k = String(raw ?? '').trim().toUpperCase();
  return KEY_RE.test(k) ? k : null;
}

const isActive = (k, now = new Date()) => Boolean(k.isWhitelisted || !k.expiresAt || new Date(k.expiresAt) > now);

/** The exact format your Roblox key UI reads: a global script_key, then the loader. */
function buildScript(key, loaderUrl) {
  return `script_key="${key}";\nloadstring(game:HttpGet("${loaderUrl}"))()`;
}

/** Runs async jobs one at a time, so two button presses can never interleave their database writes. */
function createMutex() {
  let tail = Promise.resolve();
  return (job) => {
    const run = tail.then(job, job);
    tail = run.catch(() => {});
    return run;
  };
}

function createKeyService({ sequelize, models, settings, clock = () => new Date() }) {
  const { Key, Whitelist, Blacklist, GeneratedKey, HwidReset } = models;

  /**
   * What the panel needs to know about a user.
   * "Redeemed" means a key row is linked to this Discord ID (through Redeem Key or a whitelist).
   * state: blacklisted | active | expired | none
   */
  async function accountSummary(userId) {
    const now = clock();
    const [blacklisted, keys] = await Promise.all([Blacklist.findByPk(userId), Key.findAll({ where: { userId } })]);
    const active = keys.filter((k) => isActive(k, now));
    const expired = keys.filter((k) => !isActive(k, now));
    // Prefer a key that never expires, otherwise the one that lasts longest.
    const rank = (k) => (k.isWhitelisted || !k.expiresAt ? Infinity : new Date(k.expiresAt).getTime());
    active.sort((a, b) => rank(b) - rank(a));
    const state = blacklisted ? 'blacklisted' : active.length ? 'active' : expired.length ? 'expired' : 'none';
    return { state, active, expired, best: active[0] ?? expired[0] ?? null, blacklist: blacklisted };
  }

  /**
   * Links a pre-generated key to a Discord user. Atomic: the key is claimed with a DELETE whose
   * affected-row count decides the winner, so two people can never redeem the same key.
   */
  async function redeem({ userId, discordTag, rawKey }) {
    const key = normalizeKey(rawKey);
    if (!key) return { ok: false, reason: 'invalid' };
    if (await Blacklist.findByPk(userId)) return { ok: false, reason: 'blacklisted' };

    try {
      return await sequelize.transaction(async (transaction) => {
        const generated = await GeneratedKey.findByPk(key, { transaction });
        if (!generated) {
          const exists = await Key.findByPk(key, { transaction });
          return { ok: false, reason: exists ? 'used' : 'invalid' };
        }
        const claimed = await GeneratedKey.destroy({ where: { id: key }, transaction });
        if (claimed !== 1) return { ok: false, reason: 'used' };
        const expiresAt = generated.expiresInDays ? new Date(clock().getTime() + generated.expiresInDays * 86_400_000) : null;
        await Key.create({
          id: key, userId, discordTag, status: 'active', isUsed: false, hwid: '', hwidLimit: 1,
          expiresAt, createdAt: clock(), createdBy: generated.createdBy,
        }, { transaction });
        return { ok: true, key, expiresAt };
      });
    } catch (err) {
      if (err.name === 'SequelizeUniqueConstraintError') return { ok: false, reason: 'used' };
      if (/SQLITE_BUSY|locked/i.test(String(err.message))) return { ok: false, reason: 'busy' };
      throw err;
    }
  }

  /** Clears the registered devices of every active key the user owns (the worker then accepts a new device). */
  async function resetHwid(userId) {
    const summary = await accountSummary(userId);
    if (summary.state !== 'active') return { ok: false, reason: summary.state };

    const hours = settings.get('hwid_cooldown_hours');
    const last = await HwidReset.findByPk(userId);
    const now = clock();
    if (hours > 0 && last?.lastAt) {
      const retryAt = new Date(new Date(last.lastAt).getTime() + hours * 3_600_000);
      if (retryAt > now) return { ok: false, reason: 'cooldown', retryAt };
    }
    const withDevice = summary.active.filter((k) => k.hwid && k.hwid.trim() !== '');
    if (withDevice.length === 0) return { ok: false, reason: 'nothing' };

    await Key.update({ hwid: '' }, { where: { id: { [Op.in]: withDevice.map((k) => k.id) } } });
    await HwidReset.upsert({ userId, lastAt: now });
    return { ok: true, count: withDevice.length };
  }

  /** Staff version: no cooldown, no "redeemed" requirement beyond owning a key. */
  async function resetHwidAsStaff(userId) {
    const keys = await Key.findAll({ where: { userId } });
    if (keys.length === 0) return { ok: false, reason: 'none' };
    await Key.update({ hwid: '' }, { where: { userId } });
    await HwidReset.destroy({ where: { userId } });
    return { ok: true, count: keys.length };
  }

  async function generateKeys({ amount, days = null, createdBy }) {
    const keys = Array.from({ length: amount }, generateKey);
    await GeneratedKey.bulkCreate(keys.map((id) => ({ id, createdBy, createdAt: clock(), expiresInDays: days, status: 'pending' })));
    return keys;
  }

  async function whitelistAdd({ userId, discordTag, addedBy }) {
    if (await Whitelist.findByPk(userId)) return { ok: false, reason: 'exists' };
    const key = generateKey();
    await sequelize.transaction(async (transaction) => {
      await Whitelist.create({ userId, discordTag, key, addedBy }, { transaction });
      await Key.create({ id: key, userId, discordTag, feature: 'whitelist', isWhitelisted: true, isUsed: true, createdAt: clock(), status: 'active' }, { transaction });
    });
    return { ok: true, key };
  }

  async function whitelistRemove(userId) {
    const entry = await Whitelist.findByPk(userId);
    if (!entry) return { ok: false, reason: 'missing' };
    await sequelize.transaction(async (transaction) => {
      await entry.destroy({ transaction });
      if (entry.key) await Key.destroy({ where: { id: entry.key }, transaction });
    });
    return { ok: true };
  }

  async function blacklistAdd({ userId, discordTag, addedBy, reason }) {
    if (await Blacklist.findByPk(userId)) return { ok: false, reason: 'exists' };
    let deleted = 0;
    await sequelize.transaction(async (transaction) => {
      await Blacklist.create({ userId, discordTag, addedBy, reason: reason ?? null }, { transaction });
      await Whitelist.destroy({ where: { userId }, transaction });
      deleted = await Key.destroy({ where: { userId }, transaction });
    });
    return { ok: true, deleted };
  }

  async function blacklistRemove(userId) {
    const n = await Blacklist.destroy({ where: { userId } });
    return n ? { ok: true } : { ok: false, reason: 'missing' };
  }

  /** Removes a user's normal keys. Whitelist keys are managed with /whitelist remove. */
  async function removeKeys(userId) {
    const removed = await Key.destroy({ where: { userId, isWhitelisted: false } });
    return { removed };
  }

  async function setHwidLimit(userId, limit) {
    const [changed] = await Key.update({ hwidLimit: limit }, { where: { userId } });
    return { changed };
  }

  async function stats() {
    const now = clock();
    const keys = await Key.findAll({ attributes: ['isUsed', 'isWhitelisted', 'expiresAt', 'userId'] });
    const [wl, bl, gen] = await Promise.all([Whitelist.count(), Blacklist.count(), GeneratedKey.count()]);
    return {
      total: keys.length,
      redeemed: keys.filter((k) => k.userId).length,
      activatedInRoblox: keys.filter((k) => k.isUsed && !k.isWhitelisted).length,
      active: keys.filter((k) => isActive(k, now)).length,
      expired: keys.filter((k) => !isActive(k, now)).length,
      whitelist: wl, blacklist: bl, unredeemed: gen,
    };
  }

  /** Users that currently hold at least one non-expired key. */
  async function activeKeyHolders() {
    const now = clock();
    const keys = await Key.findAll({ where: { userId: { [Op.ne]: null } } });
    return [...new Set(keys.filter((k) => k.userId && isActive(k, now)).map((k) => k.userId))];
  }

  const serial = createMutex();
  const writes = { redeem, resetHwid, resetHwidAsStaff, generateKeys, whitelistAdd, whitelistRemove, blacklistAdd, blacklistRemove, removeKeys, setHwidLimit };
  const serialised = Object.fromEntries(Object.entries(writes).map(([name, fn]) => [name, (...args) => serial(() => fn(...args))]));

  return { accountSummary, stats, activeKeyHolders, ...serialised };
}

module.exports = { createKeyService, generateKey, normalizeKey, isActive, buildScript, KEY_PREFIX };
