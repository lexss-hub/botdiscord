const net = require('net');
const path = require('path');
const { Routes } = require('discord.js');
const { createDb } = require('./db');
const { createSettings } = require('./settings');
const { createKeyService } = require('./keys');
const { createLogger } = require('./log');
const { createPanelHandlers, panelRoutes } = require('./panel');
const { createRouter } = require('./router');
const { commandJson } = require('./commands');

const ROOT = path.join(__dirname, '..');

const portIsFree = (port) => new Promise((resolve) => {
  const probe = net.createServer().once('error', () => resolve(false)).once('listening', () => probe.close(() => resolve(true)));
  probe.listen(port);
});

/** Runs your unchanged worker.js (the Roblox key API) inside this process. */
async function startApi(env) {
  if (String(env.RUN_API ?? 'true').toLowerCase() === 'false') {
    console.log('[panel] RUN_API=false: the key API (worker.js) is NOT started here. Run it yourself with `node worker.js`.');
    return;
  }
  const port = Number(env.PORT) || 3000;
  if (!(await portIsFree(port))) {
    console.error(`[panel] port ${port} is already in use, so the key API was not started. Free the port or set PORT in .env.`);
    return;
  }
  try {
    // eslint-disable-next-line global-require
    require(path.join(ROOT, 'worker.js'));
    console.log(`[panel] key API (worker.js) started on port ${port}`);
  } catch (err) {
    console.error('[panel] could not start worker.js. Did you run `npm install`?', err.message);
  }
}

/**
 * Makes the PUT that index.js sends to register its slash commands also carry the panel's commands.
 * Discord's PUT replaces the whole list, so registering the panel commands separately would be wiped.
 */
function mergeCommandRegistration(djs, { clientId, guildId }) {
  const proto = djs.REST.prototype;
  if (proto.put.__panelMerged) return;
  const original = proto.put;
  const guildRoute = Routes.applicationGuildCommands(clientId, guildId);
  proto.put = function patchedPut(route, options = {}) {
    if (route === guildRoute && Array.isArray(options.body)) {
      const mine = commandJson();
      const names = new Set(mine.map((c) => c.name));
      return original.call(this, route, { ...options, body: [...options.body.filter((c) => !names.has(c.name)), ...mine] });
    }
    return original.call(this, route, options);
  };
  proto.put.__panelMerged = true;
}

/** Safety net: if index.js never registered commands (it returns early in some cases), add ours one by one. */
async function ensureCommands(client, { clientId, guildId }) {
  const route = Routes.applicationGuildCommands(clientId, guildId);
  const existing = new Set((await client.rest.get(route)).map((c) => c.name));
  for (const json of commandJson()) {
    if (!existing.has(json.name)) {
      await client.rest.post(route, { body: json }); // POST adds/updates one command and leaves the others alone
      console.log(`[panel] registered /${json.name}`);
    }
  }
}

function attachPanel(client, { env = process.env, dialectModule, dbFactory = createDb, startWorker = true, commandCheckDelayMs = 20_000 } = {}) {
  const clientId = env.CLIENT_ID;
  const guildId = env.GUILD_ID;
  let ctx = null;

  const ready = (async () => {
    const db = dbFactory({ storage: env.PANEL_DB_PATH || path.join(ROOT, 'database.sqlite'), dialectModule });
    const { addedColumns } = await db.init();
    if (addedColumns.length) console.log(`[panel] database updated, added: ${addedColumns.join(', ')}`);
    const settings = createSettings({ BotSetting: db.models.BotSetting, env });
    await settings.load();
    const keys = createKeyService({ sequelize: db.sequelize, models: db.models, settings });
    const log = createLogger({ client, settings });
    const handlers = createPanelHandlers({ keys, settings, log });
    ctx = { client, db, sequelize: db.sequelize, models: db.models, settings, keys, log, routes: panelRoutes(handlers) };
    if (startWorker) await startApi(env);
    console.log('[panel] key system panel is ready');
    return ctx;
  })();
  ready.catch((err) => console.error('[panel] failed to start:', err));

  const router = createRouter({ whenReady: () => ready });

  // Interactions that belong to the panel never reach index.js (whose last lines would answer
  // "owner only" to anything it does not recognise).
  const originalEmit = client.emit;
  client.emit = function emitWithPanel(event, ...args) {
    if (event === 'interactionCreate' && router.claims(args[0])) {
      router.handle(args[0]).catch((err) => console.error('[panel] unhandled:', err));
      return true;
    }
    return originalEmit.call(this, event, ...args);
  };

  let scheduled = false;
  const onReady = () => {
    if (scheduled) return;
    scheduled = true;
    const timer = setTimeout(() => ensureCommands(client, { clientId, guildId }).catch((err) => console.error('[panel] command check failed:', err.message)), commandCheckDelayMs);
    timer.unref?.();
  };
  client.once('ready', onReady);
  client.once('clientReady', onReady);

  client.panel = { ready, router }; // handy for tests and diagnostics
  return client.panel;
}

module.exports = { attachPanel, mergeCommandRegistration, ensureCommands, startApi };
