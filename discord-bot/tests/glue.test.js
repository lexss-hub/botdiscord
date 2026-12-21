// Runs YOUR UNMODIFIED index.js through start.js with Discord's network stubbed out.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { install } = require('./support/fake-modules');

const ORIGINAL_INDEX_SHA256 = 'aa00623885404bcbc5856516e21393bddf9ad399df94aa47ce2264044a0ddf19';
const GUILD = '1421113462339272847';
const putCalls = [];
let client;

before(async () => {
  install(); // sqlite3 -> node:sqlite shim (the real native module is not needed to test the glue)
  Object.assign(process.env, { TOKEN: 'test-token-not-real', CLIENT_ID: '123456789012345678', GUILD_ID: GUILD, RUN_API: 'false', PANEL_DB_PATH: ':memory:' });

  const realSetInterval = global.setInterval;
  global.setInterval = (...a) => { const t = realSetInterval(...a); t.unref?.(); return t; }; // index.js never clears its status timer

  const djs = require('discord.js');
  djs.REST.prototype.put = async (route, opts) => { putCalls.push({ route, body: opts.body }); return []; };
  djs.REST.prototype.get = async () => [];
  djs.REST.prototype.post = async () => ({});
  djs.Client.prototype.login = async function stubLogin() { client = this; return 'stub'; }; // no network

  require('../start.js');
  await client.panel.ready;
});

const fakeUser = { id: '111111111111111111', username: 'buyer', tag: 'buyer' };
function interaction(extra) {
  const i = {
    user: fakeUser, guildId: GUILD, deferred: false, replied: false, replies: [], edits: [],
    inGuild: () => true,
    member: { roles: { cache: { has: () => false } } },
    memberPermissions: { has: () => false },
    isButton: () => false, isChatInputCommand: () => false, isModalSubmit: () => false,
    options: { getSubcommand: () => null },
    reply: async (p) => { i.replied = true; i.replies.push(p); },
    deferReply: async () => { i.deferred = true; },
    editReply: async (p) => { i.replied = true; i.edits.push(p); },
    ...extra,
  };
  return i;
}
const textOf = (payload) => JSON.stringify((payload.components ?? []).map((c) => (c.toJSON ? c.toJSON() : c)));
const settle = () => new Promise((r) => setTimeout(r, 50));

test('index.js is byte-for-byte what you gave me', () => {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'index.js'))).digest('hex');
  assert.equal(sha, ORIGINAL_INDEX_SHA256);
});

test('the original bot still works through start.js: its free_script button replies with its own embed', async () => {
  const i = interaction({ isButton: () => true, customId: 'free_script' });
  client.emit('interactionCreate', i);
  await settle();
  assert.equal(i.replies.length, 1);
  assert.ok(i.replies[0].embeds?.length === 1, 'the original embed reply');
  assert.match(JSON.stringify(i.replies[0].embeds[0].toJSON()), /Lexs Hub Free Script/);
});

test('an interaction the original does not know is still answered by the original (its owner-only rule)', async () => {
  const i = interaction({ isButton: () => true, customId: 'something_else' });
  client.emit('interactionCreate', i);
  await settle();
  assert.match(i.replies[0].content, /hanya bisa digunakan oleh Owner/);
});

test('panel buttons are claimed: the panel answers (Components V2) and index.js is never involved', async () => {
  const seenByOriginal = [];
  const originals = client.listeners('interactionCreate');
  client.removeAllListeners('interactionCreate');
  client.on('interactionCreate', (i) => seenByOriginal.push(i));

  const i = interaction({ isButton: () => true, customId: 'panel:info' });
  client.emit('interactionCreate', i);
  await settle();
  assert.equal(seenByOriginal.length, 0, 'index.js handler must not see panel interactions');
  assert.equal(i.deferred, true);
  assert.match(textOf(i.edits[0]), /Premium User Information/);
  assert.match(textOf(i.edits[0]), /Unlinked \/ No Active License/);
  assert.equal(i.replies.length, 0, 'no "owner only" reply');

  const other = interaction({ isButton: () => true, customId: 'free_script' });
  client.emit('interactionCreate', other);
  assert.equal(seenByOriginal.length, 1, 'non-panel interactions still reach index.js');
  client.removeAllListeners('interactionCreate');
  for (const l of originals) client.on('interactionCreate', l);
});

test('panel slash commands are claimed and permission-checked by the panel', async () => {
  const i = interaction({ isChatInputCommand: () => true, commandName: 'stats' });
  client.emit('interactionCreate', i);
  await settle();
  assert.equal(i.replies.length, 1);
  assert.match(textOf(i.replies[0]), /Permission denied/);
  assert.match(textOf(i.replies[0]), /staff only/);
  assert.equal(i.deferred, false);
});

test('index.js\'s own command registration now carries the panel commands too (one PUT, nothing wiped)', async () => {
  client.user = { tag: 'Bot#0001', setActivity() {} };
  client.guilds.cache.set(GUILD, { memberCount: 3, members: { fetch: async () => {}, cache: { filter: () => ({ size: 0 }) } } });
  client.emit('ready');
  for (let n = 0; n < 40 && putCalls.length === 0; n += 1) await new Promise((r) => setTimeout(r, 25));
  assert.equal(putCalls.length, 1);
  const { route, body } = putCalls[0];
  assert.equal(route, `/applications/123456789012345678/guilds/${GUILD}/commands`);
  const names = body.map((c) => c.name).sort();
  assert.deepEqual(names, ['blacklist', 'checkkey', 'config', 'genkey', 'listvip', 'panel', 'removekey', 'resethwid', 'sendpanel', 'sethwidlimit', 'stats', 'syncvip', 'translate', 'update', 'whitelist']);
  assert.equal(new Set(names).size, names.length, 'no duplicates');
  for (const c of body) assert.ok(c.name && c.description, c.name);
});
