// The message list: loading it (loadList), drawing it (renderList), the cursor and the selection,
// and the toolbar.
import * as api from "./api.js";
import * as files from "./files.js";
import * as people from "./people.js";
import * as rules from "./rules.js";
import * as ruleview from "./ruleview.js";
import { parse, nativeQuery, evaluate, describe, CAP } from "./query.js";
import { attr, esc, noBidi, plural } from "./text.js";
import { $, DRAG_TYPE, PAGE, dayLabel, fmtDate, folderName, folderType, isHidden, ofPrimary, placeName,
  plainSubject, state, subfolders, subjectHtml, toDate } from "./state.js";
import { handleError, status } from "./notices.js";
import { holdsConversation, listDirty, renderFolders } from "./folders.js";
import { ELSEWHERE_MAX, conversationName, conversationRows, doSearch, elseCount, openRules, refOf,
  showFilesPane, showPeoplePane, showRulesPane } from "./views.js";
import { clearReader, openOrEdit } from "./reader.js";
import { act, busy, byIds, doDelete, doSetStarred, draftWhy, followCursor, inSpamView, later,
  readWay, rowIsDraft, runAction, starWay } from "./actions.js";
import { paintUndo } from "./undo.js";
import { showContextMenu } from "./menus.js";

// ---------- list ----------
// A refresh of a conversation that acted on folder changes is made once more at the next poll, as
// a provider's search can trail a change by a moment (listDirty in folders.js).
export let lookAgain = false;
// The draft Keep in mailbox keeps is in no list, so it is in no count either: the total of a folder
// list's Drafts leaves out the kept drafts, as the last step found them where the rules are kept
// here, and otherwise as Drafts' own list last named them hidden (draftsHidden), which costs no
// request.
export let draftsHidden = 0;

// Shown on a row under the pointer and on selected rows, just before the date.
export const TRASH_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v5M9.2 6.5v5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// mode: "fresh" (new view), "refresh" (same view, keep cursor and marks by id, same depth), "more" (next page).
// focusId: after a refresh, put the cursor on this message and open it (undo of a move).
// told: the status line reports the load. A refresh the app makes by itself says nothing, so it
// cannot cover the confirmation of what the user just did; one the user asked for (R) does, unless
// it waits for changes on their way, which then say what was done.
// A load is wanted until the next one begins, or a view takes the list's place (nextList): its
// answer is then passed over, and the requests it has yet to make are not made (listAbort, which
// a provider with a request quota heeds), so clicking through folders spends nothing on the ones
// passed. A change to messages makes the load stale as well (actions.js, begin), and the changes
// over, the list is loaded again (changesOver).
let listAbort = new AbortController();
export function nextList() {
  listAbort.abort();
  listAbort = new AbortController();
  if (state.refreshing) { state.refreshing = null; settles(); }
  return ++state.listToken;
}
// What the refresh in flight (state.refreshing) was asked for: { focusId, view }. A change that
// makes it stale has it made again once the changes are over, with the message it was to open.
let refreshOf = null;
export function refreshLater() {
  if (!state.refreshing) return;
  later.refresh = true;
  if (refreshOf?.focusId && refreshOf.view === state.view) Object.assign(later, { focusId: refreshOf.focusId, view: refreshOf.view });
  state.refreshing = null; settles();
}
// What waits for the list to be up to date (listSettled): woken when the changes to messages are
// over or a refresh ends, it looks again. Never awaited from within a change, which it would wait
// for.
let waking = [];
export function settles() { for (const ok of waking.splice(0)) ok(); }
export async function listSettled() {
  while (busy || state.refreshing) await new Promise(ok => waking.push(ok));
}
export async function loadList(mode = "fresh", focusId = null, { told = mode !== "refresh" } = {}) {
  const v = state.view;
  // a folder's attachments keep a list of their own: what would refresh the message list
  // refreshes that one
  if (v.kind === "files") { if (mode === "refresh") await files.reload(told); return; }
  if (v.kind === "contacts") { if (mode === "refresh") await people.reload(); return; }
  if (v.kind === "rules") { if (mode === "refresh") await ruleview.reload(); return; }
  // While changes are on their way an answer could come from before one of them was sent: a
  // refresh waits for them to be over, and a view opened meanwhile is loaded now and again then.
  // A load already in flight is not wanted either way. A next page waits for the changes and for
  // a refresh in flight, so that it follows on from the rows the mail service lists now.
  if (busy && mode !== "more") {
    later.refresh = true;
    if (mode === "refresh") { if (focusId) Object.assign(later, { focusId, view: v }); nextList(); return; }
  }
  if (mode === "more") { await listSettled(); if (state.view !== v || !state.more) return; }
  const token = nextList(), signal = listAbort.signal;
  const prevView = state.prevView;
  const cursorId = state.messages[state.selected]?.id ?? null;
  const oldOrder = state.messages.map(m => m.id), oldCursor = state.selected;
  const offset = mode === "more" ? state.messages.length : 0;
  // A refresh asks for one more than it shows, so a full answer tells whether more exist.
  const shownN = Math.max(PAGE, state.messages.length);
  const count = mode === "refresh" ? shownN + 1 : PAGE;
  // the folder changes a load acts on, which stay to be acted on when it is discarded or fails: its
  // folder's, or for a conversation, which spans folders, every change seen
  const acting = mode === "more" ? [] : v.kind === "folder" ? [v.folderId] : v.kind === "conversation" ? [...listDirty] : [];
  for (const id of acting) listDirty.delete(id);
  const stillDirty = () => { for (const id of acting) listDirty.add(id); };
  if (mode === "refresh") { state.refreshing = token; refreshOf = { focusId, view: v }; }
  // what a fresh load replaces, put back if it fails
  const shown = mode === "fresh" ? { messages: state.messages, selected: state.selected, anchor: state.anchor, marked: new Set(state.marked), more: state.more, elseN: state.elseN } : null;
  if (mode === "fresh") { state.messages = []; state.selected = -1; state.anchor = -1; state.marked.clear(); state.more = false; state.loading = true; renderList(); }
  else if (mode === "more" && !state.messages.length) return;
  if (told) status(mode === "more" ? "loading more..." : "loading...");
  let r, elseFound;
  try { ({ r, elseFound } = await fetchRows(v, mode, count, offset, signal)); } catch (e) {
    if (token !== state.listToken) { stillDirty(); return; }
    if (state.refreshing === token) { state.refreshing = null; settles(); }
    state.loading = false;
    stillDirty();
    if (mode === "fresh" && prevView) {
      state.view = prevView; Object.assign(state, shown);
      if (prevView.kind === "files") showFilesPane(true);
      if (prevView.kind === "contacts") showPeoplePane(true);
      if (prevView.kind === "rules") showRulesPane(true);
      renderFolders(); renderList();
    }
    // with no connection, a list still the one shown is loaded once there is one
    handleError(e, v.kind === "conversation" ? "conversation" : "list", { again: () => { if (state.view === v) loadList(mode, focusId, { told }); } });
    return;
  }
  if (token !== state.listToken) { stillDirty(); return; }
  const refreshed = state.refreshing === token;
  if (refreshed) state.refreshing = null;
  state.loading = false;
  state.prevView = null;
  if (v.kind === "conversation") { r = { ...r, messages: conversationRows(r.messages, v.message, mode) }; lookAgain = mode === "refresh" && acting.some(holdsConversation); }
  if (elseFound !== null) state.elseN = elseFound;
  else if (mode !== "more") state.elseN = 0;
  if (mode === "more") {
    const have = new Set(state.messages.map(m => m.id));
    state.messages = state.messages.concat(r.messages.filter(m => !have.has(m.id)));
  } else state.messages = r.messages;
  if (mode !== "more" && v.kind === "folder" && folderType(state.byId.get(v.folderId)) === "DRAFT") draftsHidden = r.hidden?.length || 0;
  // a refresh of pages keeps the depth shown; an answer that is complete is shown whole; a page is
  // as full as the rows the provider listed, the hidden draft among them (api.listed)
  if (mode === "refresh" && !r.complete && api.listed(r) > shownN) { state.messages = state.messages.slice(0, shownN); state.more = true; }
  else state.more = !r.complete && api.listed(r) >= (mode === "refresh" ? count : PAGE);
  if (mode !== "more") {
    const ids = new Set(state.messages.map(m => m.id));
    for (const id of state.marked) if (!ids.has(id)) state.marked.delete(id);
    const at = id => state.messages.findIndex(m => m.id === id);
    state.selected = mode !== "refresh" ? -1 : focusId && ids.has(focusId) ? at(focusId) : at(cursorId);
    // The cursor row went away elsewhere (another device): take its nearest survivor, next first.
    if (mode === "refresh" && state.selected < 0 && oldCursor >= 0) {
      const next = oldOrder.slice(oldCursor + 1).find(id => ids.has(id)) ?? oldOrder.slice(0, oldCursor).reverse().find(id => ids.has(id));
      if (next) state.selected = at(next);
    }
    state.anchor = state.selected;
    if (mode === "refresh") {
      const gone = state.openId && oldOrder.includes(state.openId) && !ids.has(state.openId);
      if (gone || (focusId && state.messages[state.selected]?.id === focusId)) followCursor();
    } else if (state.openId && !ids.has(state.openId) && v.kind === "folder") clearReader();
  }
  renderList();
  const name = showListHead(v);
  if (refreshed) settles();
  const shownRows = state.messages.length, elseN = state.elseN, elseStr = elseCount(elseN);
  if (told && v.kind === "conversation") status(`${plural(shownRows, "message")} in the conversation`, { ms: r.ms });
  else if (told) status(`${name}: ${plural(shownRows, "message")}${state.more ? " loaded" : ""}${v.scope && elseN ? `, ${elseStr} more in other folders` : ""}${r.truncated ? ` (a term matched over ${CAP} messages; only the newest ${CAP} were combined)` : ""}`, { ms: r.ms });
}

// The rows of view v from the provider: { r: its answer, elseFound: how many matches a scoped
// search has in other folders, or null }. Searches the provider can answer in one query page
// normally; compound ones it cannot (AND between words, NOT of words or senders, at Yahoo) are
// evaluated whole by query.js. A scoped search also searches everything outside the scope, only to
// count what the scope leaves out. A conversation comes whole from the provider.
async function fetchRows(v, mode, count, offset, signal) {
  const nq = v.kind === "search" ? (v.raw || nativeQuery(parse(v.term), api.dialect)) : null;
  if (v.kind === "search" && !nq) {
    const t0 = performance.now(), ast = parse(v.term);
    const runQ = (s, n) => api.query(s, n, 0, { signal }).then(x => x.messages);
    const [res, oth] = await Promise.all([
      evaluate(ast, runQ, api.scopeFilter({ include: v.scope }), api.dialect),
      v.scope ? evaluate(ast, runQ, api.scopeFilter({ exclude: v.scope }), api.dialect).catch(() => null) : null,
    ]);
    return { r: { messages: res.messages, ms: Math.round(performance.now() - t0), complete: true, truncated: res.truncated || !!oth?.truncated }, elseFound: oth ? Math.min(oth.messages.length, ELSEWHERE_MAX) : null };
  }
  if (v.kind === "search" && v.scope) {
    const [r, oth] = await Promise.all([
      api.searchScoped(nq, { include: v.scope }, count, offset, { signal }),
      mode === "more" ? null : api.searchScoped(nq, { exclude: v.scope }, ELSEWHERE_MAX, 0, { signal }).catch(() => ({ messages: [] })),
    ]);
    return { r, elseFound: oth ? oth.messages.length : null };
  }
  const r = v.kind === "conversation" ? await api.conversation(v.message, { signal }) : v.kind === "search" ? await api.search(nq, count, offset, { signal }) : await api.list(v.folderId, count, offset, { signal });
  return { r, elseFound: null };
}

// The list's heading for view v: its name, the name's tooltip, the link to a scoped search's
// matches elsewhere and the link that makes a search a rule. Answers the name.
export function showListHead(v) {
  const name = v.starred ? "Starred" : v.kind === "search" ? `“${v.term}” in ${v.scope ? v.scope.name : "all mail"}` : v.kind === "conversation" ? conversationName()
    : (folderName(state.byId.get(v.folderId)) || v.folderId);
  $("list-title").textContent = noBidi(name);
  $("list-title").title = v.kind === "search" && !v.raw ? `Searched for: ${describe(parse(v.term))}`
    : v.kind === "conversation" ? "Its messages in every folder but Spam and Trash, each reply beneath the message it answers. Esc goes back." : "";
  if (v.kind === "search" && v.scope && state.elseN && state.more) {
    // The line counting matches in other folders waits below the scoped pages; offer them up front.
    const link = document.createElement("a");
    link.className = "else-link"; link.href = "#";
    link.textContent = `+${elseCount(state.elseN)} elsewhere`; link.title = "Search all mail (Shift+Enter in the search box)";
    link.onclick = e => { e.preventDefault(); doSearch(v.term, true); };
    $("list-title").append(" ", link);
  }
  // a search can become a rule, for mail like what it found; not one in a linked account's folder,
  // whose mail the rules leave alone
  const scoped = v.scope?.id ? state.byId.get(v.scope.id) : null;
  const ruleable = v.kind === "search" && !v.raw && !v.starred && !(scoped && !ofPrimary(scoped));
  $("list-rule").classList.toggle("hidden", !ruleable);
  if (ruleable) $("list-rule").onclick = e => { e.preventDefault(); const f = v.scope?.id && state.byId.get(v.scope.id); openRules({ make: rules.fromSearch(v.term, f ? refOf(f) : null) }); };
  return name;
}

// Shown in place of the list when a view has no messages.
function emptyNote() {
  const v = state.view, el = document.createElement("div");
  el.className = "list-empty";
  let main, sub = "";
  if (v.starred) main = "No starred messages.";
  else if (v.kind === "conversation") main = "No message of this conversation is left outside Spam and Trash.";
  else if (v.kind === "search") {
    main = `Nothing matches “${esc(v.term)}”${v.scope ? ` in ${esc(v.scope.name)} or any other folder` : ""}.`;
    sub = v.scope || v.raw ? "" : "Press ? in the search box for search syntax.";
  } else {
    const f = state.byId.get(v.folderId);
    main = `No messages in ${esc(folderName(f) || "this folder")}.`;
    // An empty parent folder often just groups subfolders; say where the mail is.
    const subs = f ? subfolders(f).filter(x => !isHidden(x)) : [];
    const total = subs.reduce((s, x) => s + (x.total || 0), 0);
    if (subs.length) sub = total ? `Its ${subs.length} subfolder${subs.length === 1 ? " holds" : "s hold"} ${total.toLocaleString()} message${total === 1 ? "" : "s"}.` : "Its subfolders are empty too.";
  }
  el.innerHTML = `<div>${main}</div>${sub ? `<div class="sub">${sub}</div>` : ""}`;
  return el;
}

// The list keeps the elements of the rows that did not change: a row's element is found again by
// its message's id and rewritten only where what it shows differs, and a day heading by its label.
// A redraw while the user points at, clicks or drags a row (a refresh coming in) leaves that row's
// element in place, with its hover and its tooltip.
let rowEls = new Map(), dayEls = new Map();
export function renderList() {
  const rows = $("rows");
  const scrollTop = rows.scrollTop;
  const ctx = {
    showFolder: state.view.kind === "search",
    // A conversation is in tree order, not by day, and each row is as far in as its place in the
    // tree. Its rows share their subject, so each names its folder before it.
    conversation: state.view.kind === "conversation",
    outgoing: outgoingView(),
  };
  const wanted = [], els = new Map(), days = new Map();
  let lastDay = null;
  state.messages.forEach((m, i) => {
    const day = dayLabel(m.headers?.date);
    // each row's name carries its date, so screen readers skip the day headings
    if (day !== lastDay && !ctx.conversation) {
      let d = dayEls.get(day);
      if (!d || days.has(day)) { d = document.createElement("div"); d.className = "day"; d.setAttribute("aria-hidden", "true"); d.textContent = day; }
      days.set(day, d); wanted.push(d); lastDay = day;
    }
    let el = rowEls.get(m.id);
    if (!el || els.has(m.id)) {
      el = document.createElement("div");
      el.setAttribute("role", "option");
      el.draggable = true;
    }
    paintRow(el, m, i, ctx);
    els.set(m.id, el); wanted.push(el);
  });
  // A scoped search lists only its scope; one line under the last page counts the matches in
  // other folders and offers them all.
  const v = state.view, n = state.elseN;
  if (v.kind === "search" && v.scope && n && !state.more && !state.loading) {
    const d = document.createElement("div");
    d.className = "elsewhere";
    d.setAttribute("role", "presentation");
    d.innerHTML = `<span>${state.messages.length ? "" : `Nothing in ${esc(v.scope.name || "this folder")}. `}${elseCount(n)} match${n === 1 ? "" : "es"} in other folders</span>` +
      `<a href="#" title="Search all mail, with paging (Shift+Enter in the search box)">Search all mail</a>`;
    d.querySelector("a").onclick = e => { e.preventDefault(); doSearch(v.term, true); };
    wanted.push(d);
  } else if (!state.messages.length && !state.loading) wanted.push(emptyNote());
  // What is no longer wanted goes, and each wanted element is put in only where it is not next
  // already, so an unchanged list changes nothing on the page and a row taken out removes one.
  const keep = new Set(wanted);
  for (const el of [...rows.children]) if (!keep.has(el)) el.remove();
  let at = rows.firstChild;
  for (const el of wanted) { if (el === at) at = at.nextSibling; else rows.insertBefore(el, at); }
  rowEls = els; dayEls = days;
  if (dragging && !dragging.isConnected) dragging = null;
  rows.scrollTop = scrollTop;
  $("more").classList.toggle("hidden", !state.more);
  updateToolbar();
}

// The folder a search's row names. The list's heading names the folder searched, so a match in
// that folder names none, and one in a subfolder gives the name from the searched folder on. Where
// the list holds every account's mail (a search of all mail, Starred), a linked account's folder has
// what its section is called before its name, as the primary account has folders of the same names.
function matchFolder(m) {
  const s = state.view.scope, name = m.folder?.name || "";
  if (s?.id && m.folder?.id === s.id) return "";
  if (s?.full && name.startsWith(`${s.full}/`)) return name.slice(s.full.length + 1);
  return s?.id ? name : placeName(m, name);
}
// What a row shows: its star, its paperclip, who, the subject (with the folder where the view
// spans folders) and the date. ctx: what the view shows of every row (renderList).
function rowHtml(m, { outgoing, conversation, showFolder }) {
  const h = m.headers || {}, who = outgoing ? h.to?.[0] : h.from?.[0], starred = !!m.flags?.flagged, where = showFolder ? matchFolder(m) : "";
  return `<span class="st${starred ? " on" : ""}" title="Star / unstar (s)">${starred ? "★" : "☆"}</span><span class="fl">${fileCount(m) ? CLIP : ""}</span>` +
    `<span class="fr" data-email="${attr(who?.email || "")}">${esc(who?.name || who?.email || "")}</span>` +
    `<span class="sb">${conversation ? `<em class="lead">${esc(placeName(m))}</em>` : ""}${subjectHtml(h.subject)}${where ? `<em>${esc(where)}</em>` : ""}</span>` +
    `<span class="dt"><span class="tr" title="Delete (Del)">${TRASH_ICON}</span>${fmtDate(h.date)}</span>`;
}
// The row element el made to show message m at place i, each part written only where it differs.
export function paintRow(el, m, i, ctx = { showFolder: state.view.kind === "search", conversation: state.view.kind === "conversation", outgoing: outgoingView() }) {
  const set = (name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  set("class", "row" + (m.flags?.read ? "" : " unread") + (i === state.selected ? " sel" : "") + (state.marked.has(m.id) ? " marked" : "") + (el === dragging ? " dragging" : ""));
  set("id", `row-${i}`);
  set("data-i", String(i));
  const pad = ctx.conversation && m.depth ? `calc(8px + ${m.depth * 12} * var(--fu))` : "";
  if (el.style.paddingLeft !== pad) el.style.paddingLeft = pad;
  const html = rowHtml(m, ctx);
  if (el.rowHtml !== html) { el.innerHTML = html; el.rowHtml = html; }
  set("aria-label", rowLabel(m));
}

// The rows' handlers, on the list once: each finds its row, and the row's message, by the place
// the row shows (data-i).
const rowAt = e => { const el = e.target.closest(".row"); const i = el ? Number(el.dataset.i) : -1; return el && state.messages[i] ? { el, i, m: state.messages[i] } : null; };
$("rows").addEventListener("click", e => {
  const r = rowAt(e); if (!r) return;
  const { i, m } = r;
  // The star and the trash icon take no second click of a double click, which would take the star
  // back, or delete the row that moved up under the pointer.
  if (e.target.classList.contains("st")) { e.stopPropagation(); if (e.detail < 2) act(send => doSetStarred([m.id], !m.flags?.flagged, send)); return; }
  // The trash icon deletes every selected row when it is one of them, else only its own row,
  // leaving the selection as it is.
  if (e.target.closest(".tr")) { e.stopPropagation(); if (e.detail > 1) return; if (state.marked.has(m.id)) runAction("delete"); else act(send => doDelete([m.id], send)); return; }
  if (e.shiftKey) { markRange(state.anchor < 0 ? i : state.anchor, i); select(i, false); return; }
  // Ctrl/⌘-click adds a row to the selection, which starts with the row already selected
  if (e.ctrlKey || e.metaKey) {
    if (!state.marked.size && state.selected >= 0 && state.selected !== i) toggleMark(state.selected);
    toggleMark(i); select(i, false); return;
  }
  clearMarks(); select(i); openOrEdit(i);
});
$("rows").addEventListener("contextmenu", e => {
  const r = rowAt(e); if (!r) return;
  e.preventDefault(); if (!state.marked.has(r.m.id)) clearMarks(); select(r.i, false); showContextMenu(e.clientX, e.clientY);
});
$("rows").addEventListener("dragstart", e => {
  const r = rowAt(e); if (!r) return;
  if (!state.marked.has(r.m.id)) { clearMarks(); select(r.i, false); }
  const ids = targetIds();
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData(DRAG_TYPE, ids.join(","));
  e.dataTransfer.setData("text/plain", `${ids.length} message(s)`);
  r.el.classList.add("dragging");
  dragging = r.el;
});

let dragging = null;
document.addEventListener("dragend", () => { dragging?.classList.remove("dragging"); dragging = null; });

// A row's sender or subject cut short by its column shows its whole text on hover, each folder the
// subject's cell names on a line of its own; one shown whole has no tooltip. Whether a cell is cut
// is read at the hover, since the column's width and the font size change after the list is drawn.
$("rows").addEventListener("mouseover", e => {
  const cell = e.target.closest(".row > .fr, .row > .sb");
  if (!cell) return;
  if (cell.scrollWidth <= cell.clientWidth) { cell.removeAttribute("title"); return; }
  cell.title = noBidi([...cell.childNodes].map(n => n.nodeName === "EM" ? `\n${n.textContent}\n` : n.textContent).join("")).trim().replace(/\n+/g, "\n");
});

const CLIP = `<svg viewBox="0 0 16 16" aria-label="has attachments"><path d="M10.5 4.5 5.4 9.6a1.6 1.6 0 0 0 2.3 2.3l5.4-5.4a3 3 0 0 0-4.3-4.3L3.4 7.6a4.4 4.4 0 0 0 6.2 6.2l4-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Whether the folder shown holds the user's own mail (Sent, Drafts), whose rows name the recipient.
const outgoingView = () => ["SENT", "DRAFT"].includes(folderType(state.byId.get(state.view.folderId)));
// What a screen reader says for a row: its state, then who, what and when.
function rowLabel(m) {
  const h = m.headers || {};
  const who = (outgoingView() ? h.to?.[0] : h.from?.[0]) || {};
  return [m.flags?.read ? "" : "Unread", noBidi(who.name || who.email || ""), plainSubject(h.subject) || "(no subject)", toDate(h.date)?.toLocaleString() || "",
    m.flags?.flagged ? "starred" : "", fileCount(m) ? "has attachments" : "", state.view.kind === "conversation" ? `in ${noBidi(m.folder?.name || "another folder")}` : ""].filter(Boolean).join(", ");
}
// The list is a multi-select listbox: the selection is what is selected, or the cursor row when
// nothing is; the focused list names the cursor row as its active descendant.
function syncAria() {
  const rows = $("rows");
  rows.querySelectorAll(".row").forEach(el => {
    const m = state.messages[Number(el.dataset.i)];
    el.setAttribute("aria-selected", String(state.marked.size ? state.marked.has(m?.id) : Number(el.dataset.i) === state.selected));
  });
  // in a folder's attachments the list's active descendant is the selected attachment (files.js),
  // in Contacts the person under the cursor (people.js) and in Rules the rule (ruleview.js), which
  // those panes name themselves
  const pane = state.view.kind === "files" || state.view.kind === "contacts" || state.view.kind === "rules";
  if (!pane && state.selected >= 0 && rowEl(state.selected)) $("list").setAttribute("aria-activedescendant", `row-${state.selected}`);
  else if (!pane) $("list").removeAttribute("aria-activedescendant");
  rows.setAttribute("aria-label", $("list-title").textContent || "Messages");
}
// Files a message carries, as the attachment strip counts them: images built into the body
// (disposition inline) are not files. Older list entries without the part list fall back to the count.
const fileCount = m => Array.isArray(m.attachments) ? m.attachments.filter(a => a.disposition !== "inline").length : (m.attachmentCount || 0);
export const rowEl = i => $(`row-${i}`);

export function select(i, resetAnchor = true) {
  if (i < 0 || i >= state.messages.length) return;
  state.selected = i;
  if (resetAnchor) state.anchor = i;
  $("rows").querySelectorAll(".row.sel").forEach(e => e.classList.remove("sel"));
  const el = rowEl(i);
  if (el) { el.classList.add("sel"); el.scrollIntoView({ block: "nearest" }); }
  updateToolbar();
}

export function toggleMark(i) {
  const m = state.messages[i]; if (!m) return;
  if (state.marked.has(m.id)) state.marked.delete(m.id); else state.marked.add(m.id);
  state.anchor = i;
  rowEl(i)?.classList.toggle("marked", state.marked.has(m.id));
  updateToolbar();
}

export function markRange(a, b) {
  const n = state.messages.length; if (!n) return;
  const clamp = x => Math.max(0, Math.min(n - 1, x));
  const [lo, hi] = a < b ? [clamp(a), clamp(b)] : [clamp(b), clamp(a)];
  for (let i = lo; i <= hi; i++) { state.marked.add(state.messages[i].id); rowEl(i)?.classList.add("marked"); }
  updateToolbar();
}

export function clearMarks() {
  if (!state.marked.size) return;
  state.marked.clear();
  $("rows").querySelectorAll(".row.marked").forEach(e => e.classList.remove("marked"));
  updateToolbar();
}

// Ids an action applies to: the multi-selection if any, else the highlighted row.
export function targetIds() {
  if (state.marked.size) return state.messages.filter(m => state.marked.has(m.id)).map(m => m.id);
  const m = state.messages[state.selected];
  return m ? [m.id] : [];
}

// msgs: the rows of ids, when the caller has them already.
export function spamLabel(ids, msgs = byIds(ids || targetIds())) {
  return inSpamView() || (msgs.length && msgs.every(m => folderType(state.byId.get(m.folder?.id)) === "BULK")) ? "Not spam" : "Spam";
}

// The toolbar's buttons, by their action; mail.html has them all from the start. Each keeps its
// own tooltip (tip) as it is at the first update, after the Mac's key names are put in (macLabels).
const toolButtons = [...$("toolbar").querySelectorAll("button[data-act]")];
const toolButton = Object.fromEntries(toolButtons.map(b => [b.dataset.act, b]));
export function updateToolbar() {
  const n = state.marked.size || (state.selected >= 0 ? 1 : 0);
  const ids = targetIds(), rows = byIds(ids), drafts = rows.filter(rowIsDraft).length;
  // a button that is not for a draft is greyed out with one among the messages, and says so
  for (const b of toolButtons) {
    b.dataset.tip ??= b.title;
    const why = draftWhy(ids, b.dataset.act, drafts);
    b.disabled = n === 0 || !!why;
    b.title = why ? why[0].toUpperCase() + why.slice(1) : b.dataset.tip;
  }
  paintUndo();
  toolButton.read.textContent = readWay(rows) ? "Mark read" : "Mark unread";
  toolButton.star.textContent = starWay(rows) ? "Star" : "Unstar";
  toolButton.spam.textContent = spamLabel(ids, rows);
  showListCount();
  syncAria();
}

// The count in the list's header. A folder's is the one the folder pane keeps, of all its mail and
// not only the rows loaded: "1 unread of 57", or "57 messages" with nothing unread; while more
// pages remain, how many are loaded follows: "8,135 messages · 100 loaded". A search or a
// conversation has no such total, nor has a folder not counted yet, so theirs is of the rows:
// "12 messages", or "100+ messages" while more pages remain. An empty list says so in its place.
export function showListCount() {
  const v = state.view, f = v.kind === "folder" ? state.byId.get(v.folderId) : null, n = state.messages.length;
  const count = f?.total ? (f.unread ? `${f.unread.toLocaleString()} unread of ${f.total.toLocaleString()}` : plural(f.total, "message")) + (state.more ? ` · ${n.toLocaleString()} loaded` : "")
    : state.more ? `${n.toLocaleString()}+ messages` : n ? plural(n, "message") : "";
  $("list-count").textContent = count + (state.marked.size ? ` · ${state.marked.size.toLocaleString()} selected` : "");
}
