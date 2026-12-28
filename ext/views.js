// What the message list shows: a folder, Starred, a search or a conversation, or a pane in its
// place (Files, Contacts, Rules); what each view keeps when it is left, and the way back to it;
// going to a message where it is (goToMessage), and the rules made from what is shown or run on it.
import * as api from "./api.js";
import * as compose from "./compose.js";
import * as files from "./files.js";
import * as people from "./people.js";
import * as rules from "./rules.js";
import * as rulerun from "./rulerun.js";
import * as ruleview from "./ruleview.js";
import { parse, check } from "./query.js";
import { plural } from "./text.js";
import { arrange } from "./thread.js";
import { $, STARRED, STARRED_Q, folderName, folderType, inboxId, isHidden, placeName, plainSubject,
  sameAcct, state, stillIn, subfolders } from "./state.js";
import { handleError, notify, status } from "./notices.js";
import { renderFolders, showNew } from "./folders.js";
import { clearMarks, listSettled, loadList, nextList, renderList, select, showListHead } from "./list.js";
import { clearReader, open, openOrEdit } from "./reader.js";
import { startCompose } from "./writing.js";
import { outOfMail } from "./actions.js";
import { pushUndo } from "./undo.js";

// Opens a message's folder with the message highlighted and open in the reader, loading further
// pages of the folder until it turns up; failing that, the person's search shows it. The folder's
// rows are looked through once they are up to date (listSettled), as rows kept from before, or a
// refresh that waits for changes on their way, may not hold the message yet.
const GO_TO_PAGES = 10;
export async function goToMessage(m, email) {
  const from = focusWhere();
  const fid = m.folder?.id;
  if (!fid || !state.byId.has(fid)) { if (email) searchPerson(email); else status("that message is no longer where it was", { blink: true }); return; }
  await openFolder(fid);
  const v = state.view;
  await listSettled();
  let i = state.messages.findIndex(x => x.id === m.id);
  for (let n = 0; i < 0 && state.more && n < GO_TO_PAGES && state.view === v; n++) {
    await loadList("more");
    i = state.messages.findIndex(x => x.id === m.id);
  }
  if (state.view !== v) return;            // the user went elsewhere meanwhile
  if (i < 0) { if (!email) { status(`that message is no longer in ${folderName(state.byId.get(fid))}, or is further back`, { blink: true }); return; } status(`that message is further back in ${folderName(state.byId.get(fid))}; showing the search`); searchPerson(email); return; }
  clearMarks(); select(i);
  focusListIfStill(from);
  openOrEdit(i);
}

// Only address characters reach the search box: quotes, parentheses and backslashes would end the term.
const bareAddress = email => String(email).replace(/["()\\\s]/g, "");
// All mail from (or to) an address, or any of several, in every folder.
export const findFrom = (emails, field = "from") => doSearch([].concat(emails).map(e => `${field}:${bareAddress(e)}`).join(" OR "), true);
// All mail with a person, either way. openId: a message to select and open there. A search begun
// in Contacts, or in a search that was, goes back to Contacts (Esc).
export async function searchPerson(email, openId = null) {
  const back = [state.view, state.view.back].find(v => v?.kind === "contacts");
  const still = await showView({ kind: "search", folderId: null, term: email, raw: api.queries.person(email), back }, { search: email, restore: false });
  const i = openId && still ? state.messages.findIndex(m => m.id === openId) : -1;
  if (i >= 0) { select(i); open(i); }
}
// A new message to these people ({ name, email }). When the message being written cannot be put
// away, no new one opens, and that message keeps the recipients it had.
export async function writeTo(list) {
  if (!(await startCompose("new"))) return;
  for (const a of list) compose.addRecipient(a);
}

// ---------- navigation ----------
// Each folder (and Starred) remembers, for this session, its rows, the highlighted message, the
// selection, the message open in the reader and the list's scroll position; returning to it shows
// them at once, and the list is then brought up to date (showView). A folder not visited yet opens
// with nothing selected and an empty reader. A search or a conversation keeps them on itself, for
// the way back to it (openBack); a search made again is a new one. The rows are kept in the tab's
// memory only, for the newest KEPT_VIEWS views; an older view keeps the rest and loads afresh, as
// Trash always does: Delete there deletes for good, so it acts only on rows the mail service has
// just listed.
const viewMemory = new Map();
const viewKey = v => v.kind === "folder" ? (v.folderId == null ? null : `f:${v.folderId}`) : v.starred ? "starred" : null;
const memoryOf = v => { const key = viewKey(v); return key ? viewMemory.get(key) : v.memory; };
const KEPT_VIEWS = 30;
const keptViews = new Set();       // the memories that hold rows, the oldest first
// A mailbox started again may be another account's (signin.js, start): its list and reader are
// emptied, no view keeps what it held, and the view on screen is no longer one to keep.
export function forgetViews() {
  viewMemory.clear(); keptViews.clear();
  nextList();
  Object.assign(state, { view: { kind: "folder", folderId: null, term: "" }, messages: [], selected: -1, anchor: -1, more: false, elseN: 0 });
  state.marked.clear();
  renderList(); clearReader();
}
function leaveView() {
  if (state.view.kind === "files") showFilesPane(false);   // Files remembers its own selection
  if (state.view.kind === "contacts") showPeoplePane(false);   // and so does Contacts
  if (state.view.kind === "rules") showRulesPane(false);        // and Rules
  const key = viewKey(state.view);
  if (!key && state.view.kind !== "search" && state.view.kind !== "conversation") return;
  // a view left before its first page came keeps what it held when it was last shown
  if (state.loading) return;
  const old = memoryOf(state.view), folderId = state.view.kind === "folder" ? state.view.folderId : null;
  const mem = { cursorId: state.messages[state.selected]?.id ?? null, marked: [...state.marked], openId: state.openId, scrollTop: $("rows").scrollTop };
  // every row loaded is kept, so that the list comes back as long as it was, where it was scrolled to;
  // a search of a folder and its subfolders also keeps which folders those are (scopeIds)
  const scopeIds = state.view.kind === "search" && state.view.scope?.ids?.length ? state.view.scope.ids : null;
  if (folderType(state.byId.get(folderId)) !== "TRASH") Object.assign(mem, { rows: state.messages, more: state.more, elseN: state.elseN, folderId, scopeIds });
  if (key) viewMemory.set(key, mem); else state.view.memory = mem;
  keptViews.delete(old);
  if (mem.rows) keptViews.add(mem);
  for (const m of keptViews) { if (keptViews.size <= KEPT_VIEWS) break; delete m.rows; keptViews.delete(m); }
}
// Messages that left the views they were kept in are taken out of those views' kept rows, so they
// do not show there again in the moment before the refresh: moved to dest, out of every folder but
// dest and a label the message keeps (Gmail: labelIds), and out of a search of a folder and its
// subfolders (scopeIds) once the message is in none of them, which is then one more of that
// search's matches in other folders; when dest is Trash or Spam, out of every search and
// conversation too; deleted for good (no dest), out of every view. A row that stays is shown in
// dest.
export function forgetKept(ids, dest = null) {
  const gone = new Set(ids), out = !dest || outOfMail(dest);
  const stays = (mem, m) => !out && (mem.scopeIds ? stillIn(m, dest, mem.scopeIds)
    : !mem.folderId || mem.folderId === dest.id || (m.folder?.id !== mem.folderId && !!m.labelIds?.includes(mem.folderId)));
  for (const mem of keptViews) {
    const held = mem.rows.length;
    mem.rows = mem.rows.filter(m => !gone.has(m.id) || stays(mem, m));
    if (mem.scopeIds && !out) mem.elseN += held - mem.rows.length;
    if (!out) for (const m of mem.rows) if (gone.has(m.id)) m.folder = { ...(m.folder || {}), id: dest.id, name: dest.name };
  }
}
// The rows a folder (null: Starred) keeps, dropped once it changes whole (emptied, marked read), so
// that it loads afresh; it keeps the rest.
export function forgetRows(folderId) {
  const mem = viewMemory.get(folderId == null ? "starred" : `f:${folderId}`);
  if (mem?.rows) { delete mem.rows; keptViews.delete(mem); }
}
// A change of flags made in one view, made to the rows other views keep of the same messages.
export function flagKept(set, flags) {
  for (const mem of keptViews) for (const m of mem.rows) if (set.has(m.id)) m.flags = { ...(m.flags || {}), ...flags };
}
// A search or a conversation keeps its rows only while a view leads back to it (back): one left
// otherwise is not shown again (a search made again is a new one).
function dropUnreachable(left, v) {
  if (!left || viewKey(left) || !left.memory?.rows) return;
  for (let b = v.back; b; b = b.back) if (b === left) return;
  keptViews.delete(left.memory); delete left.memory.rows;
}
function restoreView() {
  const mem = memoryOf(state.view);
  const at = id => state.messages.findIndex(m => m.id === id);
  if (!mem) { clearReader(); return; }
  const ids = new Set(state.messages.map(m => m.id));
  state.marked = new Set(mem.marked.filter(id => ids.has(id)));
  state.selected = state.anchor = mem.cursorId ? at(mem.cursorId) : -1;
  renderList();
  $("rows").scrollTop = mem.scrollTop;
  // While composing, opening would close the draft (as in followCursor)
  if (mem.openId && ids.has(mem.openId) && !compose.isOpen()) open(at(mem.openId), "auto"); else clearReader();
}

// After a view loads, the list takes the keyboard only if focus is still where it was when the
// load began; a user who moved on (search box, composer) keeps typing there.
const focusWhere = () => document.activeElement;
function focusListIfStill(from) {
  const now = document.activeElement;
  if (now === from || now === document.body || now === null) $("list").focus();
}

// A view of messages put in the list's place: a folder, Starred, a search or a conversation.
// search: the search box's text. scope: the scope chip's state (state.scopeOff), left as it is
// when not given. restore: what the view held when it was left comes back (restoreView); with its
// rows kept, they show at once and the list takes the keyboard, and the list is then refreshed,
// which keeps the cursor and the selection by id. then: done once the list is loaded, if v is still
// the view. Answers whether v is still the view.
async function showView(v, { search = "", scope, restore = true, then = null } = {}) {
  const from = focusWhere();
  leaveView();
  state.prevView = state.view;
  state.view = v;
  dropUnreachable(state.prevView, v);
  $("search").value = search;
  if (scope !== undefined) state.scopeOff = scope;
  updateScopeChip();
  if (v.kind === "folder") showNew();
  renderFolders();
  const kept = restore ? memoryOf(v) : null;
  if (kept?.rows) {
    // the rows it showed when it was left, at once, and then what the mail service says now
    Object.assign(state, { messages: kept.rows, more: kept.more, elseN: kept.elseN, loading: false, prevView: null });
    showListHead(v);
    restoreView();
    focusListIfStill(from);
    await loadList("refresh", null, { told: true });
  } else {
    await loadList("fresh");
    if (state.view === v && restore) restoreView();
  }
  const still = state.view === v;
  if (still && then) then();
  if (still && !kept?.rows) focusListIfStill(from);
  return still;
}

export function openFolder(id) {
  return showView({ kind: "folder", folderId: id, term: "" }, { scope: false });
}

// Attachments of a folder (its menu: Show attachments): their own list in the message list's
// place (files.js), with the folder highlighted in the tree, until another view is opened (Esc:
// the folder's messages). The message list is emptied, so message actions find nothing to act
// on; the reader shows a selected attachment's message.
export function showFilesPane(on) {
  $("app").classList.toggle("files-view", on);
  if (on) files.resume(); else files.hide();
}
// A pane in the message list's place (Files, Contacts, Rules): the list is emptied, so message
// actions find nothing to act on, and the reader is cleared for the pane's own use. paneClass: the
// class on #app that shows it.
function showPane(v, paneClass) {
  leaveView();
  state.prevView = state.view;
  state.view = v;
  dropUnreachable(state.prevView, v);
  nextList();               // a message list still loading is not wanted now
  Object.assign(state, { messages: [], selected: -1, anchor: -1, more: false, elseN: 0, loading: false });
  state.marked.clear();
  $("search").value = "";
  state.scopeOff = false; updateScopeChip();
  renderFolders(); renderList(); clearReader();
  $("app").classList.add(paneClass);
}
// id: a folder's, or STARRED for the starred mail of every folder.
export async function openFiles(id) {
  if (id !== STARRED && !state.byId.has(id)) return;
  const from = focusWhere(), v = { kind: "files", folderId: null, of: id, term: "" };
  showPane(v, "files-view");
  await files.show(id);
  if (state.view === v) focusListIfStill(from);
}
// The Files hooks: the provider's search in the folder (and its subfolders), and the app's reader,
// menus, dates and errors.
export function filesScope(id, withSubs) {
  if (id === STARRED) return { name: "Starred", full: "Starred", ids: [], include: { starred: true }, subs: 0 };
  const f = state.byId.get(id); if (!f) return null;
  const subs = subfolders(f).filter(x => !isHidden(x)), ids = [f.id, ...(withSubs ? subs.map(x => x.id) : [])];
  return { name: folderName(f).split("/").pop(), full: folderName(f), ids, include: { ids }, subs: subs.length };
}
// The subfolder a file's message is in, named only when the message is not in the folder itself.
// A row names the folder it is shown in (folder); where a message can be in several folders at
// once, the row names them all (labelIds), and its folder may be one outside the list, such as Inbox.
export function filesWhere(m, id) {
  // starred mail is of every folder: each file names its message's
  if (id === STARRED) { const own = state.byId.get(m.folder?.id); return own ? placeName(m, folderName(own).split("/").pop()) : ""; }
  const f = state.byId.get(id); if (!f) return "";
  const at = [m.folder?.id, ...(m.labelIds || [])].map(x => state.byId.get(x)).filter(x => x && sameAcct(x, f));
  if (at.some(x => x.id === id)) return "";
  const sub = at.find(x => x.name.startsWith(f.name + "/"));
  return sub ? folderName(sub).split("/").pop() : "";
}
export const outgoingRow = m => ["SENT", "DRAFT"].includes(folderType(state.byId.get(m.folder?.id)));

// Contacts (the sidebar's Contacts row, g c): the address book in the message list's place and the
// selected person's page in the reader's (people.js), until another view is opened. The message
// list is emptied, so message actions find nothing to act on. Esc leaves for the view it was
// opened from (back); a search begun here comes back here. However it is left, it is shown again
// as it was.
export function showPeoplePane(on) {
  if (!on) people.hide();          // while its list is still laid out, so it can note its place
  $("app").classList.toggle("contacts-view", on);
  if (on) people.resume();
}
// opts: { select: an address to show, filter: text for the filter box }
export async function openContacts(opts = {}) {
  const cur = state.view;
  if (cur.kind === "contacts") { await people.show(opts); people.focusFilter(); return; }
  let back = cur.kind === "search" && !cur.starred ? cur.back : cur;
  if (back?.kind === "contacts") back = back.back;
  const v = { kind: "contacts", folderId: null, term: "", back };
  showPane(v, "contacts-view");
  await people.show(opts);
  if (state.view === v && !compose.isOpen()) { if (opts.filter !== undefined) people.focusFilter(); else people.focus(); }
}
// Rules (the sidebar's Rules row, g r): the rules in the message list's place and the editor of
// the one selected in the reader's (ruleview.js), until another view is opened, as Contacts is.
// Esc leaves for the view it was opened from (back); however it is left, it is shown again as it was.
export function showRulesPane(on) {
  if (!on) ruleview.hide();
  $("app").classList.toggle("rules-view", on);
  if (on) ruleview.resume();
}
// opts: { select: a rule's id, make: a rule to make and show (rules.TEMPLATES, fromMessage, fromSearch), tab }
export async function openRules(opts = {}) {
  const cur = state.view;
  if (cur.kind === "rules") { await ruleview.show(opts); return; }
  let back = cur.kind === "search" && !cur.starred ? cur.back : cur;
  if (back?.kind === "rules") back = back.back;
  const v = { kind: "rules", folderId: null, term: "", back };
  showPane(v, "rules-view");
  await ruleview.show(opts);
  if (state.view === v && !compose.isOpen() && !opts.make) ruleview.focus();
}
export const refOf = f => ({ id: f.id, path: f.name, type: rules.typeOf(f) });
// Whether a message is the user's own (in Sent or Drafts), by its folder, else the one viewed.
export const ownMail = m => ["SENT", "DRAFT"].includes(folderType(state.byId.get(m.folder?.id) || state.byId.get(state.view.folderId)));
// Whether a message is in Spam, the same way: a rule made from it is for spam (see rules.fromMessage).
const spamMail = m => folderType(state.byId.get(m.folder?.id) || state.byId.get(state.view.folderId)) === "BULK";
// A rule for mail like a message (its menu's Create rule from message): its mailing list, read from
// its headers, or its sender.
export async function createRuleFrom(m) {
  if (!m) return;
  const outgoing = ownMail(m);
  let headers = m.headers?.all || null;
  if (!headers && !outgoing) { try { headers = await api.headers(m); } catch { headers = null; } }
  openRules({ make: rules.fromMessage(m, headers, { outgoing, spam: !outgoing && spamMail(m) }) });
}
// Whom a rule made from several messages (rows) names, each once: the senders of those that came
// to the user, or where all are the user's own, the people they went to (outgoing). spam: all
// that came to the user are in Spam.
export function rulePeople(rows) {
  const incoming = rows.filter(m => !ownMail(m)), outgoing = !incoming.length, seen = new Set();
  const people = (outgoing ? rows.map(m => m.headers?.to?.[0]) : incoming.map(m => m.headers?.from?.[0]))
    .filter(p => p?.email && !seen.has(p.email.toLowerCase()) && seen.add(p.email.toLowerCase()));
  return { people, outgoing, spam: !outgoing && incoming.every(spamMail) };
}
// A rule for mail from any of the senders of messages (their menu's Create rule from messages).
export function createRuleFromMany(rows) {
  const { people, outgoing, spam } = rulePeople(rows);
  openRules({ make: rules.fromPeople(people, { outgoing, spam }) });
}
// The rules that are on, run over a folder's newest mail (refs) or over messages (rows), once the
// user has seen what they would do. where: what they run over, in words.
export async function runRules({ refs = null, rows = null, where }) {
  status(`rules: looking at ${where}... (Esc stops)`);
  try {
    const r = await rulerun.runNow({ refs, rows, confirm: said => confirm(`Run the rules that are on over ${where} now?\n\nThey would ${said}.`) });
    if (r.problem) { status(r.problem.replace(/\.$/, "").toLowerCase(), { blink: true }); return; }
    if (r.stopped) { status("rules: stopped; nothing was changed"); return; }
    if (r.cancelled) { status("rules: nothing was changed"); return; }
    const left = r.skipped?.length ? `; ${plural(r.skipped.length, "message")} could not be checked (${r.skipped[0].why})` : "";
    if (!r.matched || !r.said) { status(`rules: none of them would do anything with ${where}${left}`); return; }
    if (r.entry) pushUndo(r.entry);
    status(`rules: ${r.said}${left}`);
  } catch (e) { handleError(e, "rules"); }
}

// The view a search, Contacts or a conversation was opened from, shown again. A folder's
// attachments give way to the folder's messages.
export function openBack(b) {
  if (b?.kind === "contacts") openContacts();
  else if (b?.kind === "rules") openRules();
  else if (b?.starred) openStarred();
  else if (b?.kind === "search" || b?.kind === "conversation") reopen(b);
  else if (b?.kind === "files" && b.of === STARRED) openStarred();
  else openFolder((b?.kind === "files" ? b.of : b?.folderId) || inboxId());
}
// A search or a conversation shown again as it was left: with the rows it held, at once and then
// brought up to date, where it kept them (showView), and otherwise loaded afresh; with the
// highlighted message, the selection, the open message and the place in the list it had.
function reopen(v) {
  return showView(v, { search: v.kind === "search" ? v.term : "", scope: v.kind === "search" && !v.scope });
}
export function openStarred() {
  return showView({ kind: "search", folderId: null, term: "Starred", raw: STARRED_Q, starred: true }, { scope: false });
}

// ---------- conversation ----------
// A message's conversation (its menu: Show conversation, or w) in place of the list: its messages
// in every folder but Spam and Trash, as the provider counts them (conversation()), each row with
// its folder, in tree order (thread.js) and with no days between. The message it was shown for stays
// highlighted and open. A poll that sees a change refreshes it (actOnChanges), and Esc goes back to
// the view it was shown from (openBack).
export async function showConversation(m) {
  if (!m) return;
  const cur = state.view;
  await showView({ kind: "conversation", folderId: null, term: "", message: m, back: cur.kind === "conversation" ? cur.back : cur }, { scope: false, restore: false, then: () => {
    const i = state.messages.findIndex(x => x.id === m.id);
    // the message is open in the reader already, or opens there now, unless a message is being written
    if (i >= 0) { select(i); if (state.openId !== m.id && !compose.isOpen()) open(i, "auto"); }
  } });
}
// The rows of a conversation in tree order, each with its depth. The message it was shown for is
// among them, also when the provider leaves it out (it is in Spam or Trash): on the first load,
// and then for as long as the list holds it.
export function conversationRows(rows, m, mode) {
  const all = [...rows], anchor = rows.some(x => x.id === m.id) ? null : mode === "fresh" ? m : state.messages.find(x => x.id === m.id);
  if (anchor) { const { depth, ...row } = anchor; all.push(row); }
  return arrange(all, api.refsOf).map(({ row, depth }) => ({ ...row, depth }));
}
// A conversation is named by the subject of its first message, without the Re: and Fwd: of replies.
export const conversationName = () => `Conversation: ${plainSubject((state.messages[0] || state.view.message)?.headers?.subject).replace(/^(\s*(re|fwd?|fw)\s*:\s*)+/i, "") || "(no subject)"}`;

// ---------- search scope ----------
// A search covers the folder being viewed and its subfolders (or Starred), shown as a chip in
// the search box. The chip toggles to all mail; Shift+Enter always searches all mail.
export const ELSEWHERE_MAX = 50;
export const elseCount = n => n >= ELSEWHERE_MAX ? `${ELSEWHERE_MAX}+` : String(n);

export function scopeOfView(v = state.view) {
  if (v.starred || (v.kind === "files" && v.of === STARRED)) return { starred: true, name: "Starred" };
  if (v.kind === "search") return v.scope || (v.back ? scopeOfView(v.back) : null);
  const f = state.byId.get(v.kind === "files" ? v.of : v.folderId);
  if (!f) return null;
  const subs = subfolders(f).filter(x => !isHidden(x));
  return { id: f.id, name: folderName(f).split("/").pop(), full: folderName(f), ids: [f.id, ...subs.map(x => x.id)], subs: subs.length };
}

export function updateScopeChip() {
  const chip = $("search-scope"), s = scopeOfView();
  chip.classList.toggle("hidden", !s);
  if (!s) return;
  chip.classList.toggle("off", state.scopeOff);
  chip.textContent = state.scopeOff ? "All mail" : `in ${s.name}`;
  chip.title = state.scopeOff ? `Searching all mail. Click to search only ${s.full || s.name}.`
    : `Searching ${s.full || s.name}${s.subs ? ` and ${s.subs} subfolder${s.subs === 1 ? "" : "s"}` : ""}. Click (or Backspace in an empty box) for all mail; Shift+Enter searches all mail.`;
}

export async function doSearch(term, everywhere = false) {
  term = term.trim();
  if (!term) return;
  let ast;
  try { ast = parse(term); check(ast, api.dialect); } catch (e) { notify(`Could not search: ${e.message}.`); return; }
  if (!ast) { status("nothing to search for", { blink: true }); return; }
  const scope = everywhere || state.scopeOff ? null : scopeOfView();
  // a search from a search returns where the first one came from; Starred is a place of its own
  const back = state.view.kind === "search" && !state.view.starred ? state.view.back : state.view;
  await showView({ kind: "search", folderId: null, term, scope, back }, { search: term, scope: everywhere ? true : undefined, restore: false });
}
