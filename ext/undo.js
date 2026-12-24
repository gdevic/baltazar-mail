// The undo history: its entries, Undo and Redo in the status bar, and the history's list.
import * as rulerun from "./rulerun.js";
import { esc, noBidi, plural } from "./text.js";
import * as history from "./history.js";
import { $, plainSubject } from "./state.js";
import { cause, handleError, notify, status } from "./notices.js";
import { loadFolders } from "./folders.js";
import { loadList, updateToolbar } from "./list.js";
import { ownMail } from "./views.js";
import { cancelSend, pendingSends } from "./writing.js";
import { busy, run, runAction } from "./actions.js";

// ---------- undo ----------
// The undo history (history.js): z undoes the newest action and Shift+Z redoes the one undone
// last, as do Undo and Redo at the right of the status bar, which every view has; the history's
// list (y, or ▾ beside them) takes any entry alone that no later action has changed since. The
// status line itself only counts down the sends that wait.
export const hist = history.create();

// entry: { label, touches, auto, count, undo(), redo(), reopen }; see history.js for touches and auto.
export function pushUndo(entry) {
  entry.fails = 0; entry.at = Date.now();
  history.push(hist, entry);
  showUndo();
  // mail moved or labelled is no new mail where it lands, for the rules watching there, whichever
  // tab runs them (a rule's own run says so itself)
  if (!entry.auto) rulerun.noteFiled((entry.touches || []).filter(k => /^m:.+:folder$/.test(k)).map(k => k.slice(2, -7)));
}

export function showUndo() {
  const el = $("st-undo");
  const pendingSend = pendingSends[pendingSends.length - 1];
  if (pendingSend) {
    const left = Math.max(0, Math.ceil((pendingSend.until - Date.now()) / 1000));
    const more = pendingSends.length > 1 ? ` (and ${plural(pendingSends.length - 1, "more message")} waiting)` : "";
    el.textContent = `Sending in ${left} s: ${pendingSend.job.label}${more}; press z to cancel`;
    el.classList.add("pending");
  } else {
    el.classList.remove("pending");
    el.textContent = "";
  }
  updateToolbar();
  if (historyShown()) drawHistory();
}
// The status bar's Undo, Redo and ▾ as the history and the sends waiting let them be; their
// tooltips say what they would take. Undo also cancels the newest send, as z does.
export function paintUndo() {
  const u = history.nextUndo(hist), r = history.nextRedo(hist), send = pendingSends[pendingSends.length - 1];
  const [undoB, redoB] = ["undo", "redo"].map(a => $("st-acts").querySelector(`[data-act="${a}"]`));
  // a change still under way may push the entry z then undoes
  undoB.disabled = !send && !u && !busy;
  undoB.title = send ? `Cancel: ${send.job.label} (z)` : (u ? `Undo: ${u.label} (z)` : "Undo (z)");
  redoB.disabled = !r;
  redoB.title = r ? `Redo: ${r.label} (Shift+Z)` : "Redo (Shift+Z)";
  $("st-hist").disabled = !send && !hist.entries.length;
}

// What the undo history says of the messages an action changed, the outcome first, as the list cuts
// a long entry at its end: one message by its subject and the person its row names (the sender, or
// the recipient of the user's own mail), several by their count and the first two subjects. verb
// and tail are the outcome's words: mark as spam: "Subject" from Name, or mark 2 messages as spam:
// "Subject", "Subject".
export function aboutMessages(msgs, n, verb, tail = "") {
  const subject = m => `"${plainSubject(m.headers?.subject)}"`;
  if (n === 1 && msgs[0]) {
    const m = msgs[0], own = ownMail(m);
    const p = (own ? m.headers?.to?.[0] : m.headers?.from?.[0]) || {}, who = noBidi(p.name || p.email || "");
    return `${verb}${tail && `${tail}:`} ${subject(m)}${who ? ` ${own ? "to" : "from"} ${who}` : ""}`;
  }
  const some = msgs.slice(0, 2).map(subject);
  return `${verb} ${plural(n, "message")}${tail}${some.length ? `: ${some.join(", ")}${n > some.length ? ", ..." : ""}` : ""}`;
}

// Undo and redo steps return the api results; ids that failed are reported like a first try's.
const failedOf = res => (Array.isArray(res) ? res : [res]).flatMap(r => r?.failed || []);
// What to take first, in the status line's words, for an entry that must wait for b.
const takeFirst = b => `${b.done ? "undo" : "redo"} “${b.label}” first`;
// A step that fails stays for one more try (the network may be back); failing again, it is taken
// off the list so the older entries stay reachable. An entry the history does not allow now (it
// changed since the list was drawn) is left alone, and the status line says what to take first.
export async function undoOrRedo(e, step) {
  if (!e || !hist.entries.includes(e)) return;
  if (!(step === "undo" ? history.canUndo(hist, e) : history.canRedo(hist, e))) { const b = history.blocker(hist, e); if (b) status(takeFirst(b), { blink: true }); return; }
  const words = step === "undo" ? ["undoing", "undone", "put back"] : ["redoing", "redone", "changed again"];
  status(`${words[0]}: ${e.label}...`);
  e.working = true;                // the history's list shows the step under way on its row
  if (historyShown()) drawHistory();
  let ok = false;
  try {
    const failed = failedOf(await e[step]());
    ok = true; e.fails = 0;
    if (step === "undo") history.undone(hist, e); else history.redone(hist, e);
    if (failed.length) notify(`${failed.length} of ${plural(e.count || failed.length, "message")} could not be ${words[2]}; the rest were.`, { err: Object.assign(new Error(`${failed.length} failed`), { detail: { failed } }), what: step });
    else status(`${words[1]}: ${e.label}`);
  } catch (err) {
    e.fails = (e.fails || 0) + 1;
    if (e.fails >= 2) { history.remove(hist, e); notify(`Could not ${step} “${e.label}” twice, so it was removed from the undo list.`, { detail: cause(err), err, what: step }); console.error(step, err); }
    else handleError(err, step);
  }
  e.working = false;
  showUndo();
  await loadFolders(true).catch(() => {});
  await loadList("refresh", ok && step === "undo" ? e.reopen : null);
}
export const undo = () => undoOrRedo(history.nextUndo(hist), "undo");
// Undo pressed while the user's changes are on their way: once they are done it undoes the newest
// entry they made, and nothing when they made none (each failed), rather than an older entry.
export function undoTheirs() {
  const top = history.nextUndo(hist);
  return () => history.nextUndo(hist) === top ? status("nothing to undo: the change was not made", { blink: true }) : undo();
}
export const redo = () => undoOrRedo(history.nextRedo(hist), "redo");

// ---------- the undo history's list ----------
// It opens above the status bar's ▾: the messages waiting to be sent on top, each with Cancel,
// then every entry, newest first, each with the time it was done and what a click on it does:
// Undo, or Redo once it is undone, when it stays in its place, struck through. So a click shows
// its result on the row clicked, and nothing moves. While its step runs the row says "...". An
// entry that cannot be taken alone has its Undo or Redo greyed out, its tooltip naming the entry to
// take first. One highlight, which the mouse and ↓ ↑ Home End move; Enter or a click takes the
// highlighted entry (a greyed one has the status line say why), z and Shift+Z work as anywhere,
// Esc and y close. It stays open as entries are taken, so several can be.
let histRows = [], histKb = 0;
export const historyShown = () => !$("history").classList.contains("hidden");
const clock = ms => {
  const d = new Date(ms), t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${t}`;
};
function historyRows() {
  const rows = [...pendingSends].reverse().map(p => ({ what: p.job.label, when: `in ${Math.max(0, Math.ceil((p.until - Date.now()) / 1000))} s`, act: "Cancel", send: true,
    tip: "Cancel this send: the message goes back to the composer", take: () => { closeHistory(); cancelSend(p); } }));
  for (const e of [...hist.entries].reverse()) {
    const step = e.done ? "undo" : "redo", verb = e.done ? "Undo" : "Redo", b = history.blocker(hist, e), why = b && takeFirst(b);
    rows.push({ what: e.label, when: clock(e.at), act: e.working ? "..." : verb, undone: !e.done, working: !!e.working, why,
      tip: why ? why[0].toUpperCase() + why.slice(1) : `${verb}: ${e.label}`, take: () => run(() => undoOrRedo(e, step)) });
  }
  return rows;
}
export function openHistory() {
  if (!pendingSends.length && !hist.entries.length) { status("nothing to undo", { blink: true }); return; }
  histKb = 0; $("history").dataset.sig = "";
  $("history").classList.remove("hidden");
  $("st-hist").setAttribute("aria-expanded", "true");
  drawHistory();
  $("history").focus();
}
function closeHistory() {
  if (!historyShown()) return;
  const had = $("history").contains(document.activeElement);
  $("history").classList.add("hidden");
  $("st-hist").setAttribute("aria-expanded", "false");
  if (had) $("list").focus();
}
function drawHistory() {
  histRows = historyRows();
  const box = $("history"), n = histRows.length;
  if (!n) { closeHistory(); return; }
  histKb = Math.max(0, Math.min(n - 1, histKb));
  // The rows are made again only when one of them changes. While sends wait, the list is drawn
  // every second for their times alone, and the rows stay, so a click on one is not lost to a row
  // put in its place between press and release.
  const sig = JSON.stringify(histRows.map(r => [r.what, r.act, r.tip, !!r.why, !!r.undone, !!r.send, !!r.working])), redrawn = sig !== box.dataset.sig;
  if (redrawn) {
    box.dataset.sig = sig;
    box.innerHTML = histRows.map((r, k) => {
      const cls = ["h-row", r.send && "send", r.undone && "undone", r.why && "off", r.working && "working"].filter(Boolean).join(" ");
      return `<div id="h-${k}" data-i="${k}" class="${cls}" role="option"${r.why ? ' aria-disabled="true"' : ""} title="${esc(r.tip)}"><span class="h-what">${esc(r.what)}</span><span class="h-when">${esc(r.when)}</span><span class="h-act">${r.act}</span></div>`;
    }).join("");
  } else box.querySelectorAll(".h-when").forEach((el, k) => { el.textContent = histRows[k].when; });
  paintHistoryKb(redrawn);
  // its right edge under ▾'s, just above the status bar
  const at = $("st-hist").getBoundingClientRect();
  box.style.left = Math.max(4, Math.min(at.right - box.offsetWidth, innerWidth - box.offsetWidth - 4)) + "px";
  box.style.bottom = (innerHeight - $("status").getBoundingClientRect().top + 2) + "px";
}
// The highlight on the row histKb, without making the rows again; scroll: brought into view.
function paintHistoryKb(scroll) {
  const box = $("history");
  for (const el of box.children) { const on = Number(el.dataset.i) === histKb; el.classList.toggle("kb", on); el.setAttribute("aria-selected", String(on)); }
  box.setAttribute("aria-activedescendant", `h-${histKb}`);
  if (scroll) $(`h-${histKb}`)?.scrollIntoView({ block: "nearest" });
}
function takeHistory(i) {
  const r = histRows[i]; if (!r) return;
  histKb = i; paintHistoryKb(false);
  if (r.why) { status(r.why, { blink: true }); return; }
  r.take();
}
export function historyKey(e) {
  const n = histRows.length;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key)) { e.preventDefault(); runAction((e.key.toLowerCase() === "y" || e.shiftKey) ? "redo" : "undo"); return; }
  switch (e.key) {
    case "ArrowDown": histKb = Math.min(n - 1, histKb + 1); break;
    case "ArrowUp": histKb = Math.max(0, histKb - 1); break;
    case "Home": histKb = 0; break;
    case "End": histKb = n - 1; break;
    case "Enter": e.preventDefault(); if (!e.repeat) takeHistory(histKb); return;
    case "Escape": case "y": case "Y": e.preventDefault(); closeHistory(); return;
    case "z": case "Z": e.preventDefault(); if (!e.repeat) runAction(e.shiftKey ? "redo" : "undo"); return;
    default: return;
  }
  e.preventDefault(); paintHistoryKb(true);
}
// The second click of a double click is not a second step: it would take straight back what the
// first did.
$("history").onclick = e => { const d = e.target.closest("[data-i]"); if (d && e.detail < 2) takeHistory(Number(d.dataset.i)); };
$("history").onmousemove = e => { const d = e.target.closest("[data-i]"); if (d && Number(d.dataset.i) !== histKb) { histKb = Number(d.dataset.i); paintHistoryKb(false); } };
// Undo and Redo beside the open list leave it open, showing what they did.
$("st-acts").onclick = e => {
  const b = e.target.closest("button"); if (!b || b.disabled) return;
  if (b.id === "st-hist") { if (historyShown()) closeHistory(); else openHistory(); }
  else runAction(b.dataset.act);
};
document.addEventListener("mousedown", e => { if (!e.target.closest("#history, #st-acts")) closeHistory(); });
window.addEventListener("blur", closeHistory);
