// Changes to messages: the line their requests go in (run, act), the list's own copy of a change,
// moving, marking and starring rows, the toolbar's actions, and Contacts following mail into Trash
// and Spam.
import * as api from "./api.js";
import * as compose from "./compose.js";
import * as contacts from "./contacts.js";
import * as people from "./people.js";
import { plural } from "./text.js";
import { folderByType, folderName, folderType, inboxId, sameAcct, state, stillIn } from "./state.js";
import { handleError, notify, status } from "./notices.js";
import { fresh, grew, listDirty, refreshStarredCount, unreadNow,
  updateFolderCounts } from "./folders.js";
import { loadList, paintRow, refreshLater, renderList, rowEl, select, settles, showListHead,
  targetIds, updateToolbar } from "./list.js";
import { flagKept, forgetKept } from "./views.js";
import { clearReader, keptUnread, open, readerRow } from "./reader.js";
import { cancelSend, pendingSends } from "./writing.js";
import { aboutMessages, hist, pushUndo, redo, undo, undoTheirs } from "./undo.js";
import { openMovePicker } from "./menus.js";

// ---------- local model updates ----------
function applyFlags(ids, flags) {
  const set = new Set(ids);
  state.messages.forEach((m, i) => {
    if (!set.has(m.id)) return;
    const wasUnread = !m.flags?.read;
    m.flags = { ...(m.flags || {}), ...flags };
    const el = rowEl(i);
    if (el) paintRow(el, m, i);
    if ("read" in flags && wasUnread !== !m.flags.read) for (const id of countedIn(m)) bumpFolder(id, 0, m.flags.read ? -1 : 1);
  });
  // after the list's own rows, which another view may keep as well, are counted
  flagKept(set, flags);
  updateFolderCounts(); updateToolbar();
}

// Rows taken out of the list (removeLocal), and the way to put any of them back while the list is
// still the one they left: each in its place again, before the first of the rows that followed it
// that is still listed.
function takeOut(ids) {
  const v = state.view, gone = new Set(ids), places = new Map();
  state.messages.forEach((m, i) => { if (gone.has(m.id)) places.set(m.id, { row: m, after: state.messages.slice(i + 1).map(x => x.id) }); });
  removeLocal(ids);
  return back => {
    if (state.view !== v) return;
    const list = [...state.messages], cursor = state.messages[state.selected]?.id, set = new Set(back);
    for (const [id, p] of places) if (set.has(id) && !list.some(m => m.id === id)) {
      const listed = new Set(list.map(m => m.id)), next = p.after.find(x => listed.has(x));
      const at = next == null ? -1 : list.findIndex(m => m.id === next);
      list.splice(at < 0 ? list.length : at, 0, p.row);
    }
    state.messages = list;
    if (cursor != null) state.selected = state.anchor = list.findIndex(m => m.id === cursor);
    renderList();
  };
}

// Remove rows that left the current view and keep the cursor on a sensible row.
export function removeLocal(ids) {
  const set = new Set(ids);
  const keep = state.messages.filter(m => !set.has(m.id));
  if (keep.length === state.messages.length) return;
  const cur = state.messages[state.selected];
  const curRemoved = cur && set.has(cur.id);
  // A removed cursor moves to the first remaining row after it, else the last one before it.
  const after = curRemoved ? state.messages.slice(state.selected + 1).find(m => !set.has(m.id)) : null;
  state.messages = keep;
  for (const id of ids) state.marked.delete(id);
  const openGone = state.openId && set.has(state.openId);
  state.selected = !curRemoved ? keep.findIndex(m => m.id === cur?.id) : after ? keep.indexOf(after) : keep.length - 1;
  state.anchor = state.selected;
  renderList();
  if (curRemoved && state.selected >= 0) select(state.selected);
  if (openGone) followCursor();
}

// The open message left the list: the reader moves on to the cursor row and empties only when
// the list does. While composing, opening would close the draft, so the reader just clears.
export function followCursor() {
  if (state.selected >= 0 && !compose.isOpen()) open(state.selected, "auto"); else clearReader();
}

// A read, or a move out of the folder, also takes from its new mail, as one a check sees does (grew).
export function bumpFolder(id, dTotal, dUnread) {
  const f = state.byId.get(id); if (!f) return;
  f.total = Math.max(0, (f.total || 0) + dTotal);
  f.unread = Math.max(0, (f.unread || 0) + dUnread);
  if (dUnread < 0 && fresh.has(id)) { const n = fresh.get(id) + dUnread; if (n > 0) fresh.set(id, n); else fresh.delete(id); }
}
// The folders whose unread count holds a message: its own, and every label of it that the folder
// pane lists, since Gmail counts unread mail by label (a Yahoo row has no labels).
const countedIn = m => [...new Set([m.folder?.id, ...(m.labelIds || [])])].filter(id => state.byId.has(id));

// ---------- serialisation ----------
// A change the user makes to messages shows at once, and its request goes to the mail service in
// its turn: requests go one at a time, in the order the changes were made (the line, which each
// change holds until it is done, its undo entry pushed). act(fn) is for the user's own changes to
// rows: fn runs at once and is handed send(work), which makes the request work() in its turn.
// run(fn) is for a turn of its own (undo, redo, a rule's run, a change an assistant makes): fn runs
// once the changes before it are done, and the ones after it wait for it. Nothing is refused for
// coming while another change is on its way.
// While a change is under way or waiting (busy), polls hold off, and loads of the list already in
// flight are passed over, so they cannot undo it: a first page among them is asked for again once
// the changes are over, and a refresh among them is made then (later), as are a refresh asked for
// meanwhile and a second load of a view opened meanwhile (loadList).
// acted counts the changes begun and the requests they make, so that a folder answer asked for
// before one can be told; actsUnderWay the user's changes not yet done and sending the requests on
// their way, which a folder answer asked for meanwhile misses; entriesDue the user's changes that
// make an entry of the undo history (all but the mark-read timer's), which an undo asked for
// meanwhile waits for (undoTheirs).
export let busy = false, acted = 0, actsUnderWay = 0, sending = 0;
let underWay = 0, entriesDue = 0, line = Promise.resolve();
// The messages the user's changes under way change (claimed: id -> how many), which a rule's run
// leaves alone, as it does those the user changed before it (touchedSince). send.claim(ids), which
// moveRows and setFlagRows call, claims them until the change is done.
const claimed = new Map();
export let later = { fresh: false, refresh: false, focusId: null, view: null };
function inOrder(work) {
  const p = line.then(work);
  line = p.catch(() => {});
  return p;
}
export function run(fn) { return begin(() => inOrder(fn)); }
// entry: fn makes an entry of the undo history
export function act(fn, { entry = true } = {}) {
  let done;
  const before = line, held = new Promise(ok => { done = ok; });
  line = line.then(() => held);
  ++actsUnderWay; if (entry) ++entriesDue;
  const mine = [], send = work => before.then(work);
  send.claim = ids => { for (const id of ids) { claimed.set(id, (claimed.get(id) || 0) + 1); mine.push(id); } };
  const release = () => { for (const id of mine) { const n = claimed.get(id) - 1; if (n) claimed.set(id, n); else claimed.delete(id); } };
  return begin(() => fn(send)).finally(() => { release(); --actsUnderWay; if (entry) --entriesDue; done(); });
}
async function begin(fn) {
  if (state.loading) later.fresh = true;
  refreshLater();               // a refresh in flight, which this makes stale
  ++underWay; busy = true; ++acted; ++state.listToken; updateToolbar();
  try { return await fn(); } finally { if (!--underWay) changesOver(); }
}
// later.view: the view the message to open (focusId) is in, which is opened there only
function changesOver() {
  busy = false; updateToolbar();
  const { fresh, refresh, focusId, view } = later;
  later = { fresh: false, refresh: false, focusId: null, view: null };
  if ((fresh || refresh) && state.loading) loadList("fresh");
  else if (refresh || (state.view.kind === "folder" && listDirty.has(state.view.folderId))) loadList("refresh", view === state.view ? focusId : null);
  settles();
}
// A change's request to the mail service, in its turn (send), counted while it is on its way.
const request = (send, work) => send(async () => { ++acted; ++sending; try { return await work(); } finally { --sending; } });
// The unread counts the user's change makes while a rule's run on new mail is under way (arrivals:
// the counts each such run began from) are added to what the run began from, so that it does not
// take them for new mail (inTurn). user: the change is the user's (send.claim); fn makes the
// counts.
const arrivals = new Set();
function userCounts(user, fn) {
  if (!user || !arrivals.size) { fn(); return; }
  const was = unreadNow();
  fn();
  for (const [id, n] of unreadNow()) for (const from of arrivals) if (from.has(id)) from.set(id, from.get(id) + n - (was.get(id) || 0));
}

// ---------- actions ----------
export const byIds = ids => { const set = new Set(ids); return state.messages.filter(m => set.has(m.id)); };
// The same, with the message open in the reader where the list no longer holds it.
export const rowsOrOpen = ids => { const out = byIds(ids); if (readerRow && ids.includes(readerRow.id) && !out.some(m => m.id === readerRow.id)) out.push(readerRow); return out; };
// The folder the first of the messages is in, which tells their account: a linked account (another
// mailbox added to this one) has an Inbox, Archive, Spam and Trash of its own.
export const homeOf = ids => { const m = rowsOrOpen(ids)[0]; return state.byId.get(m?.folder?.id ?? (state.view.kind === "folder" ? state.view.folderId : null)) || null; };
const groupBy = (pairs) => { const g = new Map(); for (const [k, v] of pairs) { if (!g.has(k)) g.set(k, []); g.get(k).push(v); } return g; };
// Some messages of a batch failed: say how many, and that the rest went through.
const DONE = { mark: "changed", star: "changed", move: "moved", archive: "archived", delete: "deleted", spam: "marked as spam", notspam: "marked not spam" };
const partial = (r, what) => {
  if (!r.failed.length) return;
  const n = r.failed.length, total = n + r.ok.length;
  const err = Object.assign(new Error(`${n} of ${total} failed`), { detail: { failed: r.failed } });
  notify(`${n} of ${plural(total, "message")} could not be ${DONE[what] || "changed"}; the rest were.`, { err, what });
};

// ---------- changes to messages given as rows ----------
// The change an action makes, for messages given as rows: the list's own, or rows from elsewhere
// (a rule's run). The folder counts, the list, the reader and Contacts are kept as the action keeps
// them, also for a message the list does not hold, and the given rows say what the mailbox now says,
// also once the change is undone or redone. Each answers what an undo entry needs, without pushing
// one, so a caller can make one entry of several changes: { ok, failed, ms, done (the rows changed),
// touches, about(verb, tail) (the history's words for them), undo(), redo() }. A row may be a stub
// ({ id }) whose state is unknown: it is changed, and an undo leaves it alone.
const inList = id => state.messages.some(m => m.id === id);
// the list's own row where it holds the message, which is its newest state
export function current(rows) {
  const listed = new Map(state.messages.map(m => [m.id, m]));
  return rows.map(m => listed.get(m.id) || m);
}

// Read or unread, starred or not; flag is "read" or "flagged". The change shows at once, for every
// message asked for, and send (act's) makes the request in its turn; without it the request is made
// at once. What the mail service did not change is shown as it was again before this answers.
export async function setFlagRows(given, flag, value, send = work => work()) {
  const isRead = flag === "read", change = isRead ? api.setRead : api.setStarred;
  const rows = current(given), ids = rows.map(m => m.id), before = rows.filter(m => m.flags).map(m => [!!m.flags[flag], m.id]);
  send.claim?.(ids);
  // The unread counts a change from read state from to read state to makes, for the messages ids
  // among pool that are outside the list: applyFlags keeps them for the list's rows.
  const outside = (pool, ids, to, from) => {
    if (isRead && to !== from) for (const m of pool) if (m.flags && ids.includes(m.id) && !inList(m.id)) for (const f of countedIn(m)) bumpFolder(f, 0, to ? -1 : 1);
  };
  // the flag of ids shown as value, or (back) as each was before; a message marked unread stays so
  // when the reader opens it by itself (keptUnread)
  const keptWas = new Map(ids.map(id => [id, keptUnread.has(id)]));
  const show = (ids, back = false) => {
    for (const [on, g] of groupBy(before.filter(([, id]) => ids.includes(id)))) { outside(rows, g, back ? on : value, back ? value : on); if (back) applyFlags(g, { [flag]: on }); }
    if (!back) applyFlags(ids, { [flag]: value });
    if (isRead) for (const id of ids) if (back ? keptWas.get(id) : !value) keptUnread.add(id); else keptUnread.delete(id);
  };
  const user = !!send.claim;
  userCounts(user, () => show(ids));
  let r;
  try { r = await request(send, () => change(ids, value)); } catch (e) { userCounts(user, () => show(ids, true)); throw e; }
  const okSet = new Set(r.ok), done = rows.filter(m => okSet.has(m.id)), refused = ids.filter(id => !okSet.has(id));
  if (refused.length) userCounts(user, () => show(refused, true));
  if (!isRead) refreshStarredCount();
  // The counts and the list's rows as an undo or a redo changes them, from read state from to to.
  const recount = (ids, to, from) => {
    if (!isRead) return;
    outside(done, ids, to, from);
    applyFlags(ids, { read: to });
  };
  const was = new Map(before.map(([on, id]) => [id, on]));
  const note = to => { for (const m of given) if (okSet.has(m.id)) m.flags = { ...(m.flags || {}), [flag]: to(m.id) }; };
  note(() => value);
  const named = done.filter(m => m.headers);
  return { ...r, done, touches: r.ok.map(id => `m:${id}:${isRead ? "read" : "star"}`),
    about: (verb, tail = "") => aboutMessages(named, r.ok.length, verb, tail),
    undo: async () => {
      const out = [];
      for (const [on, g] of groupBy(before.filter(([, id]) => okSet.has(id)))) { const res = await change(g, on); out.push(res); recount(res.ok, on, value); }
      note(id => was.has(id) ? was.get(id) : value);
      return out;
    },
    redo: async () => {
      const out = await change(r.ok, value), again = new Set(out.ok);
      for (const [on, g] of groupBy(before.filter(([, id]) => again.has(id)))) recount(g, value, on);
      note(() => value);
      return out;
    } };
}

// The draft the composer holds moves as it was last written, so that undo brings back what was
// typed: it is saved first, and its row takes the id of that save (each save gives a draft a new
// id), for the move, the list and undo to follow. Throws, moving nothing, when it cannot be saved.
async function toLatestDraft(rows) {
  const m = rows.find(x => compose.holds(x.id)); if (!m) return;
  const id = await compose.saveLatest();
  if (!id || id === m.id) return;
  if (state.marked.delete(m.id)) state.marked.add(id);
  m.id = id;
}

// A search of a folder counts its matches in other folders (state.elseN), on a line under its list
// or in its heading: n more of them, or as many fewer for a negative n, while that search is shown.
function countElsewhere(v, n) {
  if (!n || state.view !== v) return;
  state.elseN = Math.max(0, state.elseN + n);
  showListHead(v);
}

// To a folder. Null when every message is in it already, or is being moved already (preparing: its
// draft being saved first). The move shows at once, for every message asked for, and send (act's)
// makes the request in its turn; without it the request is made at once. What the mail service
// did not move is put back before this answers: the counts as they were and, while the list is the
// one the move was made in, each row in its place again (takeOut).
const preparing = new Set();
export async function moveRows(given, dest, send = work => work()) {
  const rows = current(given).filter(m => !preparing.has(m.id));
  if (!rows.length) return null;
  const user = !!send.claim, asked = rows.map(m => m.id);
  send.claim?.(asked);
  for (const id of asked) preparing.add(id);
  try { await toLatestDraft(rows); } finally { for (const id of asked) preparing.delete(id); }
  send.claim?.(rows.map(m => m.id));      // a held draft's new id, from its save
  const fallback = state.view.kind === "folder" ? state.view.folderId : null;
  const origins = rows.map(m => ({ id: m.id, from: m.folder?.id ?? fallback, unread: !m.flags?.read }));
  const moving = origins.filter(o => o.from !== dest.id);
  if (!moving.length) return null;
  const ids = moving.map(o => o.id), openWas = state.openId;
  // the folder each message is shown in, for a provider whose move depends on it (Gmail's labels)
  const from = Object.fromEntries(moving.filter(o => o.from != null).map(o => [o.id, o.from]));
  // the history's words come from the rows as they were: whether a message was the user's own
  // (Sent, Drafts) decides whom it names
  const said = rows.map(m => ({ ...m }));
  // The messages that leave the list (out). A folder's list holds that folder's mail, and a search
  // of a folder with its subfolders (scope) holds theirs: a message that is in none of them any
  // more leaves, and the search counts it among its matches in other folders (counted), which
  // leave out Trash and Spam. A search of all mail, Starred and a conversation hold mail of every
  // folder, and lose a message only to Trash or Spam.
  const v = state.view, scope = v.kind === "search" && v.scope?.ids?.length ? v.scope.ids : null, rowOf = new Map(rows.map(m => [m.id, m]));
  const out = v.kind === "folder" ? (v.folderId !== dest.id ? ids : [])
    : scope ? ids.filter(id => !stillIn(rowOf.get(id), dest, scope))
    : outOfMail(dest) ? ids : [];
  const counted = new Set(scope && !outOfMail(dest) ? out.filter(inList) : []);
  // what the list shows now, to put back: the rows leaving it (takeOut), and each row staying with
  // its folder
  const gone = new Set(ids), folders = new Map(rows.map(m => [m.id, m.folder]));
  userCounts(user, () => { for (const o of moving) { bumpFolder(o.from, -1, o.unread ? -1 : 0); bumpFolder(dest.id, 1, o.unread ? 1 : 0); } });
  countElsewhere(v, counted.size);
  const putRows = out.length ? takeOut(out) : null;
  forgetKept(ids, dest);
  // the rows that stay, which are those of ids the list still holds, are shown in dest
  if (out.length < ids.length) { for (const m of byIds(ids)) m.folder = { ...(m.folder || {}), id: dest.id, name: dest.name }; renderList(); }
  // messages that came into the folder being shown are listed once the changes are over
  if (v.kind === "folder" && v.folderId === dest.id) listDirty.add(dest.id);
  // the open message moved from outside the list leaves the reader
  if (readerRow && gone.has(readerRow.id) && !inList(readerRow.id)) clearReader();
  updateFolderCounts();
  const putBack = back => {
    const set = new Set(back);
    userCounts(user, () => { for (const o of moving) if (set.has(o.id)) { bumpFolder(o.from, 1, o.unread ? 1 : 0); bumpFolder(dest.id, -1, o.unread ? -1 : 0); } });
    countElsewhere(v, -back.filter(id => counted.has(id)).length);
    if (putRows) putRows(back);
    if (out.length < ids.length && state.view === v) { for (const m of byIds(back)) m.folder = folders.get(m.id); renderList(); }
    updateFolderCounts();
  };
  let r;
  try { r = await request(send, () => api.move(ids, dest.id, { from })); } catch (e) { putBack(ids); throw e; }
  const okSet = new Set(r.ok), done = moving.filter(o => okSet.has(o.id)), moved = rows.filter(m => okSet.has(m.id));
  const refused = ids.filter(id => !okSet.has(id));
  if (refused.length) putBack(refused);
  // A draft the composer holds is no longer being written once it is moved (deleted to Trash): the
  // composer closes with nothing left to save, so no later save brings it back to Drafts.
  if (r.ok.some(id => compose.holds(id))) compose.close(false);
  const known = done.filter(o => o.from);
  // Contacts mirrors the mail outside Trash and Spam: these messages have left it, or come back
  // to it, and an undo turns that round (see mailLeft). A message that comes back into Drafts was
  // never sent, so it tells nothing of whom the user writes to.
  const unsent = f => folderType(f) === "DRAFT", origin = new Map(known.map(o => [o.id, o.from]));
  const toDest = unsent(dest) ? [] : moved, toOrigin = moved.filter(m => !unsent(state.byId.get(origin.get(m.id))));
  const [went, came] = outOfMail(dest) ? [() => mailLeft(moved), () => mailBack(toOrigin)]
    : done.some(o => outOfMail(state.byId.get(o.from))) ? [() => mailBack(toDest), () => mailLeft(moved)] : [() => {}, () => {}];
  went();
  const place = to => { for (const m of given) { const f = okSet.has(m.id) && state.byId.get(to(m.id)); if (f) m.folder = { ...(m.folder || {}), id: f.id, name: f.name }; } };
  place(() => dest.id);
  // A provider that can take back exactly what its move changed says how (undo); otherwise each
  // message moves back to the folder it came from. A redo's own answer undoes the redo.
  // Either changes the counts as the move did, for the messages it moved (res), out of the folder
  // away(o) gives into the one to(o) gives; a message is unread as the list shows it, or else as
  // it was when it moved.
  const recount = (res, away, to) => {
    const ok = new Set([res].flat(2).flatMap(x => x?.ok || []));
    for (const o of done) if (ok.has(o.id)) { const m = state.messages.find(x => x.id === o.id), u = (m ? !m.flags?.read : o.unread) ? 1 : 0; bumpFolder(away(o), -1, -u); bumpFolder(to(o), 1, u); }
    updateFolderCounts();
  };
  let last = r;
  return { ...r, done: moved, moved: done.length, reopen: openWas && okSet.has(openWas) ? openWas : null, touches: done.map(o => `m:${o.id}:folder`),
    about: (verb, tail = "") => aboutMessages(said.filter(m => okSet.has(m.id)), done.length, verb, tail),
    undo: async () => {
      const out = [];
      if (last.undo) out.push(await last.undo());
      else {
        for (const [to, g] of groupBy(known.map(o => [o.from, o.id]))) out.push(await api.move(g, to));
        if (known.length < done.length) notify(`${done.length - known.length} message(s) had no known origin folder and stayed in ${dest.name}`, { info: true });
      }
      recount(out, () => dest.id, o => o.from);
      came(); place(id => origin.get(id));
      for (const [to, g] of groupBy(known.map(o => [o.from, o.id]))) { const f = state.byId.get(to); if (f) forgetKept(g, f); }
      return out.flat();
    },
    redo: async () => {
      last = await api.move(done.map(o => o.id), dest.id, { from });
      recount(last, o => o.from, () => dest.id); went(); place(() => dest.id); forgetKept(done.map(o => o.id), dest);
      return last;
    } };
}

// A label added or taken off (a provider with labels as well as folders: api.label), the message
// staying where it is; the label's count follows.
export async function labelRows(given, labelId, on) {
  const rows = current(given);
  const r = await api.label(rows.map(m => m.id), labelId, on);
  const okSet = new Set(r.ok), done = rows.filter(m => okSet.has(m.id));
  const note = has => { for (const m of new Set([...given, ...done])) if (okSet.has(m.id)) m.labelIds = has ? [...new Set([...(m.labelIds || []), labelId])] : (m.labelIds || []).filter(l => l !== labelId); };
  // The label's count, for the messages whose label this changed (ids), now and on an undo or redo.
  const changed = done.filter(m => !!m.labelIds?.includes(labelId) !== on);
  const recount = (ids, adds) => {
    for (const m of current(changed)) if (ids.includes(m.id)) bumpFolder(labelId, adds ? 1 : -1, m.flags?.read ? 0 : (adds ? 1 : -1));
    updateFolderCounts();
  };
  recount(r.ok, on);
  note(on);
  if (state.view.kind === "folder" && state.view.folderId === labelId && done.length) listDirty.add(labelId);
  const named = done.filter(m => m.headers);
  return { ...r, done, touches: r.ok.map(id => `m:${id}:folder`), about: (verb, tail = "") => aboutMessages(named, r.ok.length, verb, tail),
    undo: async () => { const out = await api.label(r.ok, labelId, !on); recount(out.ok, !on); note(!on); return out; },
    redo: async () => { const out = await api.label(r.ok, labelId, on); recount(out.ok, on); note(on); return out; } };
}
// The ids among these that an action of the user's has changed since t (an entry of the undo
// history done since then) or is changing (claimed), which a rule's run then leaves alone.
export function touchedSince(ids, t) {
  const want = new Set(ids), out = new Set();
  for (const e of hist.entries) if (e.done && !e.auto && e.at >= t) for (const k of e.touches || []) { const id = k.split(":")[1]; if (k.startsWith("m:") && want.has(id)) out.add(id); }
  for (const id of want) if (claimed.has(id)) out.add(id);
  return out;
}

// A change the app makes by itself (a rule's run) takes its turn among the user's own: it waits
// for those made before it, and those made after it wait for it.
// arrival: the change is a rule's on new mail, whose filing moves what is new with the mail.
export async function inTurn(change, { arrival = false } = {}) {
  let out, failed = null;
  await run(async () => {
    const before = arrival ? unreadNow() : null;
    if (before) arrivals.add(before);
    try { out = await change(); } catch (e) { failed = e; }
    if (before) { arrivals.delete(before); grew(before, true); }
  });
  if (failed) throw failed;
  return out;
}

// The rows for ids an action is given: the list's, the open message's, and a stub for any other.
const rowsFor = ids => { const rows = rowsOrOpen(ids), have = new Set(rows.map(m => m.id)); return rows.concat(ids.filter(id => !have.has(id)).map(id => ({ id }))); };

// send: act's, which makes the request in its turn.
export async function doSetRead(ids, read, send) {
  if (!ids.length) return;
  try {
    const c = await setFlagRows(rowsFor(ids), "read", read, send);
    status(`marked ${plural(c.ok.length, "message")} ${read ? "read" : "unread"}`, { ms: c.ms }); partial(c, "mark");
    pushUndo({ label: c.about("mark", read ? " read" : " unread"), count: c.ok.length, touches: c.touches, undo: c.undo, redo: c.redo });
  } catch (e) { handleError(e, "mark"); }
}

export async function doSetStarred(ids, flagged, send) {
  if (!ids.length) return;
  try {
    const c = await setFlagRows(rowsFor(ids), "flagged", flagged, send);
    status(`${flagged ? "starred" : "unstarred"} ${plural(c.ok.length, "message")}`, { ms: c.ms }); partial(c, "star");
    pushUndo({ label: c.about(flagged ? "star" : "unstar"), count: c.ok.length, touches: c.touches, undo: c.undo, redo: c.redo });
  } catch (e) { handleError(e, "star"); }
}

// The history's words and the status line's for each kind of move.
const MOVE_WORDS = where => ({ move: ["move", ` to ${where}`], archive: ["archive"], delete: ["delete"], spam: ["mark", " as spam"], notspam: ["mark", " not spam"], undelete: ["restore", ` to ${where}`] });
const MOVE_SAID = (n, where) => ({ move: `moved ${n} to ${where}`, archive: `archived ${n}`, delete: `deleted ${n}`, spam: `marked ${n} as spam`, notspam: `marked ${n} not spam, moved to Inbox`, undelete: `restored ${n} to ${where}` });

export async function doMove(ids, folderId, verb = "move", send) {
  if (!ids.length) return;
  let dest = state.byId.get(String(folderId)); if (!dest) { status("unknown destination folder", { blink: true }); return; }
  // A linked account's mail stays in its own folders (the mail service refuses a move to another
  // account's): Delete, Archive, Spam, Not spam and Undelete go to the folder of that kind in the
  // messages' account, and a move to a folder of another account is not asked for. Neither is a
  // move of several accounts' mail at once (a search of all mail lists every account's), which has
  // no one folder to go to.
  const home = homeOf(ids);
  if (home && rowsOrOpen(ids).some(m => { const f = state.byId.get(m.folder?.id); return !!f && !sameAcct(f, home); })) { status("the selection holds mail of more than one mailbox: select one mailbox's mail at a time", { blink: true }); return; }
  if (home && !sameAcct(home, dest)) {
    const own = verb === "move" ? null : folderByType(folderType(dest), home);
    if (!own) { status(verb === "move" ? "mail cannot be moved to a folder of another mailbox" : `its mailbox has no ${folderName(dest)} folder`, { blink: true }); return; }
    dest = own;
  }
  try {
    const c = await moveRows(rowsOrOpen(ids), dest, send);
    if (!c) { status(`already in ${folderName(dest)}`, { blink: true }); return; }
    const where = folderName(dest).split("/").pop();
    status(MOVE_SAID(plural(c.moved, "message"), where)[verb], { ms: c.ms }); partial(c, verb);
    pushUndo({ label: c.about(...MOVE_WORDS(where)[verb]), reopen: c.reopen, count: c.moved, touches: c.touches, undo: c.undo, redo: c.redo });
  } catch (e) { handleError(e, verb); }
}

// ---------- contacts mirror the mail that is kept ----------
// Mail in Trash and Spam is not mail with a person (a person's search leaves both out). When
// messages go there, each address in them that the book knows is looked up, a little after and one
// at a time, and forgotten if no mail with it is left (the ones the user pinned or hid, and the
// ones mail was copied to, stay: contacts.forget). When messages come back out, their addresses
// are learned again as a scan would have learned them. Undo and redo of such a move do the same,
// so a delete undone leaves the book as it was.
export const outOfMail = f => ["TRASH", "BULK"].includes(folderType(f));
const CHECK_MAX = 200, CHECK_GAP = 300, CHECK_AFTER = 1500;
const toCheck = new Set();
let checking = false;
export const pause = ms => new Promise(ok => setTimeout(ok, ms));
const addressesOf = msgs => [...new Set(msgs.flatMap(m => [...(m.headers?.from || []), ...(m.headers?.to || []), ...(m.headers?.cc || [])]).map(a => (a.email || "").toLowerCase()).filter(Boolean))];
function mailLeft(msgs) {
  for (const e of addressesOf(msgs)) if (toCheck.size < CHECK_MAX) toCheck.add(e);
  if (!checking && toCheck.size) checkContacts();
}
async function mailBack(msgs) {
  for (const e of addressesOf(msgs)) toCheck.delete(e);
  try { await contacts.learn(msgs); } catch (e) { console.error("contacts", e); }
  if (people.isShown()) people.reload();
}
async function checkContacts() {
  checking = true;
  let forgot = 0;
  try {
    await pause(CHECK_AFTER);               // the move has reached the provider's search by then
    while (toCheck.size) {
      const email = toCheck.values().next().value;
      toCheck.delete(email);
      const known = await contacts.lookup(email);
      if (!known || known.copied || known.given || known.added) continue;     // not in the book, or kept whatever a search says: nothing to ask
      let left;
      try { left = (await api.search(api.queries.person(email), 1)).messages?.length > 0; } catch { continue; }   // not known: it stays
      if (!left && !toCheck.has(email)) forgot += (await contacts.forget([email])).length;
      await pause(CHECK_GAP);
    }
  } catch (e) { console.error("contacts", e); }
  finally { checking = false; }
  if (forgot && people.isShown()) people.reload();
}

// Spam is a move to the spam folder (the provider's filter learns from the move); Not spam moves to Inbox.
export const inSpamView = () => state.view.kind === "folder" && folderType(state.byId.get(state.view.folderId)) === "BULK";
async function doSpam(ids, send) {
  const msgs = byIds(ids);
  const allSpam = msgs.length && msgs.every(m => folderType(state.byId.get(m.folder?.id)) === "BULK");
  if (inSpamView() || allSpam) { await doMove(ids, inboxId(), "notspam", send); return; }
  const bulk = folderByType("BULK"); if (!bulk) { status("no Spam folder", { blink: true }); return; }
  await doMove(ids, bulk.id, "spam", send);
}

async function doArchive(ids, send) {
  const f = folderByType("ARCHIVE"); if (!f) { status("no Archive folder", { blink: true }); return; }
  await doMove(ids, f.id, "archive", send);
}

// Undelete moves the reader's message from Trash to Inbox: Trash keeps no record of where a
// message came from, and Inbox is where it is found again.
export const rowInTrash = m => folderType(state.byId.get(m?.folder?.id)) === "TRASH";
// The types of the folders a row is in: its own, else the one listed, and in Gmail every label it
// carries (rows name every folder they are in: labelIds).
export const rowTypes = m => [state.byId.get(m?.folder?.id) || state.byId.get(state.view.folderId), ...(m?.labelIds || []).map(id => state.byId.get(id))].map(folderType);
// A draft is one wherever it is listed: in Drafts, a search, Starred or a conversation, and under
// a label it carries beside Drafts. One in Trash or Spam is mail that was deleted, not a message
// being written.
export const rowIsDraft = m => {
  const types = rowTypes(m);
  return types.includes("DRAFT") && !types.includes("TRASH") && !types.includes("BULK");
};
// Archive, Move and Spam are for mail that was sent or received: a draft is edited or deleted.
// Why what is not done to the messages ids, when a draft is among them, else "". The menu of such
// messages leaves the three out, the toolbar greys them out, and a key or a drop says why.
const NOT_DRAFTS = { archive: "archived", move: "moved", spam: "marked as spam" };
// drafts: how many of them are drafts, when the caller has counted them already.
export function draftWhy(ids, what, drafts = null) {
  const done = NOT_DRAFTS[what]; if (!done) return "";
  const n = ids.length, k = drafts ?? byIds(ids).filter(rowIsDraft).length;
  return !k ? "" : n === 1 ? `a draft is not ${done}` : k === n ? `drafts are not ${done}` : `drafts are not ${done}; ${k} of the ${n} selected ${k === 1 ? "is a draft" : "are drafts"}`;
}
// u marks the messages read while one of them is unread, and unread once all are read; s stars and
// unstars the same way. The toolbar's buttons name what the key would do.
export const readWay = rows => !rows.length || rows.some(m => !m.flags?.read);
export const starWay = rows => !rows.length || rows.some(m => !m.flags?.flagged);
// The messages of rows a switch changes: those whose flag (read, flagged) is not on yet, or not off.
export const toSwitch = (rows, flag, on) => rows.filter(m => !!m.flags?.[flag] !== on).map(m => m.id);
export const doUndelete = (id, send) => doMove([id], inboxId(), "undelete", send);

// Delete moves to Trash. It deletes for good, after a question, only while Trash itself is on
// screen: its folder, or a search in it whose messages asked for are all in Trash. Deleting for
// good cannot be undone; its rows go at once, as a move's do, and those the mail service did not
// delete come back.
export function deletesForGood(ids) {
  const trash = folderByType("TRASH", homeOf(ids)), v = state.view;
  return !!trash && (v.kind === "folder" ? v.folderId === trash.id : !!v.scope?.ids?.includes(trash.id) && byIds(ids).every(m => m.folder?.id === trash.id));
}
export async function doDelete(ids, send = work => work()) {
  if (!ids.length) return;
  const trash = folderByType("TRASH", homeOf(ids)); if (!trash) { status("no Trash folder", { blink: true }); return; }
  if (!deletesForGood(ids)) { await doMove(ids, trash.id, "delete", send); return; }
  ids = byIds(ids).filter(m => m.folder?.id === trash.id).map(m => m.id);
  if (!ids.length) { status("nothing in Trash selected", { blink: true }); return; }
  if (!confirm(`Permanently delete ${plural(ids.length, "message")} from Trash? This cannot be undone.`)) return;
  const rows = byIds(ids);
  const count = (list, d) => { for (const m of list) bumpFolder(trash.id, d, m.flags?.read ? 0 : d); updateFolderCounts(); };
  count(rows, -1);
  const putRows = takeOut(ids);
  forgetKept(ids);
  try {
    const r = await request(send, () => api.deleteForever(ids)), ok = new Set(r.ok), back = rows.filter(m => !ok.has(m.id));
    if (back.length) { count(back, 1); putRows(back.map(m => m.id)); }
    status(`permanently deleted ${plural(r.ok.length, "message")}`, { ms: r.ms }); partial(r, "delete");
  } catch (e) { count(rows, 1); putRows(ids); handleError(e, "delete"); }
}

export function runAction(what) {
  const ids = targetIds(), rows = byIds(ids), why = draftWhy(ids, what);
  if (why) { status(why, { blink: true }); return; }
  switch (what) {
    case "archive": return act(send => doArchive(ids, send));
    case "delete": return act(send => doDelete(ids, send));
    case "move": return openMovePicker(ids);
    case "read": { const on = readWay(rows); return act(send => doSetRead(rows.length ? toSwitch(rows, "read", on) : ids, on, send)); }
    case "star": { const on = starWay(rows); return act(send => doSetStarred(rows.length ? toSwitch(rows, "flagged", on) : ids, on, send)); }
    case "spam": return act(send => doSpam(ids, send));
    case "undo": if (pendingSends.length) return cancelSend(); return run(entriesDue ? undoTheirs() : undo);
    case "redo": return run(redo);
  }
}
