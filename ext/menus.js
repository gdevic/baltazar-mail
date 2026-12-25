// Menus: the message menu, the menu every other one is made with (openMenu), and the move picker.
import * as rulerun from "./rulerun.js";
import { esc } from "./text.js";
import { $, folderName, folderType, inboxId, isHidden, linkedRow, ofPrimary, parentChoices, parentOf,
  parentPath, sameAcct, state, takesMove } from "./state.js";
import { status } from "./notices.js";
import { backdropCloses, moveFolder, trapFocus } from "./folders.js";
import { spamLabel, targetIds } from "./list.js";
import { createRuleFrom, createRuleFromMany, findFrom, ownMail, rulePeople, runRules,
  showConversation } from "./views.js";
import { currentBody, open, openCard, printMessages } from "./reader.js";
import { composeMany, editDraft, startCompose } from "./writing.js";
import { act, byIds, deletesForGood, doMove, doSetRead, doSetStarred, homeOf, rowInTrash, rowIsDraft,
  runAction, toSwitch } from "./actions.js";

// ---------- context menu ----------
// The menu holds what is for the messages it opens on. What a message is comes from the folder it
// lies in, not from the view, which in a search, Starred and a conversation lists messages of
// several folders. With several selected, an item acts on all of them, its label counting them, so
// it is there when it is for every one of them; one that is for a single message (its conversation,
// a draft's editing) or for one person (when theirs differ) is not in it. An item that is for them
// but cannot be done now is greyed out, with the reason.
export function showContextMenu(x, y) {
  const ids = targetIds(); if (!ids.length) return;
  const rows = byIds(ids), first = rows[0];
  const several = ids.length > 1, count = k => several ? ` (${k})` : "", n = count(ids.length);
  // Drafts are edited, not answered, and are not mail to archive, to move, to mark as spam or to run rules on.
  const drafts = rows.some(rowIsDraft);
  // The person the rows show (the sender, or the recipient of the user's own mail), if it is the
  // same for all, and all were sent or all received.
  const outgoing = rows.every(ownMail), oneWay = outgoing || !rows.some(ownMail);
  const people = rows.map(m => (outgoing ? m.headers?.to?.[0] : m.headers?.from?.[0]) || {});
  const who = oneWay && people[0]?.email && people.every(p => (p.email || "").toLowerCase() === people[0].email.toLowerCase()) ? people[0] : null;
  const whoTitle = who && (who.name ? `${who.name} <${who.email}>` : who.email);
  // The clicked row's conversation (of one message, and not in a conversation, which it is
  // already), and the person's mail and card.
  const near = [...((state.view.kind === "conversation" || several) ? [] :[["conversation", "Show conversation", "w"]]),
    ...(who ? [["find", `Find all ${outgoing ? "to" : "from"} ${who.name || who.email}`, "", whoTitle], ["about", outgoing ? "About recipient..." : "About sender...", "", whoTitle]] : [])];
  const rule = several ? [`Create rule from messages${n}...`, `A rule for ${rulePeople(rows).outgoing ? "your mail to any of their recipients" : "mail from any of their senders"}`]
    : ["Create rule from message...", "A rule for mail like this: from its mailing list, or its sender"];
  // the rules are for the primary account's mail: a linked account's messages have neither item
  const more = [...near, ...(drafts || rows.some(linkedRow) ? [] : [...(near.length ? [null] : []), ["rule", rule[0], "", rule[1]], ["rules", `Run rules${n}...`, "", "Run the rules that are on over these messages; they say what they would do first"]])];
  // Read and unread, starred and not, are switched each way there is a message to switch, the
  // label counting those it would change, which are the ones a pick changes; u and s stand beside
  // what the key would do.
  const flip = { read: toSwitch(rows, "read", true), unread: toSwitch(rows, "read", false), star: toSwitch(rows, "flagged", true), unstar: toSwitch(rows, "flagged", false) };
  const unread = flip.read.length, plain = flip.star.length;
  // [action, label, shortcut, tooltip, disabled]; null is a separator
  const items = [
    ...(!drafts ? [["reply", "Reply" + n, "r", several ? "One message to their senders" : ""], ["replyAll", "Reply all" + n, "a", several ? "One message to everyone on them" : ""],
      ["forward", "Forward" + n, "f", several ? "One message with them attached" : ""], null]
      : !several ? [["edit", "Edit", "Enter", "Go on writing it"], null] : []),
    ...(drafts ? [] : [["archive", "Archive" + n, "e"], ["move", `Move${n}...`, "v"], ["spam", spamLabel(ids) + n, "!"]]),
    ...(rows.every(rowInTrash) ? [["undelete", "Undelete" + n, "", `Move ${several ? "them" : "it"} to Inbox`]] : []), ["delete", `Delete${n}${deletesForGood(ids) ? "..." : ""}`, "Del"], null,
    ...(unread ? [["read", "Mark read" + count(unread), "u"]] : []), ...(unread < rows.length ? [["unread", "Mark unread" + count(rows.length - unread), unread ? "" : "u"]] : []),
    ...(plain ? [["star", "Star" + count(plain), "s"]] : []), ...(plain < rows.length ? [["unstar", "Unstar" + count(rows.length - plain), plain ? "" : "s"]] : []),
    ...(more.length ? [null, ...more] : []),
    null, ["print", "Print" + n, "p"],
  ];
  const grey = openMenu(x, y, items, pick => {
    if (pick === "edit") { const i = state.messages.findIndex(m => m.id === first.id); if (i < 0) status("that draft is no longer listed", { blink: true }); else editDraft(i); }
    else if (pick === "print") printMessages(ids);
    else if (pick === "undelete") act(send => doMove(ids, inboxId(), "undelete", send));
    else if (pick === "read" || pick === "unread") act(send => doSetRead(flip[pick], pick === "read", send));
    else if (pick === "star" || pick === "unstar") act(send => doSetStarred(flip[pick], pick === "star", send));
    else if (pick === "about") openCard({ getBoundingClientRect: () => ({ left: x, top: y, bottom: y }) }, who.email, who.name || "");
    else if (pick === "find") findFrom(who.email, outgoing ? "to" : "from");
    else if (pick === "conversation") showConversation(state.messages[state.selected]);
    else if (pick === "rule" && several) createRuleFromMany(rows);
    else if (pick === "rule") createRuleFrom(state.messages[state.selected] || first);
    else if (pick === "rules") runRules({ rows, where: ids.length > 1 ? `the ${ids.length} messages selected` : "this message" });
    else if ((pick === "reply" || pick === "replyAll" || pick === "forward") && several) composeMany(pick, ids);
    else if (pick === "reply" || pick === "replyAll" || pick === "forward") answerRow(state.selected, pick);
    else runAction(pick);
  });
  greyIdleRules(grey);
}
// Run rules... greyed out in a menu just opened (grey: its openMenu's answer) when no rule would
// run, with the reason.
export function greyIdleRules(grey) { rulerun.idleWhy().then(why => { if (why) grey("rules", why); }).catch(() => {}); }
// A context menu at (x, y). items: [action, label, shortcut, tooltip, disabled], or null for a
// separator. A disabled item is greyed out, and a click on it leaves the menu open. Answers
// grey(action, why): the item greyed out in place, with why as its tooltip, or with why "" no
// longer greyed and with the tooltip it was given, if it was not given greyed, for what is learned
// while the menu is open; nothing once the menu has closed or another has opened.
let menuToken = 0;
// items: [pick (what onPick is given), label, key, title, off (greyed out), checked (true or
// false: an item that is checked or not, which a check mark shows)] or null for a line between
// them.
export function openMenu(x, y, items, onPick) {
  const ctx = $("ctx"), token = ++menuToken;
  const cls = it => [it[4] ? "off" : "", it[5] ? "on" : ""].filter(Boolean).join(" ");
  ctx.innerHTML = items.map(it => it ? `<div data-act="${it[0]}"${cls(it) ? ` class="${cls(it)}"` : ""}${it[4] ? ' aria-disabled="true"' : ""}${typeof it[5] === "boolean" ? ` role="menuitemcheckbox" aria-checked="${it[5]}"` : ""}${it[3] ? ` title="${esc(it[3])}"` : ""}><span>${esc(it[1])}</span>${it[2] ? `<kbd>${esc(it[2])}</kbd>` : ""}</div>` : "<hr>").join("");
  ctx.classList.toggle("checks", items.some(it => typeof it?.[5] === "boolean"));
  ctx.classList.remove("hidden");
  ctx.style.left = Math.min(x, innerWidth - ctx.offsetWidth - 4) + "px";
  ctx.style.top = Math.min(y, innerHeight - ctx.offsetHeight - 4) + "px";
  ctx.onclick = e => { const a = e.target.closest("[data-act]"); if (a?.classList.contains("off")) return; hideContextMenu(); if (a) onPick(a.dataset.act); };
  return (pick, why) => {
    const el = token === menuToken && !ctx.classList.contains("hidden") && ctx.querySelector(`[data-act="${pick}"]`);
    if (!el) return;
    el.classList.toggle("off", !!why);
    const it = items.find(it => it?.[0] === pick), own = (it && !it[4] && it[3]) || "";
    if (why) { el.setAttribute("aria-disabled", "true"); el.title = why; } else { el.removeAttribute("aria-disabled"); if (own) el.title = own; else el.removeAttribute("title"); }
  };
}
export function hideContextMenu() { $("ctx").classList.add("hidden"); }
// Reply or forward a row from the menu: the row is opened first, as the composer answers the
// open message.
async function answerRow(i, mode) {
  const m = state.messages[i]; if (!m) return;
  if (state.openId !== m.id || currentBody?.message?.id !== m.id) await open(i);
  if (state.openId === m.id) startCompose(mode);
}
document.addEventListener("mousedown", e => { if (!e.target.closest("#ctx")) hideContextMenu(); });
window.addEventListener("blur", hideContextMenu);

// ---------- move picker ----------
// Picks a folder for messages, or a new parent for a folder (move.folder), with TOP_LEVEL first.
let moveTargets = [], moveKb = 0, moveIds = [], moveFolderOf = null, movePick = null;
export const TOP_LEVEL = { id: "", name: "Folders" };
export function openMovePicker(ids, folder = null) {
  if (!ids.length && !folder) return;
  moveIds = ids; moveFolderOf = folder; movePick = null;
  $("movebox").classList.remove("hidden");
  $("move-filter").value = "";
  $("move-filter").placeholder = folder ? `Move "${folderName(folder)}" into...` : "Move to folder...";
  renderMoveList();
  $("move-filter").focus();
}
function renderMoveList() {
  const filter = $("move-filter").value.toLowerCase();
  const byName = (a, b) => (folderType(b) ? 1 : 0) - (folderType(a) ? 1 : 0) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  if (moveFolderOf) {
    const f = moveFolderOf;
    const here = t => t === TOP_LEVEL ? !parentPath(f) : t.id === parentOf(f);
    moveTargets = [TOP_LEVEL, ...parentChoices(f)].filter(t => !here(t) && (!filter || t.name.toLowerCase().includes(filter)));
  } else if (movePick) {
    // a rule's folder is one of the primary account's
    moveTargets = state.folders.filter(f => !isHidden(f) && ofPrimary(f)).filter(f => !filter || folderName(f).toLowerCase().includes(filter)).sort(byName);
  } else {
    // messages move within their own account (see doMove)
    const cur = state.view.kind === "folder" ? state.view.folderId : null, home = homeOf(moveIds);
    moveTargets = state.folders.filter(f => !isHidden(f) && f.id !== cur && takesMove(f) && (!home || sameAcct(f, home)))
      .filter(f => !filter || folderName(f).toLowerCase().includes(filter)).sort(byName);
  }
  moveKb = 0;
  $("move-list").innerHTML = moveTargets.map((f, i) => `<div data-i="${i}" class="${i === moveKb ? "kb" : ""}">${esc(f === TOP_LEVEL ? f.name : folderName(f))}</div>`).join("");
}
export function closeMovePicker() { $("movebox").classList.add("hidden"); if (movePick) { movePick = null; $("rule").querySelector("[data-k], button")?.focus(); } else $("list").focus(); }
function pickMove(t) {
  const ids = moveIds, folder = moveFolderOf, pick = movePick; movePick = null; closeMovePicker();
  if (pick) pick(t); else if (folder) moveFolder(folder, t); else act(send => doMove(ids, t.id, "move", send));
}
// The picker for a folder a rule names (placeholder: what it is for), which hands it to onPick.
export function pickFolder(placeholder, onPick) {
  moveIds = []; moveFolderOf = null; movePick = onPick;
  $("movebox").classList.remove("hidden");
  $("move-filter").value = "";
  $("move-filter").placeholder = placeholder;
  renderMoveList();
  $("move-filter").focus();
}
export function wireMovePicker() {
  $("move-filter").oninput = renderMoveList;
  $("move-list").onclick = e => { const d = e.target.closest("[data-i]"); if (d) pickMove(moveTargets[Number(d.dataset.i)]); };
  backdropCloses($("movebox"), closeMovePicker);
  trapFocus($("movebox-box"));
  $("move-filter").onkeydown = e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveKb = Math.max(0, Math.min(moveTargets.length - 1, moveKb + (e.key === "ArrowDown" ? 1 : -1)));
      $("move-list").querySelectorAll("div").forEach((d, i) => d.classList.toggle("kb", i === moveKb));
      $("move-list").children[moveKb]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { const f = moveTargets[moveKb]; if (f) pickMove(f); }
    if (e.key !== "Escape") e.stopPropagation();
  };
}
