const { DiscordAPIError } = require('discord.js');

/** All visible text + buttons of a V2 payload, read from the real builders' JSON. */
function inspect(payload) {
  const out = { texts: [], buttons: [], accents: [], flags: payload.flags };
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 17) out.accents.push(n.accent_color);
    if (n.type === 10) out.texts.push(n.content);
    if (n.type === 2) out.buttons.push({ label: n.label, id: n.custom_id, style: n.style, url: n.url });
    for (const c of n.components ?? []) walk(c);
  };
  for (const c of payload.components) walk(c.toJSON ? c.toJSON() : c);
  out.text = out.texts.join('\n');
  return out;
}

function fakeMember({ roles = [], addRole } = {}) {
  const set = new Set(roles);
  return {
    roles: {
      cache: set,
      add: async (id) => {
        if (addRole) await addRole(id);
        set.add(id);
      },
    },
  };
}

function fakeInteraction({ userId = '111111111111111111', username = 'buyer', roles = [], addRole, modalKey, guildId = '1421113462339272847' } = {}) {
  const i = {
    user: { id: userId, username, tag: username },
    member: fakeMember({ roles, addRole }),
    guildId,
    replies: [],
    replied: false,
    deferred: false,
    fields: { getTextInputValue: () => modalKey },
    editReply: async (p) => { i.replied = true; i.replies.push(p); },
    showModal: async (m) => { i.modal = m; i.replied = true; },
  };
  i.last = () => inspect(i.replies.at(-1));
  return i;
}

const permissionError = () => new DiscordAPIError({ code: 50013, message: 'Missing Permissions' }, 50013, 403, 'PUT', 'url', {});

module.exports = { inspect, fakeMember, fakeInteraction, permissionError };
