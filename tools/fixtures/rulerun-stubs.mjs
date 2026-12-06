// What ext/rulerun.js imports besides the rules (api.js, contacts.js, compose.js), in place of the
// built adapter, the address book and the composer, for tools/rulerun-test.mjs: a mailbox held in
// memory (box), which the test fills and reads. sendFails: true makes a send fail plainly, and an
// object makes it fail with those fields on the error (mayHaveSent, savedId), as an adapter's does.
export const box = { folders: {}, hdrs: {}, lost: new Set(), calls: [], built: true, people: {}, sent: [], sendFails: false };
export const reset = () => Object.assign(box, { folders: {}, hdrs: {}, lost: new Set(), calls: [], built: true, people: {}, sent: [], sendFails: false });

// api.js
export class Offline extends Error {}
export class Timeout extends Error {}
export const PROVIDER = { name: "Stub mail", id: "stub" };
export const dialect = null;
export const LIMITS = {};
export async function label() {}
export async function list(folderId, count, offset) {
  box.calls.push(["list", folderId]);
  const all = (box.folders[folderId] || []).slice().sort((a, b) => Number(b.headers.date) - Number(a.headers.date));
  return { messages: all.slice(offset, offset + count).map(m => ({ ...m, folder: { id: folderId } })) };
}
export async function searchScoped() { return { messages: [] }; }
export const listed = r => (r?.messages?.length || 0) + (r?.hidden?.length || 0);
export async function headers(m) {
  box.calls.push(["headers", m.id]);
  if (box.lost.has(m.id)) throw new Offline("the connection is lost");
  return box.hdrs[m.id] || {};
}
export async function body(id) { box.calls.push(["body", id]); return { text: `the text of ${id}`, html: "" }; }
export async function send(d) {
  if (box.sendFails) throw box.sendFails === true ? new Error("refused") : Object.assign(new Error("refused"), box.sendFails);
  box.sent.push(d);
  return { ms: 1 };
}
export async function deleteForever(ids) { box.calls.push(["deleteForever", ...ids]); }

// contacts.js
export async function isBuilt() { return box.built; }
export async function lookup(email) { return box.people[email] || null; }
export const pileOf = r => r.pile;
export async function learn() {}
export async function noteSent() {}

// compose.js
export async function ruleMessage({ mode, message, to }) {
  return { mode, to: mode === "reply" ? [message.headers.from[0]] : to.map(email => ({ email })), subject: message.headers.subject };
}
