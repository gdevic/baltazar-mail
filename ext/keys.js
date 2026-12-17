// The keyboard: every shortcut of the mail tab (onKey), and the names a Mac gives the keys.
import * as compose from "./compose.js";
import * as viewer from "./viewer.js";
import * as files from "./files.js";
import * as people from "./people.js";
import * as rulerun from "./rulerun.js";
import * as ruleview from "./ruleview.js";
import { $, STARRED, folderByType, state } from "./state.js";
import { status } from "./notices.js";
import { promptDone, renderFolders, toggleExpand } from "./folders.js";
import { clearMarks, loadList, markRange, select, targetIds, toggleMark } from "./list.js";
import { doSearch, openBack, openContacts, openFolder, openRules, openStarred, scopeOfView,
  showConversation, updateScopeChip } from "./views.js";
import { closeCard, folderKeys, loadImages, movePane, openOrEdit, printMessages, readerRow,
  zoomContact, zoomMessage } from "./reader.js";
import { composeMany, startCompose } from "./writing.js";
import { byIds, rowIsDraft, runAction } from "./actions.js";
import { historyKey, historyShown, openHistory } from "./undo.js";
import { closeMovePicker, hideContextMenu } from "./menus.js";
import { openSettings, toggleTheme } from "./settingsbox.js";
import { hideSearchSuggest, langHelp, langHelpOpen, moveSearchSuggest, pickSearchSuggest,
  searchSuggestOpen, sgSel } from "./searchbox.js";

// ---------- keyboard ----------
// + - 0 zoom what the reader's place shows: a contact's recent messages in Contacts, else the message.
const zoomPane = dir => state.view.kind === "contacts" && !compose.isOpen() ? zoomContact(dir) : zoomMessage(dir);
let pendingG = false;
const modals = ["help", "settings", "movebox", "promptbox", "printbox"];
// On a Mac, shortcuts shown as Ctrl+X are labelled as the Command key the user presses.
const IS_MAC = /^mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
export function macLabels() {
  if (!IS_MAC) return;
  const mac = s => s.replace(/Ctrl\+/g, "⌘").replace(/Ctrl-/g, "⌘-");
  for (const el of document.querySelectorAll("[title*='Ctrl']")) el.title = mac(el.title);
  const walk = document.createTreeWalker($("help"), NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue.includes("Ctrl")) n.nodeValue = mac(n.nodeValue);
}

const SYMBOL_KEYS = new Set(["#", "!", "?", "/", "*", ","]);
const REPEATLESS = new Set(["e", "#", "Delete", "Backspace", "!", "p", "s", "u", "v", "x", "z", "Z", "c", "r", "a", "f", "R"]);
// A key that scrolls (↑ ↓ PgUp PgDn Home End Space) scrolls box, and whether it was one. What opens
// over the view (the help, Settings, a preview) leaves the keyboard where it was, so the browser
// itself would scroll nothing. A key the control under the focus uses stays its own: any in a
// choice, a number or a text (but the page keys in a one-line box), and Space on a button or a box to tick.
function scrollKey(box, e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const t = e.target, paging = e.key === "PageDown" || e.key === "PageUp";
  if (t?.matches?.("select, textarea, [contenteditable], input:not([type=checkbox])") && !(paging && t.matches("input[type=search], input[type=text], input:not([type])"))) return false;
  if (e.key === " " && t?.matches?.("input, button, a, summary, [role=button]")) return false;
  const line = 40, page = Math.max(line, box.clientHeight - line);
  const by = { ArrowDown: line, ArrowUp: -line, PageDown: page, PageUp: -page, Home: -box.scrollHeight, End: box.scrollHeight, " ": e.shiftKey ? -page : page }[e.key];
  if (by === undefined) return false;
  e.preventDefault();
  box.scrollBy(0, by);
  return true;
}
export function onKey(e) {
  if (e.target.closest && e.target.closest("#compose")) return;
  // keys typed into the sign-in page (its paste box, its buttons and links) are the page's own
  if (e.target.closest && e.target.closest("#signin")) return;
  // and from anywhere else, the keys that scroll scroll it while it is the page shown
  if (!$("signin").classList.contains("hidden") && scrollKey($("signin"), e)) return;
  // and so are those typed into the rules' editor (its boxes, lists and choices), but Esc
  if (e.target.closest?.("#rule") && e.target.matches?.("input, textarea, select")) {
    if (e.key === "Escape" && !modals.some(id => !$(id).classList.contains("hidden"))) { e.preventDefault(); if (langHelpOpen()) langHelp(); else ruleview.escape(); }
    return;
  }
  if (viewer.isOpen()) { if (!viewer.onKey(e)) scrollKey($("v-body"), e); return; }
  if (historyShown()) { historyKey(e); return; }
  const openModal = modals.find(id => !$(id).classList.contains("hidden"));
  if (openModal) {
    if (e.key === "Escape") {
      e.preventDefault();
      if (openModal === "movebox") closeMovePicker();
      else if (openModal === "promptbox") promptDone?.();
      else if (openModal !== "printbox") $(openModal).classList.add("hidden");   // the print notice goes only with the print tab
    } else if (openModal === "help" || openModal === "settings") scrollKey($(`${openModal}-box`), e);
    return;
  }
  // the search or rule language's help, open beside what is being typed
  if (langHelpOpen() && scrollKey($("lang-help"), e)) return;
  const inSearch = document.activeElement === $("search");
  const inFolderFilter = document.activeElement === $("folder-filter");
  const inPeopleFilter = document.activeElement === $("p-filter");
  const onButton = document.activeElement?.tagName === "BUTTON";
  if (e.key === "Escape" && langHelpOpen()) { e.preventDefault(); langHelp(); return; }
  if (e.key === "Escape" && searchSuggestOpen()) { e.preventDefault(); hideSearchSuggest(); return; }
  if (e.key === "Escape" && !$("card").classList.contains("hidden")) { e.preventDefault(); closeCard(); return; }
  if (e.key === "Escape") {
    if (inSearch) {
      $("search").value = ""; $("search").blur();
      // a search returns where it was begun: a folder (for its attachments, its messages), Starred or Contacts
      if (state.view.kind === "search" && !state.view.starred) openBack(state.view.back);
      return;
    }
    if (inFolderFilter || folderKeys()) { e.preventDefault(); state.kbFolder = -1; renderFolders(); $("list").focus(); return; }   // the filter's text stays
    if (!$("ctx").classList.contains("hidden")) { hideContextMenu(); return; }
    // a ZIP being made stops, and attachments selected under the message are deselected
    if (viewer.cancelZip() || viewer.unmarkStrip()) { e.preventDefault(); return; }
    if (rulerun.busyRun()) { e.preventDefault(); rulerun.stop(); status("rules: stopping..."); return; }
    if (state.view.kind === "contacts") { e.preventDefault(); people.escape(); return; }
    if (state.view.kind === "rules") { e.preventDefault(); ruleview.escape(); return; }
    if (state.marked.size) { clearMarks(); return; }
    if (state.view.kind === "files") { if (!files.clearMarks()) (state.view.of === STARRED ? openStarred() : openFolder(state.view.of)); return; }
    // a conversation gives way to the view it was shown from, as it was
    if (state.view.kind === "conversation") { e.preventDefault(); openBack(state.view.back); return; }
    // a person's mail shown from Contacts gives way to Contacts again
    if (state.view.kind === "search" && state.view.back?.kind === "contacts" && document.activeElement === $("list")) { openContacts(); return; }
  }
  if (inSearch) {
    const typing = e.isComposing || e.keyCode === 229;
    if (searchSuggestOpen() && !typing) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); moveSearchSuggest(e.key === "ArrowDown" ? 1 : -1); return; }
      // Enter takes the highlighted person; with none highlighted it searches for what was typed
      if ((e.key === "Enter" && sgSel >= 0) || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); pickSearchSuggest(Math.max(0, sgSel)); return; }
    }
    if (e.key === "Enter" && !typing) { hideSearchSuggest(); if (langHelpOpen()) langHelp(); doSearch($("search").value, e.shiftKey); }
    else if (e.key === "Backspace" && !$("search").value && scopeOfView() && !state.scopeOff) { state.scopeOff = true; updateScopeChip(); }
    return;
  }
  // the folders' own keys, from the filter box or from the folder list when Tab came to it; in the
  // list nothing is typed, so every other key there is the command it is anywhere
  const inFolderList = folderKeys() && ["ArrowDown", "ArrowUp", "Home", "End", "Enter"].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (inFolderFilter || inFolderList) {
    const items = [...$("folder-list").querySelectorAll(".folder")];
    const to = { ArrowDown: state.kbFolder + 1, ArrowUp: state.kbFolder - 1, ...(inFolderList ? { Home: 0, End: items.length - 1 } : {}) }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      state.kbFolder = Math.max(0, Math.min(items.length - 1, to));
      items.forEach((el, i) => el.classList.toggle("kb", i === state.kbFolder));
      items[state.kbFolder]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      // a folder with subfolders opens or closes them, and the keyboard stays with the folders;
      // Shift+Enter shows its own messages, as Enter does for a folder without subfolders
      const el = items[state.kbFolder] || items[0], parent = el?.querySelector(".tw[data-tw]") && state.byId.get(el.dataset.id);
      if (parent && !e.shiftKey) { e.preventDefault(); toggleExpand(parent.name); }
      else if (el) { state.kbFolder = -1; el.dataset.id === STARRED ? openStarred() : openFolder(el.dataset.id); }
    }
    return;
  }
  // the Contacts filter box takes what is typed; its arrows and Enter are the list's
  if (inPeopleFilter) { people.onFilterKey(e); return; }
  // a button takes Enter and Space as its own; Enter held down presses it once
  if (onButton && (e.key === "Enter" || e.key === " ")) { if (e.repeat) e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    if (e.key === "z" || e.key === "Z") { e.preventDefault(); runAction(e.shiftKey ? "redo" : "undo"); }
    else if (e.key === "y") { e.preventDefault(); runAction("redo"); }
    else if (e.key === "a" && document.activeElement === $("list")) {
      e.preventDefault();
      if (state.view.kind === "contacts") people.markAll(); else if (state.view.kind === "files") files.markAll(); else if (state.view.kind === "rules") ruleview.markAll(); else markRange(0, state.messages.length - 1);
    }
    return;
  }
  // Alt+↑ and Alt+↓ move the rules selected up and down the list, Alt+Home and Alt+End to its top and bottom
  if (state.view.kind === "rules" && e.altKey && ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) && ruleview.onKey(e)) return;
  // Alt with a letter belongs to the browser and the system. A symbol command may need Option
  // (macOS) or AltGr (many European layouts) to type, so it still counts.
  if (e.altKey && !SYMBOL_KEYS.has(e.key)) return;
  // Caps Lock flips a letter's case, which here would swap z and Z (undo, redo) or r and R; the
  // case comes from Shift. A held key does not repeat an action that changes mail.
  if (/^[a-z]$/i.test(e.key) && e.getModifierState?.("CapsLock")) e = new Proxy(e, { get: (t, p) => p === "key" ? (t.shiftKey ? t.key.toUpperCase() : t.key.toLowerCase()) : typeof t[p] === "function" ? t[p].bind(t) : t[p] });
  if (e.repeat && REPEATLESS.has(e.key)) { e.preventDefault(); return; }
  if (pendingG) {
    pendingG = false;
    const map = { i: "INBOX", s: "SENT", t: "TRASH", d: "DRAFT", a: "ARCHIVE", b: "BULK" };
    if (map[e.key]) { const f = folderByType(map[e.key]); if (f) openFolder(f.id); return; }
    if (e.key === "f") { e.preventDefault(); $("folder-filter").focus(); state.kbFolder = -1; return; }
    if (e.key === "*") { e.preventDefault(); openStarred(); return; }
    if (e.key === "c") { e.preventDefault(); openContacts(); return; }
    if (e.key === "r") { e.preventDefault(); openRules(); return; }
    return;
  }
  if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.shiftKey && !e.target.closest?.("input, textarea, select, [contenteditable]") && movePane(e.key === "ArrowRight" ? 1 : -1)) { e.preventDefault(); return; }
  if (state.view.kind === "files" && files.onKey(e)) return;
  if (state.view.kind === "contacts" && people.onKey(e)) return;
  if (state.view.kind === "rules" && ruleview.onKey(e)) return;
  switch (e.key) {
    case "j": case "ArrowDown": e.preventDefault(); select(state.selected + 1); break;
    case "k": case "ArrowUp": e.preventDefault(); select(state.selected - 1); break;
    case "Enter": case "o": if (state.selected >= 0) openOrEdit(state.selected); break;
    case "c": e.preventDefault(); startCompose("new"); break;
    case "a": e.preventDefault(); answerKey("replyAll"); break;
    case "f": e.preventDefault(); answerKey("forward"); break;
    case "/": e.preventDefault(); $("search").focus(); $("search").select(); break;
    case "g": pendingG = true; setTimeout(() => pendingG = false, 1200); break;
    case "r": e.preventDefault(); answerKey("reply"); break;
    case "R": loadList("refresh", null, { told: true }); break;
    case "n": if (state.more) loadList("more"); break;
    case "i": loadImages(); break;
    case "+": case "=": zoomPane(1); break;
    case "-": zoomPane(-1); break;
    case "0": zoomPane(0); break;
    case "p": printMessages(); break;
    case "t": toggleTheme(); break;
    case ",": openSettings(true); break;
    case "?": $("help").classList.toggle("hidden"); break;
    case "Home": select(0); break;
    case "End": select(state.messages.length - 1); break;
    case "x": toggleMark(state.selected); break;
    case "e": runAction("archive"); break;
    case "#": case "Delete": runAction("delete"); break;
    case "Backspace": if (!e.target.closest?.("input, textarea, select, [contenteditable]")) { e.preventDefault(); runAction("delete"); } break;   // the Mac delete key
    case "v": e.preventDefault(); runAction("move"); break;
    case "u": runAction("read"); break;
    case "s": runAction("star"); break;
    case "!": runAction("spam"); break;
    case "z": e.preventDefault(); runAction("undo"); break;
    case "Z": e.preventDefault(); runAction("redo"); break;
    case "y": e.preventDefault(); if (!e.repeat) openHistory(); break;
    // not in a conversation, which is the one it would show, and of one message only
    case "w":
      if (e.repeat || state.view.kind === "conversation") break;
      if (state.marked.size > 1) status(`w shows one message's conversation; ${state.marked.size} are selected`, { blink: true });
      else showConversation(state.messages[state.selected]);
      break;
  }
}
// r, a and f: as the message menu's Reply, Reply all and Forward, for all the messages selected
// when there are several, else for the open message. Drafts are edited, not answered: with one
// among several selected the key says so, as the menu then has no such item.
function answerKey(mode) {
  const ids = targetIds(), k = ids.length > 1 ? byIds(ids).filter(rowIsDraft).length : 0;
  if (k) status(k === ids.length ? "drafts are edited, not answered" : `drafts are edited, not answered; ${k} of the ${ids.length} selected ${k === 1 ? "is a draft" : "are drafts"}`, { blink: true });
  else if (ids.length > 1) composeMany(mode, ids);
  else answerOpen(mode);
}
// Reply, Reply all or Forward for the open message. A draft the reader shows (its conversation,
// or its attachment, was asked for) is not answered either.
export function answerOpen(mode) {
  if (readerRow && state.openId === readerRow.id && rowIsDraft(readerRow)) status("a draft is edited, not answered", { blink: true });
  else startCompose(mode);
}
