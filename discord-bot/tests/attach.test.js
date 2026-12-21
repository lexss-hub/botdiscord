const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { install } = require('./support/fake-modules');
const { attachPanel, ensureCommands } = require('../panel/attach');
const { commandJson } = require('../panel/commands');
const shim = require('./support/sqlite3-shim');

install();
const baseEnv = { CLIENT_ID: '123456789012345678', GUILD_ID: '1421113462339272847', RUN_API: 'false' };
const textOf = (payload) => JSON.stringify((payload.components ?? []).map((c) => c.toJSON()));
const fakeInteraction = (extra) => {
  const i = {
    user: { id: '1', username: 'u', tag: 'u' }, guildId: '1', deferred: false, replied: false, replies: [], edits: [],
    inGuild: () => true, member: { roles: { cache: { has: () => false } } }, memberPermissions: { has: () => false },
    isButton: () => true, isChatInputCommand: () => false, isModalSubmit: () => false, customId: 'panel:info',
    reply: async (p) => { i.replied = true; i.replies.push(p); }, deferReply: async () => { i.deferred = true; },
    editReply: async (p) => { i.replied = true; i.edits.push(p); }, ...extra,
  };
  return i;
};

test('if the panel cannot start (bad database path), the original bot keeps working and panel users get a clear message', async () => {
  const client = new EventEmitter();
  const originalSeen = [];
  client.on('interactionCreate', (i) => originalSeen.push(i));
  const realError = console.error;
  console.error = () => {};
  try {
    const { ready } = attachPanel(client, { env: baseEnv, dialectModule: shim, startWorker: false, dbFactory: () => ({ init: async () => { throw new Error('cannot open database') }, models: {} }) });
    await ready.catch(() => {});

    const panelClick = fakeInteraction();
    client.emit('interactionCreate', panelClick);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(originalSeen.length, 0, 'still claimed, so the original never answers "owner only"');
    const answer = panelClick.replies[0] ?? panelClick.edits[0];
    assert.match(textOf(answer), /Something Went Wrong/);
    assert.match(textOf(answer), /reference/);

    const unrelated = fakeInteraction({ customId: 'free_script' });
    client.emit('interactionCreate', unrelated);
    assert.equal(originalSeen.length, 1, 'the original bot is untouched');
  } finally {
    console.error = realError;
  }
});

test('ensureCommands adds only the missing panel commands, one by one, and never deletes anything', async () => {
  const mine = commandJson().map((c) => c.name);
  const posted = [];
  const client = { rest: { get: async () => [{ name: 'update' }, { name: 'translate' }, { name: mine[0] }], post: async (route, { body }) => posted.push(body.name), put: async () => { throw new Error('must not PUT'); }, delete: async () => { throw new Error('must not DELETE'); } } };
  await ensureCommands(client, { clientId: '123456789012345678', guildId: '1421113462339272847' });
  assert.deepEqual(posted.sort(), mine.slice(1).sort());
});
