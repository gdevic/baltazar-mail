// The mail tab's entry: it loads each part of the tab, hands the other modules what they need of
// it (viewer, files, people, rulerun, ruleview, compose), wires the page and starts.
import * as api from "./api.js";
import * as compose from "./compose.js";
import * as viewer from "./viewer.js";
import * as files from "./files.js";
import * as people from "./people.js";
import * as rules from "./rules.js";
import * as rulerun from "./rulerun.js";
import * as ruleview from "./ruleview.js";
import { drawHelp } from "./guide.js";
import { $, APP, acctOf, fmtDate, folderByType, folderName, folderType, linkedRow, ofPrimary, placeName,
  plainSubject, saveSettings, settings, state } from "./state.js";
import { clearNotice, copyReport, handleError, notify, status, statusQuietly } from "./notices.js";
import { drawSignIn, fillSignIn, pressSignIn, signInHere, signInView, start,
  startReport } from "./signin.js";
import { renderFolders, updateFolderCounts } from "./folders.js";
import { TRASH_ICON, loadList } from "./list.js";
import { filesScope, filesWhere, findFrom, forgetKept, goToMessage, openBack, openContacts,
  openRules, outgoingRow, searchPerson, updateScopeChip, writeTo } from "./views.js";
import { cleanHtml, inlineImages } from "./clean.js";
import { attachedHtml, autoImages, folderKeys, keyedAt, loadImages, messageScale, openMessage,
  printMessages, toggleReaderColours, wheelZoom, wireContactCards, zoomContact,
  zoomMessage } from "./reader.js";
import { hideReaderForCompose, scheduleSend, startCompose } from "./writing.js";
import { act, bumpFolder, doDelete, doUndelete, inTurn, labelRows, moveRows, removeLocal,
  rowInTrash, rowsOrOpen, runAction, setFlagRows, touchedSince } from "./actions.js";
import { aboutMessages, pushUndo } from "./undo.js";
import { openMenu, pickFolder, wireMovePicker } from "./menus.js";
import { answerOpen, macLabels, onKey } from "./keys.js";
import { wireSettings, wireSplitters } from "./settingsbox.js";
import { contactsNote, ownAddresses } from "./checks.js";
import { exportRules } from "./transfer.js";
import { langHelp } from "./searchbox.js";

const filesHooks = {
  page: api.LIMITS.filesPage, search: (include, count, offset) => api.searchScoped(api.queries.files(), { include }, count, offset, { whole: true }),
  scope: filesScope, listed: api.isListed,
  who: m => (outgoingRow(m) ? m.headers?.to?.[0] : m.headers?.from?.[0]) || {},
  where: filesWhere,
  date: fmtDate,
  openRow: (m, how) => openMessage(m, how),
  // shown, or on its way: not while the composer has the reader's place
  isOpen: id => state.openId === id && !$("reader").classList.contains("hidden"),
  menu: openMenu,
  goTo: m => goToMessage(m, m.headers?.from?.[0]?.email || ""),
  status,
  fail: e => handleError(e, "files"),
};
const peopleHooks = {
  write: list => writeTo(list),
  mailWith: (email, openId) => searchPerson(email, openId),
  find: (emails, field) => findFrom(emails, field),
  recent: (email, count) => api.search(api.queries.person(email), count),
  draft: m => folderType(state.byId.get(String(m.folder?.id))) === "DRAFT",
  where: placeName,
  trash: TRASH_ICON,
  subject: m => plainSubject(m.headers?.subject),
  date: fmtDate,
  menu: openMenu,
  status,
  leave: () => openBack(state.view.back),
  undoable: pushUndo,
  note: contactsNote,
  rule: people => openRules({ make: rules.fromPeople(people) }),
  // a person's page shown in the reader's place puts the message being written away, as opening a message does
  uncover: () => compose.close(true),
};

document.addEventListener("keydown", onKey);
macLabels();
document.title = APP;
$("brand").textContent = APP;
$("app-trademark").textContent = api.PROVIDER.trademark;
fillSignIn();
$("retry").onclick = () => api.setup ? pressSignIn() : signInHere();
$("signin-trouble").onclick = () => {
  const help = $("signin-help"), show = help.classList.contains("hidden");
  if (show && signInView) drawHelp(help, signInView.help);
  help.classList.toggle("hidden", !show);
};
$("signin-reset").onclick = async () => {
  await api.setup.reset();
  await drawSignIn({ force: true });
  $("g-paste-in")?.focus();
};
$("fail-retry").onclick = () => start();
$("fail-copy").onclick = () => copyReport(startReport, $("fail-copy"));
$("folder-filter").oninput = () => { state.kbFolder = -1; renderFolders(); };
// The folder list is a Tab stop. When a key brings the keyboard to it (Tab, or ← from the list), it is boxed (the class kb) and
// the keys are the folders': ↑ ↓ Home End move a highlight, from the open folder; Enter opens or
// closes the subfolders of the highlighted one, or shows its messages when it has none (Shift+Enter
// shows them for any folder); and Esc gives the keyboard back to the messages. The focus a click leaves on it
// is not the keyboard's, and changes nothing. It keeps the keys while another window has the screen.
$("folder-list").addEventListener("focus", () => {
  const list = $("folder-list");
  if (folderKeys() || (Date.now() - keyedAt >= 500)) return;
  list.classList.add("kb");
  const items = [...list.querySelectorAll(".folder")];
  state.kbFolder = items.findIndex(el => el.classList.contains("active"));
  items[state.kbFolder]?.classList.add("kb");
  items[state.kbFolder]?.scrollIntoView({ block: "nearest" });
});
$("folder-list").addEventListener("blur", () => {
  if (!folderKeys() || document.activeElement === $("folder-list")) return;
  $("folder-list").classList.remove("kb");
  state.kbFolder = -1;
  $("folder-list").querySelector(".folder.kb")?.classList.remove("kb");
});
wireSettings();
wireSplitters();
wireMovePicker();
wireContactCards();
viewer.init({ thumb: api.thumbnail, bytes: api.partBytes, docPages: api.docPages, extractText: api.extractText, originalUrl: api.originalUrl, listed: api.isListed, attachedHtml, status,
  notify: text => notify(text), menu: openMenu, limits: api.LIMITS, providerName: api.PROVIDER.name });
files.init(filesHooks);
people.init(peopleHooks);
$("contacts-link").onclick = () => openContacts();
// The folders the rules are given: the primary account's. The linked accounts' folders are named
// beside them by id (linked), so that a rule's reference to one names no folder, and is not taken
// for the primary account's folder of the same kind.
const ruleFolders = () => Object.assign(state.folders.filter(ofPrimary), { linked: new Set(state.folders.filter(f => !ofPrimary(f)).map(f => f.id)) });
rulerun.init({
  // the rules see the primary account's folders only: a linked account's mail is left to the user
  account: () => $("account").textContent, signedIn: () => state.signedIn, folders: ruleFolders, linked: linkedRow, me: () => ownAddresses,
  setFlagRows, moveRows, labelRows, inTurn, undoable: pushUndo, status, statusQuietly, notify,
  about: m => aboutMessages([m], 1, "").trim(), touchedSince,
  quotable: body => inlineImages(cleanHtml(body.html, body), body), images: (m, body) => autoImages({ message: m, html: body.html }), scheduleSend, failed: (e, what) => handleError(e, what, { quiet: true }),
});
ruleview.init({
  menu: openMenu, pickFolder, status, leave: () => openBack(state.view.back), goTo: m => goToMessage(m, m.headers?.from?.[0]?.email || null),
  date: fmtDate, trash: TRASH_ICON, folderName, undoable: pushUndo, confirm: text => confirm(text),
  grammar: (anchor, pick) => langHelp("rules", anchor, pick),
  mine: ref => rules.resolve(ref, ruleFolders()), labels: !!api.label,
  exportRules, uncover: () => compose.close(true),
});
$("rules-link").onclick = () => openRules();
// The links to the provider's own pages (their addresses are set at sign-in, for the account): its
// filters act on the server as mail arrives, whether Baltazar Mail is open or not, so they can
// file mail before a rule here sees it; its settings keep what this app does not offer.
$("ru-server").title = `${api.PROVIDER.name}'s own filters, which run even when Baltazar Mail is closed`;
$("app-provider").textContent = `${api.PROVIDER.name} settings`;
$("app-provider").title = `${api.PROVIDER.name}'s own settings, open at ${api.PROVIDER.settingsTab}`;
// The product's name heads Settings and opens its home page: the manifest's homepage_url, which the
// browser's menu on the toolbar button and its extensions page open too. It reads as the heading
// it is, and shows that it is a link only under the pointer.
const homePage = chrome.runtime.getManifest().homepage_url;
$("app-home").textContent = APP;
if (homePage) Object.assign($("app-home"), { href: homePage, title: `Home page: ${homePage.replace(/^https:\/\/|\/$/g, "")}` });
// Ctrl+wheel over a contact's recent messages zooms them, not the tab.
$("person").addEventListener("wheel", e => { if (e.ctrlKey && e.target.closest?.(".p-recent")) wheelZoom(e, zoomContact); }, { passive: false });
// The second click of a double click does nothing: it would act on the row the first one moved to.
$("toolbar").onclick = e => { const b = e.target.closest("button[data-act]"); if (b && !b.disabled && e.detail < 2) runAction(b.dataset.act); };
$("r-images").onclick = loadImages;
$("r-print").onclick = () => printMessages();
// the second click of a double click would delete the message the reader has moved on to
$("r-delete").onclick = e => { const id = state.openId; if (id && e.detail < 2) act(send => rowInTrash(rowsOrOpen([id])[0]) ? doUndelete(id, send) : doDelete([id], send)); };
$("r-dark").onclick = toggleReaderColours;
// These two only change how the open message is shown: a click leaves the keyboard where it was,
// in the message to scroll it, or on the list.
for (const id of ["r-images", "r-dark"]) $(id).onmousedown = e => e.preventDefault();
$("compose-btn").onclick = () => startCompose("new");
for (const b of document.querySelectorAll("[data-reply]")) b.onclick = () => answerOpen(b.dataset.reply);
compose.init({
  status, notify, clearNotice, folderByType, settings: () => settings, zoom: messageScale, zoomMessage, wheelZoom,
  // the account a message is in, when it is a linked one (a reply to its mail goes from its
  // address), and a linked account's folder of a type, where its messages are saved and sent
  linkedAcct: m => { const row = rowsOrOpen([m.id])[0] || m; return linkedRow(row) ? acctOf(state.byId.get(row.folder.id)) : null; },
  acctFolder: (type, acct) => state.folders.find(f => f.types.includes(type) && !ofPrimary(f) && acctOf(f) === acct),
  saveSetting: (k, v) => { settings[k] = v; saveSettings(); },
  onClose: () => { hideReaderForCompose(false); $("list").focus(); if (folderType(state.byId.get(state.view.folderId)) === "DRAFT") loadList("refresh"); },
  // a discarded draft's rows go at once; the refresh on close ran before the delete
  onDiscarded: ids => { removeLocal(ids); forgetKept(ids); if (folderType(state.byId.get(state.view.folderId)) === "DRAFT") loadList("refresh"); },
  // Drafts' count follows a draft saved or discarded at once, as a move's counts do; the next poll confirms it
  draftsChanged: (n, id = folderByType("DRAFT")?.id) => { bumpFolder(id, n, 0); updateFolderCounts(); },
  scheduleSend,
});
$("more-btn").onclick = () => loadList("more");
$("search-scope").onclick = () => { state.scopeOff = !state.scopeOff; updateScopeChip(); $("search").focus(); };
$("help").onclick = e => { if (e.target.id === "help") $("help").classList.add("hidden"); };
start();
