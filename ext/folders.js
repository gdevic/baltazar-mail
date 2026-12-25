// The folder pane: the tree and its menu, making, renaming, moving, deleting and emptying folders,
// the counts and the tab's title, new mail and its dot, the Starred count, and Notify me.
import * as api from "./api.js";
import * as files from "./files.js";
import * as rulerun from "./rulerun.js";
import { esc, noBidi, plural } from "./text.js";
import { $, APP, DRAG_TYPE, STARRED, STARRED_MAX, STARRED_Q, SYSTEM_ORDER, acctOf, fmtDate,
  folderByType, folderName, folderType, inboxId, isHidden, leafName, managed, ofPrimary, parentPath,
  saveSettings, sectionName, settings, state, subfolders, takesMove } from "./state.js";
import { handleError, notify, status } from "./notices.js";
import { draftsHidden, loadList, renderList, showListCount } from "./list.js";
import { forgetRows, goToMessage, openFiles, openFolder, openRules, openStarred, refOf,
  runRules } from "./views.js";
import { clearReader } from "./reader.js";
import { act, acted, actsUnderWay, byIds, doMove, doSetStarred, draftWhy, outOfMail, run,
  sending } from "./actions.js";
import { TOP_LEVEL, greyIdleRules, openMenu, openMovePicker } from "./menus.js";
import { keeper } from "./transfer.js";

// ---------- folders ----------
export function renderFolders() {
  const list = $("folder-list");
  const filter = $("folder-filter").value.toLowerCase();
  const listed = state.folders.filter(f => !isHidden(f));
  const frag = document.createDocumentFragment();
  const add = (f, depth, twisty, label = folderName(f).split("/").pop()) => {
    const el = document.createElement("div");
    el.className = "folder" + (folderType(f) ? " sys" : "") +
      ((state.view.kind === "folder" ? state.view.folderId : state.view.kind === "files" ? state.view.of : null) === f.id ? " active" : "");
    el.dataset.id = f.id;
    el.style.paddingLeft = `${8 + depth * 12}px`;
    el.innerHTML = `${twistyHtml(twisty)}<span class="nm" title="${esc(folderName(f))}">${esc(label)}</span><span class="nd"></span><span class="ct"></span>`;
    el.onclick = e => {
      if (e.target.closest(".tw") && twisty) { toggleExpand(f.name); return; }
      openFolder(f.id);
    };
    el.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); showFolderMenu(f, e.clientX, e.clientY); };
    // a double click opens or closes a folder's subfolders (the first click has opened the folder)
    el.ondblclick = e => { if (twisty && !e.target.closest(".tw")) toggleExpand(f.name); };
    const droppable = takesMove(f);
    el.ondragover = e => { if (droppable && e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); el.classList.add("drop"); } };
    el.ondragleave = () => el.classList.remove("drop");
    el.ondrop = e => {
      el.classList.remove("drop");
      if (!droppable || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      const ids = byIds(e.dataTransfer.getData(DRAG_TYPE).split(",")).map(m => m.id);
      // a draft goes to Trash, which deletes it, and to no other folder
      const why = folderType(f) === "TRASH" ? "" : draftWhy(ids, "move");
      if (why) status(why, { blink: true });
      else if (ids.length) act(send => doMove(ids, f.id, "move", send));
    };
    frag.appendChild(el);
  };
  // Starred is a saved search across folders; dropping messages on it stars them.
  const addStarred = () => {
    if (filter && !"starred".includes(filter)) return;
    const el = document.createElement("div");
    el.className = "folder sys view" + (state.view.starred || (state.view.kind === "files" && state.view.of === STARRED) ? " active" : "");
    el.dataset.id = STARRED;
    el.style.paddingLeft = "8px";
    el.innerHTML = `<span class="tw"></span><span class="nm" title="Starred messages in all folders (g *)">Starred</span><span class="ct"></span>`;
    el.onclick = () => openStarred();
    el.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); showFolderMenu(null, e.clientX, e.clientY); };
    el.ondragover = e => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); el.classList.add("drop"); } };
    el.ondragleave = () => el.classList.remove("drop");
    el.ondrop = e => {
      el.classList.remove("drop");
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      const ids = byIds(e.dataTransfer.getData(DRAG_TYPE).split(",")).map(m => m.id);
      if (ids.length) act(send => doSetStarred(ids, true, send));
    };
    frag.appendChild(el);
  };
  // The folders of one account: its system folders are drawn at once, and what it answers draws its
  // own folders, for the caller to place. Starred and the Folders heading are the primary account's;
  // a linked account's own folders follow its system folders with no heading between them.
  const account = (visible, linked) => {
    // System folders in their usual order.
    const sys = visible.filter(folderType).sort((a, b) => SYSTEM_ORDER.indexOf(folderType(a)) - SYSTEM_ORDER.indexOf(folderType(b)));
    // User folders sorted by path segment, so "Work/Sub" follows "Work" rather than "Work.x".
    const byPath = (a, b) => {
      const x = a.name.split("/"), y = b.name.split("/");
      for (let i = 0; i < Math.min(x.length, y.length); i++) { const c = x[i].localeCompare(y[i], undefined, { sensitivity: "base" }); if (c) return c; }
      return x.length - y.length;
    };
    const user = visible.filter(f => !folderType(f)).sort(byPath);
    // A user folder whose path starts with a system folder's name ("Inbox/Receipts") nests under it.
    const userNames = new Set([...user, ...sys].map(f => f.name));
    const hasChildren = new Set();
    for (const f of user) { const p = f.name.split("/"); for (let i = 1; i < p.length; i++) hasChildren.add(p.slice(0, i).join("/")); }
    const under = new Map(sys.map(s => [s, user.filter(u => u.name.startsWith(s.name + "/"))]));
    const nested = new Set([...under.values()].flat());
    const twisty = f => hasChildren.has(f.name) ? (state.expanded.has(f.name) ? "open" : "closed") : "";
    const addUser = f => {
      const parts = f.name.split("/");
      if (filter) { if (folderName(f).toLowerCase().includes(filter)) add(f, 0, ""); return; }
      // Only ancestors that are shown folders nest and collapse it; a missing or hidden parent
      // stays part of the name, so the folder is never out of reach.
      const shown = [];
      for (let i = 1; i < parts.length; i++) if (userNames.has(parts.slice(0, i).join("/"))) shown.push(i);
      if (shown.some(i => !state.expanded.has(parts.slice(0, i).join("/")))) return;
      add(f, shown.length, twisty(f), parts.slice(shown.at(-1) || 0).join("/"));
    };
    for (const f of sys) {
      if (filter && !folderName(f).toLowerCase().includes(filter)) { for (const u of under.get(f)) addUser(u); if (f === folderByType("INBOX")) addStarred(); continue; }
      add(f, 0, filter ? "" : twisty(f));
      for (const u of under.get(f)) addUser(u);
      if (f === folderByType("INBOX")) addStarred();
    }
    return () => {
      // "Folders" heads the user's own folders: its menu creates top-level folders, and its toggle
      // opens or closes the first level of subfolders. It holds no mail and opens nothing.
      if (!filter && !linked) {
        const tops = user.filter(f => !nested.has(f) && !userNames.has(parentPath(f)) && hasChildren.has(f.name));
        const open = tops.some(f => state.expanded.has(f.name));
        const head = document.createElement("div");
        head.className = "folders-head";
        head.innerHTML = `${twistyHtml(tops.length ? (open ? "open" : "closed") : "")}<span class="nm" title="Your folders. Right-click for New folder...">Folders</span>`;
        head.onclick = () => { if (tops.length) setFirstLevel(!open, tops); };
        head.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); showFolderMenu("head", e.clientX, e.clientY); };
        frag.appendChild(head);
      }
      for (const f of user) if (!nested.has(f)) addUser(f);
    };
  };
  // The primary account's system folders come first, as they are with one account, so that every
  // account's Inbox is near the top. A linked account (another mailbox added to this one at the mail
  // service) follows as a section under a heading, which a click closes or opens and whose menu
  // renames it; the primary account's own folders come last. A filter lists what it finds account by
  // account instead: the primary account's folders, then each section that has a match, open, under
  // its heading, which a click then leaves as it is.
  const primary = acctOf(null);
  const ownFolders = account(listed.filter(f => acctOf(f) === primary), false);
  if (filter) ownFolders();
  for (const acct of new Set(listed.map(acctOf))) {
    const mine = listed.filter(f => acctOf(f) === acct);
    if (acct === primary || (filter && !mine.some(f => folderName(f).toLowerCase().includes(filter)))) continue;
    const closed = !filter && !!settings.sections?.[acct]?.closed;
    const head = document.createElement("div");
    head.className = "folders-head section";
    head.dataset.acct = acct;
    head.innerHTML = `${twistyHtml(closed ? "closed" : "open")}<span class="nm" title="A mailbox you added to this account at ${esc(api.PROVIDER.name)}. Click to close or open it; right-click to rename it.">${esc(sectionName(acct))}</span><span class="nd"></span><span class="ct"></span>`;
    head.onclick = () => { if (!filter) setSection(acct, { closed: !closed }); };
    head.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); openMenu(e.clientX, e.clientY, [["rename", "Rename section..."]], () => renameSection(acct)); };
    frag.appendChild(head);
    if (!closed) account(mine, true)();
  }
  if (!filter) ownFolders();
  list.innerHTML = "";
  list.appendChild(frag);
  $("contacts-link").classList.toggle("active", state.view.kind === "contacts");
  $("rules-link").classList.toggle("active", state.view.kind === "rules");
  updateFolderCounts();
  const items = list.querySelectorAll(".folder");
  if (state.kbFolder >= 0 && items[state.kbFolder]) items[state.kbFolder].classList.add("kb");
}

// ---------- a linked account's section ----------
function setSection(acct, change) {
  settings.sections = { ...settings.sections, [acct]: { ...settings.sections?.[acct], ...change } };
  saveSettings(); renderFolders();
}
// An empty name brings back the one the mail service has.
async function renameSection(acct) {
  const name = await askName("Name of this mailbox's section", sectionName(acct), () => "");
  if (name != null) setSection(acct, { name });
}

// The expand toggle: a chevron that points down when open; data-tw carries the state.
const CHEVRON = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 1.8 6.8 5 3.5 8.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const twistyHtml = state => `<span class="tw"${state ? ` data-tw="${state}"` : ""}>${state ? CHEVRON : ""}</span>`;

// f: a folder, null for Starred, or "head" for the Folders heading.
function showFolderMenu(f, x, y) {
  if (f && f !== "head") f = state.byId.get(f.id) || f;
  const t = f === "head" ? "" : f ? folderType(f) : "STARRED";
  // A folder's menu opens with Show attachments, which only looks, where a hasty click lands. Mark
  // all read, which cannot be undone, follows in a group of its own. What cannot apply is greyed out,
  // with the reason as its tooltip: Run rules with no rule that would run, Mark all read with
  // nothing unread, Delete while the counts say the folder or a subfolder holds mail, Empty when
  // there is nothing in it. Delete and Empty check again when chosen, with the folder list read
  // afresh.
  const real = f && f !== "head";
  const markRead = real && !f.unread ? ["mark-read", "Mark all read", "", "Nothing in it is unread", true] : ["mark-read", "Mark all read"];
  const showFiles = ["files", "Show attachments", "", `List every attachment in ${f ? "the folder's" : "your starred"} mail in place of its messages, until you leave it`];
  // a provider whose counts take in mail in Trash (holdsMail) is asked when Delete... is chosen
  const full = real && !api.holdsMail ? [f, ...subfolders(f)].filter(x => (x.total || 0) > 0) : [];
  const held = full.reduce((s, x) => s + x.total, 0);
  const del = full.length ? ["delete", "Delete...", "", `Only an empty folder can be deleted: ${full.length > 1 || full[0] !== f ? "it and its subfolders hold" : "it holds"} ${plural(held, "message")}`, true] : ["delete", "Delete..."];
  const empty = label => real && !f.total ? ["empty", label, "", "It is already empty", true] : ["empty", label];
  const items = f === "head" ? [["new", "New folder..."], null, ["expand", "Expand all"], ["collapse", "Collapse all"]]
    : !f ? [showFiles, null, markRead]
    : managed(f) ? [showFiles, null, markRead, null, ["move", "Move..."], ["rename", "Rename..."], ["sub", "Create subfolder..."], null, del]
    : t === "TRASH" ? [showFiles, null, markRead, null, empty("Empty Trash...")]
    : t === "BULK" ? [showFiles, null, markRead, null, empty("Empty Spam...")]
    : t === "DRAFT" ? [showFiles, null, markRead]
    : t === "INBOX" && f.id === folderByType("INBOX")?.id ? [showFiles, null, markRead, null, ["sub", "Create subfolder..."]]
    : [showFiles, null, markRead];
  // the rules can be run over any folder of the primary account that holds mail they act on (a
  // linked account's mail is left to the user)
  if (real && t !== "DRAFT" && ofPrimary(f)) items.splice(1, 0, ["rules", "Run rules...", "", "Run the rules that are on over the newest mail here; they say what they would do first"]);
  const grey = openMenu(x, y, items, pick => {
    if (pick === "files") openFiles(f ? f.id : STARRED);
    else if (pick === "rules") runRules({ refs: [refOf(f)], where: `"${folderName(f)}"` });
    else if (pick === "new") createFolderIn(null);
    else if (pick === "expand") setExpandedAll(true);
    else if (pick === "collapse") setExpandedAll(false);
    else if (pick === "move") openMovePicker([], f);
    else if (pick === "rename") renameFolderAsk(f);
    else if (pick === "sub") createFolderIn(f);
    else if (pick === "delete") deleteFolderAsk(f);
    else if (pick === "empty") emptyFolderAsk(f);
    else if (pick === "mark-read") markAllRead(f);
  });
  if (items.some(it => it?.[0] === "rules")) greyIdleRules(grey);
}

// The Folders toggle: the top-level folders open to show their own subfolders and nothing deeper,
// or close; folders under Inbox keep their state.
function setFirstLevel(open, tops) {
  const userPaths = new Set(state.folders.filter(managed).map(f => f.name));
  state.expanded = new Set([...state.expanded].filter(n => !userPaths.has(n) || n.startsWith(folderByType("INBOX")?.name + "/")));
  if (open) for (const f of tops) state.expanded.add(f.name);
  saveSettings(); renderFolders();
}

function setExpandedAll(open) {
  state.expanded = new Set(open ? state.folders.filter(f => subfolders(f).length).map(f => f.name) : []);
  saveSettings(); renderFolders();
}

// A folder name is one path segment: not empty, no "/", not taken by a sibling.
export function checkFolderName(name, parent, except = null, acct = except ? acctOf(except) : acctOf(null)) {
  if (!name) return "Enter a name.";
  if (name.includes("/")) return "A folder name cannot contain /.";
  const full = parent ? `${parent}/${name}` : name;
  if (state.folders.some(f => f.id !== except?.id && acctOf(f) === acct && f.name.toLowerCase() === full.toLowerCase())) return `A folder named "${full}" already exists.`;
  return "";
}

async function createFolderIn(parent) {
  const where = parent ? parent.name : "";
  const acct = acctOf(parent);
  const name = await askName(parent ? `New folder in "${folderName(parent)}"` : "New folder", "", n => checkFolderName(n, where, null, acct));
  if (name == null) return;
  await folderOp("create", () => api.createFolder(where ? `${where}/${name}` : name, acct), `created folder "${name}"`);
  if (parent) { state.expanded.add(parent.name); saveSettings(); renderFolders(); }
}

async function renameFolderAsk(f) {
  const name = await askName(`Rename "${folderName(f)}"`, leafName(f), n => n === leafName(f) ? "" : checkFolderName(n, parentPath(f), f));
  if (name == null || name === leafName(f)) return;
  const to = parentPath(f) ? `${parentPath(f)}/${name}` : name;
  await folderOp("rename", () => api.renameFolder(f.id, to), `renamed to "${name}"`, () => renamePaths(f.name, to));
}

export async function moveFolder(f, target) {
  const to = target === TOP_LEVEL ? leafName(f) : `${target.name}/${leafName(f)}`;
  const err = checkFolderName(leafName(f), target === TOP_LEVEL ? "" : target.name, f);
  if (err) { notify(`Could not move the folder: ${err}`); return; }
  await folderOp("move folder", () => api.renameFolder(f.id, to), `moved "${leafName(f)}" to ${target === TOP_LEVEL ? "Folders" : `"${folderName(target)}"`}`, () => renamePaths(f.name, to));
  if (target !== TOP_LEVEL) { state.expanded.add(target.name); saveSettings(); renderFolders(); }
}

// Expanded subtrees follow a renamed or moved folder.
export function renamePaths(from, to) {
  state.expanded = new Set([...state.expanded].map(n => n === from ? to : n.startsWith(from + "/") ? to + n.slice(from.length) : n));
  saveSettings();
}

// A folder is deleted only when it and every folder inside it hold no messages; its subfolders
// go with it, innermost first.
async function deleteFolderAsk(f) {
  try { await loadFolders(true); } catch (e) { handleError(e, "delete folder"); return; }
  f = state.byId.get(f.id); if (!f) return;
  const tree = [f, ...subfolders(f)];
  if (api.holdsMail) {
    let holds;
    try { holds = await api.holdsMail(tree.map(x => x.id)); } catch (e) { handleError(e, "delete folder"); return; }
    if (holds) { notify(`"${folderName(f)}" is not empty: ${tree.length > 1 ? "it or its subfolders hold mail" : "it holds mail"}. Move or delete it first.`); return; }
  }
  const full = api.holdsMail ? [] : tree.filter(x => (x.total || 0) > 0);
  if (full.length) {
    const n = full.reduce((s, x) => s + x.total, 0);
    notify(`"${folderName(f)}" is not empty: ${full.length > 1 || full[0] !== f ? `it and its subfolders hold` : "it holds"} ${plural(n, "message")}. Move or delete them first.`);
    return;
  }
  const subs = tree.length - 1, using = await rulerun.using(tree.map(x => x.id)).catch(() => []);
  const ruled = using.length ? `\n\n${using.length === 1 ? `The rule "${noBidi(using[0])}" uses it, and stops` : `The rules ${using.map(n => `"${noBidi(n)}"`).join(", ")} use it, and stop`} until you choose another folder.` : "";
  if (!confirm(`Delete the folder "${folderName(f)}"${subs ? ` and its ${plural(subs, "empty subfolder")}` : ""}?${ruled}`)) return;
  const order = tree.sort((a, b) => b.name.split("/").length - a.name.split("/").length);
  await folderOp("delete folder", async () => { for (const x of order) await deleteOne(x.id); }, `deleted folder "${leafName(f)}"`, () => {
    const shown = state.view.kind === "files" ? state.view.of : state.view.kind === "folder" ? state.view.folderId : null;
    if (tree.some(x => x.id === shown)) openFolder(inboxId());
  });
}

// The folder list can lag a deletion: a refused delete counts as done when the folder is no
// longer listed, and one that still is gets a second try after a moment.
async function deleteOne(id) {
  try { await api.deleteFolder(id); return; } catch (e) {
    await new Promise(ok => setTimeout(ok, 1500));
    await loadFolders(true);
    if (!state.byId.has(id)) return;
    try { await api.deleteFolder(id); } catch (e2) { await loadFolders(true); if (state.byId.has(id)) throw e2; }
  }
}

async function emptyFolderAsk(f) {
  try { await loadFolders(true); } catch (e) { handleError(e, "empty"); return; }
  f = state.byId.get(f.id); if (!f) return;
  if (!f.total) { status(`${folderName(f)} is already empty`, { blink: true }); return; }
  if (!confirm(`Permanently delete all ${plural(f.total, "message")} in ${folderName(f)}? This cannot be undone.`)) return;
  // in its turn, so that a message on its way into the folder is emptied with it
  await run(() => folderOp("empty", () => api.emptyFolder(f.id, f.total, f.acctId || "1"), `emptied ${folderName(f)}`, () => {
    forgetRows(f.id);
    if (state.view.kind === "folder" && state.view.folderId === f.id) { clearReader(); loadList("fresh"); }
    else if (state.view.kind === "files" && files.scopeIds().includes(f.id)) { clearReader(); files.reload(); }
  }));
}

// The provider marks a folder read as one operation. When it reports that it changed nothing
// while the folder still counts unread mail, the unread messages are found and marked one by one.
// Folder counts can trail the change, so the folder shows read at once and the counts are read
// again a few seconds later.
// Marks unread messages read a page at a time until none are left; a page that comes back
// unchanged, or that the provider refuses in part, stops it with an error.
async function markEachRead(page) {
  let prev = "";
  for (let i = 0; i < 50; i++) {
    const ids = (await page()).messages.map(m => m.id).filter(api.isMessageId);
    if (!ids.length) return;
    const key = ids.join();
    if (key === prev) throw new Error(`${api.PROVIDER.name} kept ${plural(ids.length, "message")} unread`);
    prev = key;
    const r = await api.setRead(ids, true);
    if (r.failed?.length) throw new Error(`${api.PROVIDER.name} did not mark ${plural(r.failed.length, "message")} read`);
  }
}

// In its turn, so that a message marked unread just before is marked read with the rest.
const markAllRead = f => run(() => markAllReadNow(f));
async function markAllReadNow(f) {
  try {
    if (f) {
      if (!f.unread) { status(`${folderName(f)} has no unread mail`, { blink: true }); return; }
      const r = await api.markFolderRead(f.id, f.unread, f.acctId || "1");
      // A bulk operation can finish having changed nothing (seen on Yahoo's Spam); what is still
      // unread is then marked message by message.
      if (r.changed === 0) await markEachRead(() => api.query(api.queries.unreadIn(f.id), 100));
    } else {
      // Starred is a search across folders: every starred unread message, not only those loaded
      await markEachRead(() => api.search(api.queries.starred(true), 100));
    }
  } catch (e) { handleError(e, "mark all read"); return; }
  // the rows shown read are those marked: the folder's, or the starred ones (Starred is no folder)
  const here = f ? state.view.kind === "folder" && state.view.folderId === f.id : !!state.view.starred;
  for (const m of state.messages) if (here || (f ? m.folder?.id === f.id : m.flags?.flagged)) m.flags = { ...m.flags, read: true };
  forgetRows(f ? f.id : null);
  if (f) { const live = state.byId.get(f.id); if (live) live.unread = 0; }
  // with nothing unread, nothing in it is new (showNew)
  renderList(); showNew();
  status(`marked ${f ? folderName(f) : "Starred"} read`);
  setTimeout(() => loadFolders(true).catch(() => {}), 4000);
}

// Runs one folder change, then reloads the folder list; failures go to the notice bar.
async function folderOp(what, call, done, after) {
  try {
    await call();
    after?.();
    await loadFolders(true);
    status(done);
  } catch (e) { handleError(e, what); try { await loadFolders(true); } catch { /* the next poll retries */ } }
}

// A dialog closes on a click on its backdrop only when the press also began there, so a text
// selection dragged out of the input does not close it.
export function backdropCloses(el, close) {
  let down = null;
  el.onmousedown = e => { down = e.target; };
  el.onclick = e => { if (e.target === el && down === el) close(); down = null; };
}
// Tab and Shift+Tab stay among a dialog's own controls.
export function trapFocus(box) {
  box.addEventListener("keydown", e => {
    if (e.key !== "Tab") return;
    const items = [...box.querySelectorAll("input, button, [tabindex]")].filter(x => !x.disabled && x.offsetParent);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement), n = items.length;
    e.preventDefault(); e.stopPropagation();
    items[(i + (e.shiftKey ? n - 1 : 1)) % n].focus();
  });
}

// ---------- name dialog ----------
// Resolves with the trimmed name, or null when cancelled; check returns an error to show, or "".
export let promptDone = null;
function askName(title, value, check) {
  return new Promise(resolve => {
    $("prompt-title").textContent = title;
    const input = $("prompt-input"), err = $("prompt-err");
    input.value = value; err.textContent = "";
    $("promptbox").classList.remove("hidden");
    input.focus(); input.select();
    const finish = v => { $("promptbox").classList.add("hidden"); promptDone = null; $("list").focus(); resolve(v); };
    const ok = () => { const v = input.value.trim(), e = check(v); if (e) { err.textContent = e; input.focus(); return; } finish(v); };
    promptDone = () => finish(null);
    input.oninput = () => { err.textContent = ""; };
    input.onkeydown = e => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); ok(); }
      else if (e.key === "Escape") { e.preventDefault(); finish(null); }
      if (e.key !== "Tab") e.stopPropagation();          // Tab goes on to the dialog's focus trap
    };
    $("prompt-ok").onclick = ok;
    $("prompt-cancel").onclick = () => finish(null);
    backdropCloses($("promptbox"), () => finish(null));
  });
}
trapFocus($("promptbox-box"));

// Patch counts in place so the tree (and any focus in its filter) is not rebuilt for a flag change.
export function updateFolderCounts() {
  for (const el of $("folder-list").querySelectorAll(".folder")) {
    if (el.dataset.id === STARRED) { el.querySelector(".ct").textContent = state.starredCount == null ? "" : state.starredCount >= STARRED_MAX && !state.starredExact ? `${STARRED_MAX}+` : (state.starredCount || ""); continue; }
    const f = state.byId.get(el.dataset.id); if (!f) continue;
    // bold and the unread count are for mail still to be read; in Trash and Spam none is waiting,
    // so those two are never bold and always show their total
    const unread = outOfMail(f) ? 0 : f.unread;
    el.querySelector(".ct").textContent = unread || f.total || "";
    el.classList.toggle("unread", !!unread);
    // new mail: its own, or a closed parent's for the folders inside it
    const n = fresh.get(f.id) || 0, inside = !n && !!el.querySelector('.tw[data-tw="closed"]') && [...fresh.keys()].some(id => { const x = state.byId.get(id); return !!x && acctOf(x) === acctOf(f) && x.name.startsWith(f.name + "/"); });
    el.classList.toggle("fresh", !!(n || inside));
    el.querySelector(".nd")?.setAttribute("title", n ? `${plural(n, "new message")} since you last looked at it` : inside ? "New mail in a folder inside" : "");
  }
  // a closed section's heading stands for the folders out of sight under it: it counts the unread
  // mail of its Inbox and has the dot of new mail in any of them; an open one leaves both to them
  for (const el of $("folder-list").querySelectorAll(".folders-head.section")) {
    const closed = !!el.querySelector('.tw[data-tw="closed"]'), mine = f => !!f && acctOf(f) === el.dataset.acct;
    const unread = closed ? state.folders.find(f => f.types.includes("INBOX") && mine(f))?.unread || 0 : 0;
    const news = closed && [...fresh.keys()].some(id => mine(state.byId.get(id)));
    el.querySelector(".ct").textContent = unread || "";
    el.classList.toggle("unread", !!unread);
    el.classList.toggle("fresh", news);
    el.querySelector(".nd").title = news ? "New mail in a folder inside" : "";
  }
  updateTitle(); showListCount();
  // the tab's dot, and what is new kept for a reload, as the counts now are (bumpFolder's too)
  setNewMail(away && fresh.size > 0);
  keepNew();
}

export function toggleExpand(name) {
  if (state.expanded.has(name)) state.expanded.delete(name); else state.expanded.add(name);
  saveSettings();
  renderFolders();
}

// Folder changes seen by any folder refresh wait here until acted on, so none is lost to a refresh
// made for another reason (after a send or a move) or while an action was running. A provider's
// search can trail a change by a moment (Yahoo's trails a move: see checkContacts), so a refresh
// of a conversation that acted on changes is made once more at the next poll (lookAgain).
export const listDirty = new Set(), contactsDirty = new Set();
// A conversation spans folders: a change in any folder that can hold part of it counts.
export const holdsConversation = id => { const f = state.byId.get(id); return !!f && !isHidden(f) && !outOfMail(f); };

let lastFoldersShown = "", lastTree = "", lastStarredCount = 0;
function leaveOutKept(folders) {
  const all = folders.filter(f => f.types.includes("DRAFT")), d = all.find(ofPrimary) || all[0];
  const n = keeper.isKeeping() ? keeper.present() : draftsHidden;
  if (d && n) d.total = Math.max(0, (d.total || 0) - n);
}
function takeTree(folders) {
  const tree = list => JSON.stringify(list.map(f => [f.id, f.name, f.types]));
  if (tree(folders) === tree(state.folders)) return;
  state.folders = folders.map(f => { const k = state.byId.get(f.id); return k ? Object.assign(f, { total: k.total, unread: k.unread }) : f; });
  state.byId = new Map(state.folders.map(f => [f.id, f]));
  renderFolders();
}
export async function loadFolders(silent = false) {
  const asked = acted, waiting = actsUnderWay > 0 || sending > 0;
  const r = await api.folders();
  // An answer asked for before a change or its request began, or while one of the user's changes
  // or a request was still to reach the mail service, knows nothing of the counts the change made,
  // and would take them back, so that the next check took them for new mail: its counts are passed
  // over, and the next check sees all that changed. The folders it lists are taken, so that one
  // made or renamed meanwhile shows, each folder known already keeping the counts on screen.
  if ((asked !== acted || waiting) && state.folders.length) { takeTree(r.folders); return []; }
  // the counts on screen: the last answer's, or what an action has made them since (bumpFolder);
  // at the first check, those kept from the last session, for the mail that came meanwhile
  const onScreen = new Map(state.folders.map(f => [f.id, `${f.total}/${f.unread}`]));
  const before = state.folders.length ? unreadNow() : await keptCounts();
  leaveOutKept(r.folders);
  state.folders = r.folders;
  state.byId = new Map(r.folders.map(f => [f.id, f]));
  const changed = [];
  for (const f of r.folders) {
    const prev = state.modseq.get(f.id);
    if (prev !== undefined && prev !== f.highestModSeq) { changed.push(f.id); listDirty.add(f.id); contactsDirty.add(f.id); rulerun.changed(f.id); }
    state.modseq.set(f.id, f.highestModSeq);
  }
  if (changed.includes(folderByType("DRAFT")?.id)) keeper.mailboxChanged();
  // A poll sees a change in some folder nearly every time; the tree is redrawn only when what it
  // shows changed, and the Starred count (where the provider keeps none, a 500-message search)
  // is redone at most once a minute, or at once while Starred is open.
  const shown = JSON.stringify(r.folders.map(f => [f.id, f.name, f.unread, f.total, f.types]));
  if (shown !== lastFoldersShown) { lastFoldersShown = shown; renderFolders(); }
  const tree = JSON.stringify(r.folders.map(f => [f.id, f.name, f.types]));
  if (tree !== lastTree) { lastTree = tree; rulerun.foldersChanged().catch(() => {}); }
  // An action shows its counts at once, and undone before the next poll it leaves the answer the
  // same as the one last drawn: the counts are then written in place, with no new tree.
  else if (r.folders.some(f => onScreen.get(f.id) !== `${f.total}/${f.unread}`)) updateFolderCounts();
  if (state.starredCount == null || (changed.length && (state.view.starred || Date.now() - lastStarredCount > 60000))) { lastStarredCount = Date.now(); refreshStarredCount(); }
  grew(before);
  if (!silent) status(`${r.folders.length} folders`, { ms: r.ms });
  return changed;
}

// The tab's title: the messages Notify me listed that are not opened yet (🔔2), and Inbox's unread.
function updateTitle() {
  const unread = folderByType("INBOX")?.unread || 0, waiting = ruleNotes.filter(n => !n.seen).length;
  document.title = (waiting ? `🔔${waiting} ` : "") + (unread ? `(${unread}) ` : "") + APP;
}

// ---------- Notify me ----------
// The messages rules were told to notify of (rulerun's notes), in a green bar under the notice bar
// in every mail tab, newest first, each opening at a click (its rule's name opens the rule), until
// it is closed; one opened is dimmed. While some are not opened yet, the tab's title and the
// toolbar button count them.
export let ruleNotes = [];
function renderNotes(list) {
  ruleNotes = list || [];
  const left = ruleNotes.filter(n => !n.seen).length, n = ruleNotes.length;
  $("rnote").classList.toggle("hidden", !n);
  $("rn-count").textContent = n > 1 ? `${n} messages${left < n ? `, ${left} not opened` : ""}` : left ? "" : "opened";
  $("rn-list").innerHTML = ruleNotes.map((x, i) => `<a href="#" class="rn-line${x.seen ? " seen" : ""}" data-i="${i}" title="${esc(`${x.from || x.email}: ${x.subject || "(no subject)"}`)}">` +
    `<span class="rn-at">${esc(fmtDate(x.date || x.at / 1000))}</span><span class="rn-from">${esc(x.from || x.email || "someone")}</span><span class="rn-subj">${esc(x.subject || "(no subject)")}</span>` +
    `<span class="rn-rule" title="${esc(`Open the rule "${x.rule}"`)}">${esc(x.rule)}</span></a>`).join("");
  updateTitle();
  chrome.action?.setBadgeText?.({ text: left ? String(left) : "" })?.catch?.(() => {});
}
$("rn-list").onclick = e => {
  const a = e.target.closest(".rn-line"); if (!a) return;
  e.preventDefault();
  const x = ruleNotes[Number(a.dataset.i)]; if (!x) return;
  if (e.target.closest(".rn-rule")) openNoteRule(x);
  else goToMessage({ id: x.id, folder: { id: x.folder } }, x.email || null);
};
// The rule a line of the bar names, in Rules; or what became of it.
async function openNoteRule(x) {
  if (x.ruleId && await rulerun.get1(x.ruleId)) { openRules({ select: x.ruleId }); return; }
  openRules();
  status(`the rule "${x.rule}" is no longer there`, { blink: true });
}
$("rn-close").onclick = () => rulerun.closeNotes();
chrome.action?.setBadgeBackgroundColor?.({ color: "#1e8e3e" })?.catch?.(() => {});
rulerun.watchNotes(renderNotes);
rulerun.notes().then(renderNotes).catch(() => {});

// ---------- new mail ----------
// Mail that arrives where the user is not looking is new until they look. Looking at a folder is
// having it open in the tab while the tab has the focus; away is the tab without it (another app,
// even with the window on screen, another tab or window, the address bar). New mail puts a dot on
// its folder's row (on a closed parent's row for a folder inside it) until that folder is looked
// at, and, when it came while the user was away, a red dot on the tab's icon (all a pinned tab
// shows) and on the toolbar button until they are back. It is told by a folder's unread mail
// growing from one check to the next, whatever filed it there: new mail in Inbox, the mail
// service's own filters, which file it before the app sees it, or the app's rules, whose filing of
// new mail (inTurn's arrival) takes what is new along with it. What the user does changes the
// counts at once (bumpFolder), so it is never taken for new mail; a read, or a move out of a
// folder, takes from that folder's new mail, wherever it is made. Spam, Trash, Sent, Drafts and
// Archive (in Gmail, all mail) have no new mail, and a folder's new mail is at most its unread
// mail. What is new, the unread counts it is told by, and whether the user is away are kept for
// the account (newMail), so that a reload, or a tab that opens after the browser was closed, finds
// what came meanwhile, and a tab that opens in the background keeps its dot.
export const fresh = new Map();         // folder id -> how many of its messages are new
let away = false, awayTimer = 0, newMail = false;
const NO_NEW = ["BULK", "TRASH", "SENT", "DRAFT", "ARCHIVE"];
const takesNew = f => !!f && !isHidden(f) && !NO_NEW.includes(folderType(f));
// The folder the user is looking at: open, in the tab, which has the focus.
const lookedAt = id => document.hasFocus() && state.view.kind === "folder" && state.view.folderId === id;
export const unreadNow = () => new Map(state.folders.map(f => [f.id, f.unread || 0]));
// Unread mail grown or shrunk since before (folder id -> unread then): grown is new where its
// folder is not looked at; shrunk (read, or filed elsewhere) takes from what is new. own: the
// counts were changed by the app's own action (a rule's filing of new mail), whose shrinking
// bumpFolder has taken from what is new already.
export function grew(before, own = false) {
  let added = false;
  for (const f of state.folders) {
    if (!before.has(f.id)) continue;
    const d = (f.unread || 0) - before.get(f.id);
    if (d > 0 && takesNew(f) && !lookedAt(f.id)) { fresh.set(f.id, (fresh.get(f.id) || 0) + d); added = true; }
    else if (d < 0 && !own && fresh.has(f.id)) fresh.set(f.id, fresh.get(f.id) + d);
  }
  if (added && !document.hasFocus()) goneAway();
  showNew();
}
// What is new: none in the folder looked at, at most each folder's unread; updateFolderCounts
// draws and keeps it.
export function showNew() {
  for (const [id, n] of fresh) {
    const f = state.byId.get(id), most = Math.min(n, f?.unread || 0);
    if (!takesNew(f) || lookedAt(id) || most <= 0) fresh.delete(id); else fresh.set(id, most);
  }
  updateFolderCounts();
}
let keptNew = "";
function keepNew() {
  const account = $("account").textContent;
  if (!account || !state.folders.length) return;
  const kept = JSON.stringify({ account, unread: Object.fromEntries(unreadNow()), fresh: Object.fromEntries(fresh), away });
  if (kept !== keptNew) { keptNew = kept; chrome.storage.local.set({ newMail: JSON.parse(kept) }).catch(() => {}); }
}
// The unread counts last kept for this account, what was new then taken up again, and the user
// still away if they were and the tab does not have the focus now.
async function keptCounts() {
  const k = (await chrome.storage.local.get("newMail").catch(() => ({}))).newMail;
  if (!k || k.account !== $("account").textContent) return new Map();
  for (const [id, n] of Object.entries(k.fresh || {})) fresh.set(id, n);
  if (k.away && !document.hasFocus()) goneAway();
  return new Map(Object.entries(k.unread || {}));
}
// Back in the tab: the folder open in it is looked at, and the tab's dot goes. The focus can come
// back into a frame of the page (the message), which tells the page nothing, so while the user is
// away the page also asks every second.
function goneAway() { away = true; if (!awayTimer) awayTimer = setInterval(cameBack, 1000); }
function cameBack() {
  if (!document.hasFocus()) return;
  away = false; clearInterval(awayTimer); awayTimer = 0;
  showNew();
}
window.addEventListener("focus", cameBack);

export const PLAIN_ICONS = { 16: "icons/16.png", 32: "icons/32.png" };
async function dottedIcon(size) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = PLAIN_ICONS[size]; });
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d"), k = size / 32;
  g.drawImage(img, 0, 0, size, size);
  g.fillStyle = "#e5322d"; g.strokeStyle = "#ffffff"; g.lineWidth = Math.max(1, 1.75 * k);
  g.beginPath(); g.arc(24.5 * k, 24.5 * k, 7 * k, 0, 2 * Math.PI); g.fill(); g.stroke();
  return { url: c.toDataURL("image/png"), data: g.getImageData(0, 0, size, size) };
}
async function setNewMail(on) {
  if (on === newMail) return;
  newMail = on;
  const link = document.querySelector('link[rel="icon"]');
  try {
    if (!on) { link.href = PLAIN_ICONS[32]; await chrome.action.setIcon({ path: PLAIN_ICONS }); return; }
    const [i16, i32] = await Promise.all([dottedIcon(16), dottedIcon(32)]);
    if (!newMail) return;
    link.href = i32.url;
    await chrome.action.setIcon({ imageData: { 16: i16.data, 32: i32.data } });
  } catch { /* the icon is a convenience; mail works without it */ }
}

// A search reports no total, so the count is the length of the starred list itself.
let starredCounting = null;
export function refreshStarredCount() {
  if (starredCounting) { starredCounting.again = true; return; }
  starredCounting = { again: false };
  // a provider that keeps the count itself (Gmail) answers it exactly; otherwise it is a search, capped
  const counted = api.starredCount ? api.starredCount().then(n => ({ n, exact: true })) : api.search(STARRED_Q, STARRED_MAX).then(r => ({ n: r.messages.length, exact: false }));
  counted
    .then(r => { state.starredCount = r.n; state.starredExact = r.exact; updateFolderCounts(); })
    .catch(() => {})
    .finally(() => { const again = starredCounting.again; starredCounting = null; if (again) refreshStarredCount(); });
}
