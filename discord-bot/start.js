// Start the bot with:  node start.js   (or: npm start)
//
// index.js is NOT modified. This launcher loads it as it is and adds the key-system panel next to it:
//  1. every slash command index.js registers also carries the panel commands;
//  2. interactions that belong to the panel are handled by the panel, everything else goes to index.js.
require('dotenv').config({ quiet: true });
const djs = require('discord.js');
const { attachPanel, mergeCommandRegistration } = require('./panel/attach');

mergeCommandRegistration(djs, { clientId: process.env.CLIENT_ID, guildId: process.env.GUILD_ID });

const originalLogin = djs.Client.prototype.login;
djs.Client.prototype.login = function loginWithPanel(...args) {
  try {
    attachPanel(this);
  } catch (err) {
    console.error('[panel] could not attach (the original bot keeps running):', err);
  }
  return originalLogin.apply(this, args);
};

require('./index.js');
