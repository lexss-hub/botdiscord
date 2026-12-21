// TEST-ONLY stand-in for the native `sqlite3` module, built on Node's built-in node:sqlite.
// Sequelize accepts it through the `dialectModule` option. Production uses the real `sqlite3` package.
const { DatabaseSync } = require('node:sqlite');

// The real sqlite3 driver coerces JS values on bind; node:sqlite is stricter, so mimic that here.
const coerce = (v) => {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  return v;
};

const normalise = (params) => {
  if (params === undefined || params === null) return [];
  if (Array.isArray(params)) return params.map(coerce);
  return [Object.fromEntries(Object.entries(params).map(([k, v]) => [k, coerce(v)]))];
};

class Database {
  constructor(file, mode, cb) {
    this.filename = file; // Sequelize inspects this to decide whether a connection may be closed
    try {
      this.db = new DatabaseSync(file);
    } catch (err) {
      setImmediate(() => cb && cb(err));
      return;
    }
    setImmediate(() => cb && cb(null));
  }

  serialize(fn) {
    if (fn) fn(); // every call below is synchronous, so execution is already serialised
  }

  run(sql, params, cb) {
    if (typeof params === 'function') [cb, params] = [params, []];
    try {
      const r = this.db.prepare(sql).run(...normalise(params));
      if (cb) cb.call({ lastID: Number(r.lastInsertRowid), changes: Number(r.changes) }, null);
    } catch (err) {
      if (cb) cb.call({}, err);
    }
    return this;
  }

  all(sql, params, cb) {
    if (typeof params === 'function') [cb, params] = [params, []];
    try {
      const rows = this.db.prepare(sql).all(...normalise(params)).map((r) => ({ ...r }));
      if (cb) cb.call({}, null, rows);
    } catch (err) {
      if (cb) cb.call({}, err);
    }
    return this;
  }

  exec(sql, cb) {
    try {
      this.db.exec(sql);
      if (cb) cb.call({}, null);
    } catch (err) {
      if (cb) cb.call({}, err);
    }
    return this;
  }

  close(cb) {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
    if (cb) cb(null);
  }
}

module.exports = { Database, OPEN_READWRITE: 2, OPEN_CREATE: 4, OPEN_FULLMUTEX: 0x10000, verbose() { return this; } };
