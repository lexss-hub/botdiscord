// Settings that used to be hard-coded in the two bots. They live in the database and are changed with /config.
const SNOWFLAKE = /^\d{17,20}$/;

const DEFINITIONS = {
  // ---- roles ----
  staff_role:   { type: 'role', def: '1461641953069498399', env: 'STAFF_ROLE_ID', help: 'Can use the key-management commands' },
  owner_role:   { type: 'role', def: '1475684442889781299', help: 'Can use /panel and /config (same owner role as in index.js)' },
  premium_role: { type: 'role', def: '1434842978932752405', env: 'PREMIUM_ROLE_ID', help: 'Given to users with a redeemed key' },
  // ---- channels ----
  log_channel:  { type: 'channel', def: null, help: 'Where the panel posts audit logs (redeem, whitelist, ...)' },
  buy_channel:  { type: 'channel', def: '1441359362529431553', help: 'Target of the "Get Key / Buy" button' },
  // ---- links ----
  script_url:   { type: 'url', def: 'https://temepek.com/loader', env: 'SCRIPT_URL', help: 'Premium loader URL that Get Script puts after script_key' },
  // ---- text / numbers ----
  panel_name:   { type: 'text', def: 'Lexs Hub', help: 'Shown in the panel title: "<name> Control Panel"' },
  hwid_cooldown_hours: { type: 'int', def: 12, min: 0, max: 720, help: 'Hours between HWID resets per user (0 = no limit)' },
};

const NAMES = Object.keys(DEFINITIONS);

/** Accepts an ID, <@&id> or <#id> for roles/channels. Returns { ok, value } or { ok:false, error }. */
function parseValue(name, raw) {
  const def = DEFINITIONS[name];
  if (!def) return { ok: false, error: `Unknown setting "${name}".` };
  const text = String(raw ?? '').trim();
  switch (def.type) {
    case 'role':
    case 'channel': {
      const id = (text.match(/\d{17,20}/) || [])[0];
      if (!id || !SNOWFLAKE.test(id)) return { ok: false, error: `Give a ${def.type} mention or ID.` };
      return { ok: true, value: id };
    }
    case 'url': {
      if (!/^https:\/\/[^\s"'`\\]+$/i.test(text) || text.length > 500) return { ok: false, error: 'Use a full https:// link without spaces or quotes.' };
      return { ok: true, value: text };
    }
    case 'int': {
      const n = Number(text);
      if (!Number.isInteger(n) || n < def.min || n > def.max) return { ok: false, error: `Use a whole number from ${def.min} to ${def.max}.` };
      return { ok: true, value: String(n) };
    }
    case 'text': {
      // eslint-disable-next-line no-control-regex
      if (text.length < 1 || text.length > 40 || /[\u0000-\u001F\u007F]/.test(text)) return { ok: false, error: 'Use 1 to 40 characters.' };
      return { ok: true, value: text };
    }
    default:
      return { ok: false, error: 'Unsupported setting type.' };
  }
}

/** DB value > legacy .env value > built-in default. */
function createSettings({ BotSetting, env = process.env }) {
  const cache = new Map();
  let loaded = false;

  async function load() {
    cache.clear();
    for (const row of await BotSetting.findAll()) cache.set(row.name, row.value);
    loaded = true;
  }

  function get(name) {
    const def = DEFINITIONS[name];
    if (!def) throw new Error(`Unknown setting: ${name}`);
    if (!loaded) throw new Error('Settings not loaded yet (call load() first)');
    if (cache.has(name)) return def.type === 'int' ? Number(cache.get(name)) : cache.get(name);
    const legacy = def.env ? env[def.env] : undefined;
    if (legacy && parseValue(name, legacy).ok) return parseValue(name, legacy).value;
    return def.def;
  }

  async function set(name, raw) {
    const parsed = parseValue(name, raw);
    if (!parsed.ok) return parsed;
    await BotSetting.upsert({ name, value: parsed.value });
    cache.set(name, parsed.value);
    return { ok: true, value: parsed.value };
  }

  async function reset(name) {
    if (!DEFINITIONS[name]) return { ok: false, error: `Unknown setting "${name}".` };
    await BotSetting.destroy({ where: { name } });
    cache.delete(name);
    return { ok: true };
  }

  const isCustom = (name) => cache.has(name);
  return { load, get, set, reset, isCustom };
}

/** https://discord.com/channels/<guild>/<channel> */
const channelLink = (guildId, channelId) => (channelId ? `https://discord.com/channels/${guildId}/${channelId}` : null);

module.exports = { DEFINITIONS, NAMES, parseValue, createSettings, channelLink };
