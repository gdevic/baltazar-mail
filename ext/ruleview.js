// Rules: the mail rules in one list, shown in the message list's place (the sidebar's Rules row, or
// g r) until another view is opened, with the reader's place taken by the editor of the rule
// selected. The list is in the order the rules run, which a row's handle drags (and Alt+↑ ↓
// moves); each row's switch turns its rule on and off, and its trash bin deletes it. What is
// selected is the marked rules (Ctrl-click, Shift-click, x, Ctrl+A), or the rule under the cursor
// when none is marked: several are switched, deleted, moved (as a block, keeping their order), run
// and exported together, and the reader's place lists them with what is most often done with
// them (the right-click menu has all of it). A second tab, Activity, lists what the rules did to
// each message, newest first; a click on one opens it.
// The editor says the rule in a sentence, then lays it out to change: When (its folders, and
// whether it acts on their new mail or only when run), If and Except if (conditions in groups;
// or, for those who prefer it, the same as text in the rule language, rules.js), Then (actions,
// and Stop). Each change is kept as it is made, as an entry of the app's undo history
// (hooks.undoable): a choice at once, typed text once it rests. Only the user switches a rule on:
// every rule made starts off, and a change to what a rule that is on does switches it off, so that
// the user reads it before it runs again. A rule that cannot run yet says why on its row and above
// its editor, and cannot be switched on. Test shows the messages of a folder the rule would act
// on, with nothing changed; Run now acts on the rule's folders, or on one the user chooses for a
// rule that has none, once the user has seen what it would do. A rule that forwards or replies is
// switched on only once the user has said so.
// Showing a rule's editor (a click on its row, Enter, making, copying, renaming or testing it) puts
// away a message being written, as opening a message does (hooks.uncover); switching, deleting,
// moving and marking rules leave it.
// The view is left and come back to as it was: its tab, the rules selected and the place in the
// list last for the session.

import * as R from "./rules.js";
import * as run from "./rulerun.js";
import * as contacts from "./contacts.js";
import { attr, esc, noBidi, plural } from "./text.js";

const $ = id => document.getElementById(id);
const CHUNK = 300;               // activity rows listed at first, and added by Show more
const RUNS = 10;                 // a rule's own recent activity in its editor
const TYPING = 800;              // ms a typed value rests before it is kept

const ICON = {
  arrive: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5h12v8H2zM2 5l6 4.5L14 5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  manual: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  handle: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
};
const TRIGGER_WORDS = { arrive: "on new mail", manual: "when run" };
const DID = { move: "moved", archive: "archived", delete: "deleted", spam: "marked as spam", read: "marked read", unread: "marked unread", star: "starred", unstar: "unstarred",
  label: "labelled", forward: "forwarded", reply: "replied to", notify: "notified you of", skip: "left alone" };
// What a record of Activity says was done: "moved to GitHub", "forwarded to a@b.com (queued)".
const didWords = a => `${DID[a.did] || a.did}${a.to && ["move", "label", "forward"].includes(a.did) ? ` ${a.did === "label" ? "" : "to "}${a.to}` : ""}${a.state && a.state !== "sent" ? ` (${a.state})` : ""}`;
// The folder a record's message is in now: where the rule put it, unless that failed or was undone.
const whereNow = a => (a.undone || a.ok === false ? a.was : a.now || a.was) || "";
const SEND_ON = "This rule sends mail by itself: it forwards or replies to the messages it matches, whenever they come, while Baltazar Mail is open. Switch it on?";
// The same asked of several rules switched on together, some of which send (rules: those).
const sendsOn = rules => `${rules.length === 1 ? `"${noBidi(rules[0].name)}" sends mail by itself: it forwards or replies to the messages it matches`
  : `${rules.length} of these rules send mail by themselves (${rules.slice(0, 3).map(r => `"${noBidi(r.name)}"`).join(", ")}${rules.length > 3 ? ", ..." : ""}): they forward or reply to the messages they match`}, whenever they come, while Baltazar Mail is open. Switch these rules on?`;
const SHOWN_MAX = 60;            // names listed on the page of a large selection

// hooks: { menu(x, y, items, onPick), pickFolder(placeholder, onPick(folder)),
//   status(msg, { blink: what was asked for cannot be done }),
//   leave() (back to the view Rules was opened from), goTo(row-like { id, folder }) (a message
//   shown in its folder), date(epoch seconds), trash (the trash bin as markup), folderName(f),
//   undoable(entry), confirm(text), grammar(anchor, pick(example)) (the language's help, its
//   examples put in where pick says), mine(ref) (the folder a reference names), labels
//   (the mail service has labels), exportRules(ids) (those rules written to a file),
//   uncover() (a message being written put away, to Drafts when changed, so the editor shows;
//   false when it could not be saved and stays) }
let hooks = null;
// list: the rules as rulerun.list answers them ({ rule, problems }); cur: the id of the rule under
// the cursor; marked: the ids of the rules marked, anchor: where a Shift-click marks from;
// draft: the editor's copy of the rule, which a change is made to before it is kept; saved:
// what the editor last showed of the stored rule, so a change made elsewhere (an undo, another
// tab) redraws it and one of its own does not; tested: the last Test's answer, for its rule;
// act: the cursor in Activity.
const st = { shown: false, tab: "rules", list: [], cursor: -1, cur: null, marked: new Set(), anchor: -1, top: 0, activity: [], limit: CHUNK, act: -1,
  draft: null, saved: "", tested: null, testRef: null, token: 0, inList: true, other: false };
// A rule's own parts, as the editor keeps them: what it does, not what else a rule may carry.
const own = r => ({ id: r.id, name: r.name, on: r.on, when: r.when, if: r.if, unless: r.unless, then: r.then, stop: r.stop, made: r.made, advanced: r.advanced });

export function init(h) {
  hooks = h;
  run.watch(() => { if (st.shown) load(); });
  $("ru-show").onclick = e => { const b = e.target.closest("button[data-tab]"); if (b) openTab(b.dataset.tab); };
  $("ru-new").onclick = e => { const r = e.target.getBoundingClientRect(); newMenu(r.left, r.bottom); };
  $("ru-more-btn").onclick = () => { st.limit += CHUNK; render(); };
  $("list").addEventListener("focus", () => { if (st.shown) st.inList = true; });
  const rows = $("ru-rows"), at = e => { const el = e.target.closest(".rrow"); return el ? Number(el.dataset.i) : -1; };
  rows.onclick = e => {
    const act = e.target.closest(".arow");
    if (act) { const i = Number(act.dataset.i), a = st.activity[i]; if (!a) return; if (e.target.closest("[data-rule]")) { openTab("rules"); selectId(a.rule); hooks.uncover(); } else { pickAct(i); openAct(a); } return; }
    const i = at(e); if (i < 0) return;
    // the switch and the bin act on every rule selected when the row is one of them, and
    // otherwise on the row's own rule, the selection left as it is
    const x = st.list[i], whom = st.marked.has(x.rule.id) ? targets().map(y => y.rule) : [x.rule];
    if (e.target.closest(".rs")) { switchRules(whom, !x.rule.on); return; }
    if (e.target.closest(".tr")) { removeRules(whom); return; }
    if (e.shiftKey) { markRange(st.anchor < 0 ? i : st.anchor, i); select(i, false); return; }
    // Ctrl/⌘-click adds a row to the selection, which starts with the row under the cursor
    if (e.ctrlKey || e.metaKey) {
      if (!st.marked.size && st.cursor >= 0 && st.cursor !== i) st.marked.add(st.list[st.cursor].rule.id);
      mark(x.rule.id); select(i); return;
    }
    // a click on the row shows its rule; one on the handle, which drags it, does not
    clearMarks(); select(i);
    if (!e.target.closest(".rh")) hooks.uncover();
  };
  rows.ondblclick = e => { const i = at(e); if (i >= 0 && !e.target.closest(".rs, .tr, .rh") && !e.shiftKey && !e.ctrlKey && !e.metaKey) { select(i); showRule(); } };
  rows.oncontextmenu = e => {
    const i = at(e); if (i < 0) return;
    e.preventDefault();
    if (!st.marked.has(st.list[i].rule.id)) clearMarks();
    select(i, false); rowMenu(e.clientX, e.clientY);
  };
  // dragging a row by its handle puts it where it is dropped: every rule selected with it, when it
  // is one of them, gathered there in their order
  const dragged = id => st.marked.has(id) ? targets().map(x => x.rule.id) : [id];
  rows.addEventListener("dragstart", e => {
    const el = e.target.closest(".rrow"); if (!el) return;
    e.dataTransfer.setData("text/x-rule", el.dataset.id); e.dataTransfer.effectAllowed = "move";
    const ids = new Set(dragged(el.dataset.id));
    for (const row of rows.querySelectorAll(".rrow")) if (ids.has(row.dataset.id)) row.classList.add("drag");
  });
  rows.addEventListener("dragend", () => rows.querySelectorAll(".drag, .drop").forEach(el => el.classList.remove("drag", "drop", "after")));
  // the line where they would land: above the row, or below it when they come from above it
  rows.addEventListener("dragover", e => {
    const el = e.target.closest(".rrow"); if (!el || !e.dataTransfer.types.includes("text/x-rule")) return;
    e.preventDefault();
    rows.querySelectorAll(".drop").forEach(x => x !== el && x.classList.remove("drop", "after"));
    const first = st.list.findIndex(x => rows.querySelector(`.rrow.drag[data-id="${CSS.escape(x.rule.id)}"]`));
    el.classList.add("drop"); el.classList.toggle("after", first >= 0 && Number(el.dataset.i) > first);
  });
  rows.addEventListener("drop", e => { const el = e.target.closest(".rrow"), id = e.dataTransfer.getData("text/x-rule"); if (!el || !id) return; e.preventDefault(); arrange(dragged(id), Number(el.dataset.i)); });
  const box = $("rule");
  box.addEventListener("click", onEditorClick);
  box.addEventListener("input", onEditorInput);
  box.addEventListener("change", onEditorChange);
  box.addEventListener("focusout", e => { if (e.target.matches?.("[data-k]") && typing) commit(); });
  box.addEventListener("focusin", () => { st.inList = false; });
  // the language's help opens with the caret left where it is, for an example to go in there
  box.addEventListener("mousedown", e => { if (e.target.closest("[data-help]")) e.preventDefault(); });
  // Enter in a one-line box, or leaving it, keeps what was typed at once; F1 in the conditions' text
  // shows the language
  box.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.isComposing && e.target.matches?.("input[data-k]") && typing) { e.preventDefault(); commit(); }
    if (e.key === "F1" && e.target.matches?.("textarea.ru-text")) { e.preventDefault(); grammar(e.target); }
  });
  // the conditions' text, once left, is written in the standard form
  box.addEventListener("focusout", e => { if (e.target.matches?.("textarea.ru-text")) tidy(e.target); });
}

export const isShown = () => st.shown;
// Shown as it was left. select: the id of a rule to show; make: a rule (as rules.js's TEMPLATES
// make them) made now and shown, to be finished in the editor; tab: rules or activity.
export async function show({ select: id, make, tab } = {}) {
  const back = !st.shown;
  st.shown = true;
  if (tab) st.tab = tab;
  await load();
  if (make) { await create(make); return; }
  if (id) { selectId(id); return; }
  if (st.tab === "rules" && st.cursor < 0 && st.list.length) select(0);
  else if (back) $("ru-rows").scrollTop = st.top;
}
export function hide() { if (st.shown) st.top = $("ru-rows").scrollTop; st.shown = false; ++st.token; flush(); }
export function resume() { st.shown = true; render(); $("ru-rows").scrollTop = st.top; }
export function reload() { if (st.shown) return load(); }
export function focus() { if (st.inList || !st.cur) $("list").focus(); else editorFocus(); }

async function load() {
  const token = ++st.token;
  const [list, activity, other] = await Promise.all([run.list(), run.activity(), heldElsewhere()]);
  if (token !== st.token || !st.shown) return;
  Object.assign(st, { list, activity, other });
  // rules gone (deleted here or in another tab) are no longer selected
  for (const id of st.marked) if (!list.some(x => x.rule.id === id)) st.marked.delete(id);
  render();
  // what the rule shown has done, which a run changes without changing the rule
  if (st.cur && !grouped() && st.tab === "rules") runsHtml(st.cur);
}
// Whether another tab runs the rules (this one then only shows them).
async function heldElsewhere() {
  if (run.holds() || !navigator.locks?.query) return false;
  try { return (await navigator.locks.query()).held.some(l => l.name === "baltazar-mail-rules"); } catch { return false; }
}
function openTab(tab) { if (st.tab === tab) return; st.tab = tab; st.limit = CHUNK; render(); $("ru-rows").scrollTop = 0; }

// ---------- the list ----------
const TYPE_NAMES = { INBOX: "Inbox", DRAFT: "Drafts", SENT: "Sent", ARCHIVE: "Archive", BULK: "Spam", TRASH: "Trash" };
const nameOf = ref => { const f = hooks.mine(ref); return f ? hooks.folderName(f) : ref?.path || TYPE_NAMES[ref?.type] || "a folder you choose"; };
function render() {
  const rules = st.tab === "rules", box = $("ru-rows");
  for (const b of $("ru-show").querySelectorAll("button")) {
    const on = b.dataset.tab === st.tab;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    b.querySelector("i").textContent = (b.dataset.tab === "rules" ? st.list.length : st.activity.length).toLocaleString();
  }
  $("ru-count").textContent = rules && st.list.length ? `${st.list.filter(x => x.rule.on && !x.problems.length).length.toLocaleString()} on` : "";
  $("ru-rule").textContent = rules ? "Rules run from the top down: the first one that files a message decides where it goes." : "What the rules did, newest first. Click one to see its message.";
  $("ru-note").textContent = st.other ? "Rules run by themselves in your other Baltazar Mail tab; this one shows them, and runs them when you ask." : "";
  $("ru-note").classList.toggle("hidden", !st.other);
  st.cursor = st.cur ? st.list.findIndex(x => x.rule.id === st.cur) : -1;
  const top = box.scrollTop;
  if (rules) box.innerHTML = st.list.length ? st.list.map(rowHtml).join("") : `<div class="list-empty"><div>No rules yet.</div><div class="sub">New rule ▾ starts one from a common case, or right-click a message › Create rule from message.</div></div>`;
  else {
    const shown = st.activity.slice(0, st.limit);
    st.act = Math.min(st.act, shown.length - 1);
    box.innerHTML = shown.length ? shown.map(activityHtml).join("") : `<div class="list-empty"><div>Nothing done yet.</div><div class="sub">What the rules do to each message is listed here.</div></div>`;
  }
  box.scrollTop = top;
  box.setAttribute("aria-label", rules ? "Rules" : "Rules' activity");
  const more = rules ? 0 : st.activity.length - Math.min(st.activity.length, st.limit);
  $("ru-more").classList.toggle("hidden", !more);
  $("ru-more-btn").textContent = `Show more (${more.toLocaleString()} not shown)`;
  syncAria();
  page();
}
// How a rule comes to run, as its row's icon says: its icon and its words.
const trigger = rule => R.watches(rule) ? ["arrive", `On new mail in ${rule.when.arrive.map(nameOf).join(", ")}`]
  : ["manual", `Only when you run it${rule.when.arrive.length ? `, on ${rule.when.arrive.map(nameOf).join(", ")}` : ""}`];
// What Run now says it does with rules: run them on their folders, or, when one of them has none,
// on a folder the user chooses.
const runTip = rules => {
  const one = rules.length === 1, own = rules.every(r => r.when.arrive.length);
  return `Run ${one ? "it" : "them"} ${own ? `on ${one ? "its" : "their"} folders now` : "now on a folder you choose"}; it says what ${one ? "it" : "they"} would do first`;
};
// Why a rule (as the list has it, { rule, problems }) cannot be switched on: its first problem, or
// "" when it can.
const stuckWhy = x => x.problems[0]?.text || "";
// What a row's handle, switch and bin say they do: to its own rule, or to every rule selected
// when the row is one of several (many: how many are selected with it).
const tips = (x, many) => ({
  drag: many > 1 ? `Drag to move the ${many} selected rules together (Alt+↑, Alt+↓)` : "Drag to change the order the rules run in (Alt+↑, Alt+↓)",
  sw: many <= 1 && stuckWhy(x) ? `Cannot be switched on: ${stuckWhy(x)}` : `${x.rule.on ? "Switch off" : "Switch on"}${many > 1 ? ` the ${many} selected rules` : ""} (Space)`,
  bin: many > 1 ? `Delete the ${many} selected rules (Del)` : "Delete this rule (Del)",
});
// A rule's switch: on or off, and drawn as unavailable when it cannot be switched on.
const switchHtml = (x, attrs = "") => `<span class="rs${x.rule.on ? " on" : ""}${stuckWhy(x) ? " na" : ""}" role="switch" aria-checked="${x.rule.on}"${stuckWhy(x) ? ' aria-disabled="true"' : ""} aria-label="On"${attrs}></span>`;
function rowHtml(x, i) {
  const r = x.rule, bad = x.problems.length, live = r.on && !bad, marked = st.marked.has(r.id), tip = tips(x, marked ? st.marked.size : 1), [how, runs] = trigger(r);
  const label = [r.name, bad ? "off, cannot run yet" : r.on ? "on" : "off", R.summary(r, { name: nameOf })].map(noBidi).join(", ");
  return `<div class="rrow${i === st.cursor ? " sel" : ""}${marked ? " marked" : ""}${live ? "" : " off"}" id="rrow-${i}" data-i="${i}" data-id="${attr(r.id)}" role="option" aria-selected="${st.marked.size ? marked : i === st.cursor}" aria-label="${esc(label)}" draggable="true">` +
    `<span class="rh" title="${tip.drag}">${ICON.handle}</span>` +
    switchHtml(x, ` title="${esc(tip.sw)}"`) +
    `<span class="rn">${esc(r.name)}</span>` +
    `<span class="rsum" title="${esc(R.sentence(r, { name: nameOf }))}">${esc(R.summary(r, { name: nameOf }))}</span>` +
    `<span class="rt">${bad ? `<span class="rw" title="${esc(x.problems[0].text)}">!</span>` : ""}<span title="${esc(runs)}">${ICON[how]}</span></span>` +
    `<span class="dt"><span class="tr" role="button" title="${tip.bin}" aria-label="Delete">${hooks.trash}</span></span></div>`;
}
function activityHtml(a, i) {
  const said = a.ok === false || a.why ? ` title="${esc(a.why || "")}"` : "";
  const how = TRIGGER_WORDS[a.trigger] ? ` ${TRIGGER_WORDS[a.trigger]}` : "";
  return `<div class="arow${a.undone ? " undone" : ""}${a.ok === false ? " failed" : ""}${i === st.act ? " sel" : ""}" id="arow-${i}" data-i="${i}" role="option" aria-selected="${i === st.act}" title="${esc(new Date(a.at).toLocaleString())}${how}${a.why ? `: ${esc(a.why)}` : ""}">` +
    `<span class="dt">${esc(hooks.date(a.at / 1000))}</span><span class="an" data-rule="${attr(a.rule)}">${esc(a.name)}</span>` +
    `<span class="aw"${said}>${esc(didWords(a))}</span><span class="fr">${esc(a.from)}</span><span class="sb">${esc(a.subject || "(no subject)")}</span></div>`;
}
// A record's message shown where it is now.
const openAct = a => { if (a?.id) hooks.goTo({ id: a.id, folder: { id: whereNow(a) } }); };
// The cursor in Activity on record i.
function pickAct(i) {
  const n = Math.min(st.activity.length, st.limit);
  if (!n) return;
  i = Math.max(0, Math.min(n - 1, i));
  $(`arow-${st.act}`)?.classList.remove("sel"); $(`arow-${st.act}`)?.setAttribute("aria-selected", "false");
  st.act = i;
  const el = $(`arow-${i}`);
  if (el) { el.classList.add("sel"); el.setAttribute("aria-selected", "true"); el.scrollIntoView({ block: "nearest" }); }
  syncAria();
}
function syncAria() {
  const id = st.tab === "rules" ? (st.cursor >= 0 && $(`rrow-${st.cursor}`) ? `rrow-${st.cursor}` : null) : (st.act >= 0 && $(`arow-${st.act}`) ? `arow-${st.act}` : null);
  if (id) $("list").setAttribute("aria-activedescendant", id); else $("list").removeAttribute("aria-activedescendant");
}

// ---------- cursor and selection ----------
function select(i, resetAnchor = true) {
  if (i < 0 || i >= st.list.length) return;
  flush();
  $(`rrow-${st.cursor}`)?.classList.remove("sel");
  st.cursor = i; st.cur = st.list[i].rule.id;
  if (resetAnchor) st.anchor = i;
  const el = $(`rrow-${i}`);
  if (el) { el.classList.add("sel"); el.scrollIntoView({ block: "nearest" }); }
  paint();
  page();
}
// The cursor on one rule, alone selected (a rule made or copied, or named elsewhere).
function selectId(id) { const i = st.list.findIndex(x => x.rule.id === id); if (i >= 0) { st.marked.clear(); if (st.tab !== "rules") { st.tab = "rules"; render(); } select(i); } }
const current = () => st.list.find(x => x.rule.id === st.cur) || null;
// The rules as the selection has them.
function paint() {
  for (const el of $("ru-rows").querySelectorAll(".rrow")) {
    const x = st.list[Number(el.dataset.i)]; if (!x) continue;
    const on = st.marked.has(x.rule.id), tip = tips(x, on ? st.marked.size : 1);
    el.classList.toggle("marked", on);
    el.setAttribute("aria-selected", String(st.marked.size ? on : Number(el.dataset.i) === st.cursor));
    el.querySelector(".rh")?.setAttribute("title", tip.drag); el.querySelector(".rs")?.setAttribute("title", tip.sw); el.querySelector(".tr")?.setAttribute("title", tip.bin);
  }
  syncAria();
}
function mark(id, on = !st.marked.has(id)) {
  if (on) st.marked.add(id); else st.marked.delete(id);
  paint(); page();
}
function markRange(a, b) {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  for (let i = Math.max(0, lo); i <= Math.min(st.list.length - 1, hi); i++) st.marked.add(st.list[i].rule.id);
  paint(); page();
}
function clearMarks() {
  if (!st.marked.size) return;
  st.marked.clear();
  paint(); page();
}
// Ctrl+A: every rule.
export function markAll() {
  if (!st.shown || st.tab !== "rules" || !st.list.length) return;
  for (const x of st.list) st.marked.add(x.rule.id);
  paint(); page();
  hooks.status(`${plural(st.marked.size, "rule")} selected`);
}
// The rules an action is for: the marked ones, in the list's order, or the cursor's.
function targets() {
  if (!st.marked.size) { const x = current(); return x ? [x] : []; }
  return st.list.filter(x => st.marked.has(x.rule.id));
}
// Whether the reader's place lists the rules selected rather than one rule's editor: when they are
// several, or one that is not the rule under the cursor.
const grouped = () => { const t = st.tab === "rules" ? targets() : []; return t.length > 1 || (t.length === 1 && t[0].rule.id !== st.cur); };
// Whether the rules given are all at the top of the list, or all at its bottom, where moving them
// that way changes nothing.
function ends(t) {
  const at = t.map(x => st.list.indexOf(x)), n = st.list.length;
  return { top: at.every((k, j) => k === j), bottom: at.every((k, j) => k === n - at.length + j) };
}

// ---------- changes ----------
// An entry of the undo history pushed, and the list read again.
async function done(entry, said) {
  if (entry) hooks.undoable(entry);
  if (said) hooks.status(said);
  await load();
}
// A rule made (a template's, or one for a message, a search or a contact), shown to be finished.
// It starts off: the user switches it on once it says what they want.
async function create(raw) {
  const { rule, entry } = await run.save({ ...raw, on: false }, { label: `make rule "${noBidi(R.normalize(raw).rule.name)}"` });
  st.tab = "rules"; st.cur = rule.id; st.draft = null;
  await done(entry, `made rule "${rule.name}": switch it on when it says what you want`);
  selectId(rule.id);
  await showRule(true);
}
// Rules switched on or off together. A rule that cannot run yet is not switched on, and the status
// line says why; switching on a rule that sends mail asks first.
async function switchRules(rules, on) {
  const want = rules.filter(r => r.on !== on);
  if (!want.length) return;
  const why = r => on ? run.check(r).problems[0]?.text.replace(/^./, c => c.toLowerCase()) : "";
  const stuck = want.filter(why), change = want.filter(r => !why(r));
  if (!change.length) { hooks.status(stuck.length === 1 ? `${stuck[0].name} cannot be switched on: ${why(stuck[0])}` : `none of these rules can be switched on yet: ${stuck[0].name}: ${why(stuck[0])}`, { blink: true }); return; }
  const sending = on ? change.filter(r => R.mailsOut(r)) : [];
  if (sending.length && !hooks.confirm(rules.length === 1 ? SEND_ON : sendsOn(sending))) return;
  const entry = await run.switchOn(change.map(r => r.id), on);
  if (change.some(r => r.id === st.draft?.id)) st.draft = null;
  const left = stuck.length ? `; ${plural(stuck.length, "rule")} that cannot run yet ${stuck.length === 1 ? "stays" : "stay"} off` : "";
  await done(entry, `${change.length === 1 ? `${change[0].name} is ${on ? "on" : "off"}` : `${plural(change.length, "rule")} switched ${on ? "on" : "off"}`}${left}`);
}
// Rules deleted together; the cursor, when it was on one of them, goes to the next rule left.
async function removeRules(rules) {
  const ids = new Set(rules.map(r => r.id)), entry = await run.remove([...ids]);
  if (!entry) return;
  if (ids.has(st.cur)) {
    const i = st.list.findIndex(x => x.rule.id === st.cur), left = x => !ids.has(x.rule.id);
    st.cur = st.list.slice(i + 1).find(left)?.rule.id || st.list.slice(0, i).reverse().find(left)?.rule.id || null;
    st.draft = null;
  }
  await done(entry, rules.length === 1 ? `deleted rule "${rules[0].name}"; z brings it back` : `deleted ${plural(rules.length, "rule")}; z brings them back`);
}
// Rules moved together (how: up, down, top, bottom, or the place they are dropped on), the
// cursor's rule kept in sight.
async function arrange(ids, how) {
  const entry = await run.arrange(ids, how);
  if (!entry) return;
  await done(entry, "");
  $(`rrow-${st.cursor}`)?.scrollIntoView({ block: "nearest" });
}
async function duplicate(rule) {
  const at = st.list.findIndex(x => x.rule.id === rule.id) + 1;
  const { rule: copy, entry } = await run.save({ ...own(rule), id: undefined, made: undefined, name: `${rule.name} (copy)`.slice(0, R.MAX.name), on: false }, { at, label: `copy rule "${noBidi(rule.name)}"` });
  st.cur = copy.id; st.draft = null;
  await done(entry, `copied ${rule.name}: the copy is off until you switch it on`);
  selectId(copy.id);
  hooks.uncover();
}
function newMenu(x, y) {
  hooks.menu(x, y, R.TEMPLATES.map(t => [t.key, t.label, "", t.key === "blank" ? "A rule with nothing in it yet" : "A rule for this, to finish in the editor"]), key => create(R.TEMPLATES.find(t => t.key === key).make()));
}
// The menu of the rules selected: of one rule, or of several. Several are switched the ways there
// is a rule to switch, as on their page: on when one is off, off when one is on. Their labels count
// the rules: all of them, or the ones the item would change (those it would switch, those that can
// run). An item greyed out says why in its tooltip.
function rowMenu(x, y) {
  const t = targets(); if (!t.length) return;
  const { top, bottom } = ends(t), r = t[0].rule, it = t.length > 1 ? "They are" : "It is";
  const count = k => t.length > 1 ? ` (${k})` : "", n = count(t.length);
  const off = t.filter(v => !v.rule.on), canOn = off.filter(v => !stuckWhy(v)).length, canRun = t.filter(v => !v.problems.length).length;
  const stuck = t.every(v => v.rule.on || stuckWhy(v));
  const noRun = t.every(v => v.problems.length), noTest = t[0].problems.find(p => p.where === "if" || p.where === "unless");
  const items = t.length > 1 ? [
    ...(off.length ? [["on", `Switch on${count(canOn || off.length)}`, "", stuck ? "None of the rules that are off can run yet" : "", stuck]] : []),
    ...(off.length < t.length ? [["off", `Switch off${count(t.length - off.length)}`]] : []), null,
    ["run", `Run now${count(canRun || t.length)}...`, "", noRun ? "None of them can run yet" : runTip(t.map(v => v.rule)), noRun],
    ["export", `Export${n}...`, "", "Write these rules to a file; Import and merge on the Rules menu reads it back"], null,
  ] : [
    ["rename", "Rename", "F2"], ["toggle", r.on ? "Switch off" : "Switch on", "Space", !r.on && stuckWhy(t[0]) ? `Cannot be switched on: ${stuckWhy(t[0])}` : "", !r.on && !!stuckWhy(t[0])], null,
    ["run", "Run now...", "", noRun ? `Cannot run yet: ${stuckWhy(t[0])}` : runTip([r]), noRun],
    ["test", "Test", "", noTest ? `Cannot be tested: ${noTest.text}` : "List the messages it would act on, changing nothing", !!noTest],
    ["dup", "Duplicate"], ["export", "Export...", "", "Write this rule to a file; Import and merge on the Rules menu reads it back"], null,
  ];
  const first = top ? `${it} already first` : "", last = bottom ? `${it} already last` : "";
  items.push(["top", "Move to top" + n, "Alt+Home", first, top], ["up", "Move up" + n, "Alt+↑", first, top], ["down", "Move down" + n, "Alt+↓", last, bottom], ["bottom", "Move to bottom" + n, "Alt+End", last, bottom], null, ["delete", "Delete" + n, "Del"]);
  hooks.menu(x, y, items, a => act(a));
}
// What the menu, the buttons and the keys do, to the rules selected. A rule's own (rename, test,
// duplicate) are for one rule only.
async function act(what) {
  await flush();
  const t = targets(); if (!t.length) return;
  const rules = t.map(x => x.rule), one = t.length === 1 ? rules[0] : null;
  switch (what) {
    case "rename": if (one) await showRule(false, "name"); else hooks.status("one rule is renamed at a time", { blink: true }); break;
    case "toggle": await switchRules(rules, rules.some(r => !r.on)); break;
    case "on": case "off": await switchRules(rules, what === "on"); break;
    case "run": await runNow(t); break;
    case "test": if (one && await hooks.uncover()) await test(); break;
    case "dup": if (one) await duplicate(one); break;
    case "export": hooks.exportRules(rules.map(r => r.id)); break;
    case "top": case "up": case "down": case "bottom": await arrange(rules.map(r => r.id), what); break;
    case "delete": await removeRules(rules); break;
    case "clear": clearMarks(); break;
  }
}
// Run now: the rules given (as the list has them) on their folders, or, when one of them has
// none, on a folder the user chooses, after saying what they would do. Of several, those that
// cannot run yet are left out, and the question says so.
async function runNow(t) {
  await flush();
  const rules = t.length === 1 ? [t[0].rule] : t.filter(x => !x.problems.length).map(x => x.rule), out = t.length - rules.length;
  if (!rules.length) { hooks.status("none of these rules can run yet", { blink: true }); return; }
  // a rule that cannot run yet says why before any folder is asked for
  if (rules.every(r => r.when.arrive.length) || (t.length === 1 && t[0].problems.length)) { await runOver(rules, out, null); return; }
  hooks.pickFolder(rules.length === 1 ? "Run it on..." : "Run them on...", f => runOver(rules, out, [{ id: f.id, path: f.name, type: R.typeOf(f) }]));
}
// The rules run on folders (refs), or each on its own (refs null).
async function runOver(rules, out, refs) {
  const one = rules.length === 1 ? rules[0] : null;
  const where = refs ? refs.map(nameOf).join(", ") : one ? one.when.arrive.map(nameOf).join(", ") : "their folders", who = one ? `"${noBidi(one.name)}"` : plural(rules.length, "rule");
  const left = out ? `\n\n${plural(out, "selected rule")} cannot run yet and ${out === 1 ? "is" : "are"} left out.` : "";
  hooks.status(`rules: looking at ${where}... (Esc stops)`);
  const r = await run.runNow({ ids: rules.map(x => x.id), refs, confirm: said => hooks.confirm(`Run ${who} on ${where} now?\n\n${one ? "It" : "They"} would ${said}.${left}`) });
  if (r.problem) { hooks.status(r.problem.replace(/^./, c => c.toLowerCase()).replace(/\.$/, ""), { blink: true }); return; }
  if (r.stopped) { hooks.status("rules: stopped; nothing was changed"); return; }
  if (r.cancelled) { hooks.status("rules: nothing was changed"); return; }
  const unchecked = r.skipped?.length ? `; ${plural(r.skipped.length, "message")} could not be checked (${r.skipped[0].why})` : "";
  if (!r.matched) { hooks.status(`rules: no message in ${where} for ${who}${r.truncated ? ` among the newest ${plural(r.checked, "message")}` : ""}${unchecked}`); return; }
  if (!r.said) { await done(null, `rules: ${one ? `${one.name} has` : `${who} have`} nothing to change in ${where}${unchecked}`); return; }
  await done(r.entry, `${one ? one.name : who}: ${r.said}${unchecked}`);
}

// ---------- the editor ----------
const clone = x => structuredClone(x);
const getNode = (rule, path) => path.split(".").reduce((n, k, i) => i === 0 ? n[k] : n?.kids?.[Number(k)], rule);
const parentOf = path => path.split(".").slice(0, -1).join(".");
let typing = null;               // the timer of a typed value not kept yet
let offing = false;              // the change switching a rule off is being kept
// The rule as the editor has it kept: at once for a choice, after TYPING for typed text. A part
// the editor did not change is kept as stored, so a change made meanwhile elsewhere (another tab,
// an undo, an assistant) to another part of the rule stays. The switch is never the editor's: a
// change to what a rule that is on does switches it off, for the user to read it before switching
// it on again.
async function commit(redraw = false) {
  clearTimeout(typing); typing = null;
  const d = st.draft; if (!d) return;
  const stored = st.list.find(y => y.rule.id === d.id)?.rule, base = st.saved ? JSON.parse(st.saved) : null;
  const next = own(d);
  if (stored && base && base.id === d.id && JSON.stringify(stored) !== st.saved)
    for (const k of Object.keys(next)) if (JSON.stringify(next[k]) === JSON.stringify(base[k])) next[k] = stored[k];
  next.on = stored ? stored.on : d.on;
  const off = !!(next.on && stored && R.does(run.check(next).rule) !== R.does(stored));
  if (off) next.on = false;
  const { rule, problems, entry } = await run.save(next, off ? { label: `change rule "${noBidi(stored.name)}" and switch it off` } : {});
  if (entry) hooks.undoable(entry);
  if (off && entry) hooks.status(`${rule.name} switched off: switch it on when it says what you want`);
  const x = st.list.find(y => y.rule.id === rule.id);
  if (x) Object.assign(x, { rule, problems });
  if (st.draft?.id === rule.id) { st.saved = JSON.stringify(rule); st.draft.on = rule.on; }
  const row = st.list.indexOf(x);
  if (row >= 0 && $(`rrow-${row}`)) $(`rrow-${row}`).outerHTML = rowHtml(x, row);
  if (redraw) page(true); else if (x) paintHead(x);
}
// Typed text kept once it rests; in a rule that is on, the first change at once, which switches it off.
function later() {
  clearTimeout(typing); typing = null;
  if (current()?.rule.on && !offing) { offing = true; commit().finally(() => { offing = false; }); return; }
  typing = setTimeout(() => commit(), TYPING);
}
// A typed value not kept yet is kept now (the view is left, another rule is selected).
function flush() { return typing ? commit() : null; }

function page(force = false) {
  const box = $("rule"), x = st.tab === "rules" ? current() : null;
  if (grouped()) { flush(); st.draft = null; st.saved = ""; box.innerHTML = manyHtml(targets()); return; }
  if (!x) {
    st.draft = null; st.saved = "";
    box.innerHTML = `<div class="p-none">${st.list.length ? "Select a rule to see and change it." : "No rules yet. New rule ▾ above the list starts one; right-click a message › Create rule from message starts one for mail like it."}</div>`;
    return;
  }
  const stored = JSON.stringify(x.rule);
  if (!force && st.draft?.id === x.rule.id && stored === st.saved) { paintHead(x); return; }
  // what is being typed (a value, the name) is not drawn over; it is kept with what changed elsewhere
  if (!force && st.draft?.id === x.rule.id && box.contains(document.activeElement) && (typing || document.activeElement.matches("input.ru-name"))) return;
  const keep = focusKey();
  st.draft = clone(x.rule); st.saved = stored;
  if (st.tested?.id !== x.rule.id) st.tested = null;
  box.innerHTML = cardHtml(x) + `<div class="ru-body">${whenHtml(st.draft)}${condsHtml("if")}${condsHtml("unless")}${thenHtml(st.draft)}${testHtml(x)}<div class="ru-sec ru-runs"><h3>Recent runs</h3><div class="ru-runs-list"><i>loading...</i></div></div></div><datalist id="ru-people"></datalist>`;
  paintHead(x);
  box.querySelectorAll("textarea.ru-text").forEach(grow);
  restoreFocus(keep);
  runsHtml(x.rule.id);
}
// What the head of the editor says as the rule changes: its sentence and what keeps it from running.
function paintHead(x) {
  const box = $("rule"), r = st.draft || x.rule, { rule: checked, problems } = run.check(r);
  // conditions typed as text that do not read are not kept: the rule runs as it was last kept
  const unread = [...box.querySelectorAll(".ru-sec[data-sec]")].filter(sec => sec.querySelector(".ru-err:not(.hidden)"))
    .map(sec => ({ where: sec.dataset.sec, text: `${sec.dataset.sec === "if" ? "the conditions" : "the exceptions"} as written do not read, so the rule keeps the ones it had` }));
  const all = [...unread, ...problems];
  const s = box.querySelector(".ru-sentence"); if (s) s.textContent = R.sentence(r, { name: nameOf });
  const p = box.querySelector(".ru-problems");
  const head = problems.length ? "Before it can be switched on:" : "Not kept:";
  if (p) { p.innerHTML = all.length ? `<b>${head}</b> ${all.map(q => esc(q.text)).join("; ")}.` : ""; p.classList.toggle("hidden", !all.length); }
  for (const sec of box.querySelectorAll(".ru-sec[data-sec]")) sec.classList.toggle("bad", all.some(q => q.where === sec.dataset.sec));
  // the switch as the rule is kept: off once a change has switched it off, unavailable while it cannot run
  const sw = box.querySelector(".ru-on");
  if (sw && x && sw.dataset.state !== `${x.rule.on}/${stuckWhy(x)}`) { const had = sw.contains(document.activeElement); sw.outerHTML = onHtml(x); if (had) box.querySelector(".ru-on .rs")?.focus(); }
  const cost = box.querySelector(".ru-cost");
  if (cost) {
    const n = R.needs(r), old = run.onlyOld(checked) ? "New mail is never as old as these conditions ask, so on new mail this rule finds nothing: choose Only when you run it." : "";
    cost.textContent = [old, n.has("body") ? "Reading the text of each message it checks takes one request a message." : n.has("files") ? "Looking at attachments can read each message whole."
      : n.has("headers") ? "Reading each message's headers can take one request a message." : ""].filter(Boolean).join(" ");
  }
}
// The editor's own switch, with the words On or Off.
const onHtml = x => `<span class="ru-on" data-r="toggle" data-state="${esc(`${x.rule.on}/${stuckWhy(x)}`)}" title="${esc(stuckWhy(x) ? `Cannot be switched on: ${stuckWhy(x)}` : `${x.rule.on ? "Switch off" : "Switch on"} (Space)`)}">${switchHtml(x, ' tabindex="0"')}${x.rule.on ? "On" : "Off"}</span>`;
function cardHtml(x) {
  const r = x.rule;
  return `<div class="ru-card"><div class="ru-top"><div class="ru-name" tabindex="0" data-r="rename" title="Rename (F2)">${esc(r.name)}</div>` +
    `${onHtml(x)}</div>` +
    `<div class="ru-sentence"></div><div class="ru-problems hidden" aria-live="polite"></div>` +
    `<div class="p-actions"><button data-r="test" title="List the messages it would act on, changing nothing">Test</button><button data-r="run" title="${runTip([r])}">Run now...</button></div></div>`;
}
// The page of several rules selected: what is most often done with them all (the right-click
// menu has all of it), and their names.
function manyHtml(t) {
  const n = t.length, can = t.filter(x => !x.problems.length).length;
  const off = (no, why) => no ? ` disabled title="${why}"` : "";
  return `<div class="ru-card"><div class="p-name">${plural(n, "rule")} selected</div>` +
    `<div class="p-actions">${t.some(x => !x.rule.on) ? `<button data-r="on"${off(t.every(x => x.rule.on || stuckWhy(x)), "None of the rules that are off can run yet") || ' title="Switch them all on (Space)"'}>Switch on</button>` : ""}` +
      `${t.some(x => x.rule.on) ? `<button data-r="off" title="Switch them all off${t.every(x => x.rule.on) ? " (Space)" : ""}">Switch off</button>` : ""}` +
      `<button data-r="run"${off(!can, n === 1 ? "It cannot run yet" : "None of them can run yet") || ` title="${runTip(t.map(x => x.rule))}${can < n ? ` (${plural(n - can, "rule")} that cannot run yet left out)` : ""}"`}>Run now...</button>` +
      `<span class="sep"></span><button data-r="clear" title="Select no rule (Esc)">Clear selection</button></div>` +
    `<div class="p-chips">${t.slice(0, SHOWN_MAX).map(x => `<span class="chip${x.rule.on && !x.problems.length ? "" : " off"}" title="${esc(R.sentence(x.rule, { name: nameOf }))}"><span>${esc(x.rule.name)}</span><a data-unmark="${attr(x.rule.id)}" title="Take out of the selection">×</a></span>`).join("")}` +
      `${n > SHOWN_MAX ? `<span class="p-rest">and ${(n - SHOWN_MAX).toLocaleString()} more</span>` : ""}</div></div>`;
}
const chips = (refs, key) => refs.map((ref, i) => `<span class="chip"><span>${esc(nameOf(ref))}</span><a data-unfolder="${key}" data-n="${i}" title="Take out">×</a></span>`).join("") + `<a href="#" class="ru-add" data-folder="${key}">+ folder</a>`;
// When: the rule's folders, and whether it acts on their new mail by itself or only when run.
function whenHtml(r) {
  const w = r.when, auto = R.watches(r);
  const choice = (v, on, text) => `<div class="ru-line"><label><input type="radio" name="ru-when" data-k="when" value="${v}"${on ? " checked" : ""}> ${text}</label></div>`;
  return `<div class="ru-sec" data-sec="when" data-path="when"><h3>When</h3>` +
    `<div class="ru-line">In ${w.arrive.length ? "" : '<span class="ru-hint">no folder</span> '}${chips(w.arrive, "arrive")}</div>` +
    choice("arrive", auto, "As new mail arrives") + choice("manual", !auto, `Only when you run it${w.arrive.length ? "" : " (Run now asks for a folder)"}`) + `</div>`;
}

// ---------- conditions ----------
const FIELD_GROUPS = ["People", "Content", "Message"];
function fieldSelect(f) {
  return `<select data-k="f" title="What it looks at">${FIELD_GROUPS.map(g => `<optgroup label="${g}">${Object.entries(R.FIELDS).filter(([, F]) => F.group === g).map(([k, F]) => `<option value="${k}"${k === f ? " selected" : ""}>${F.label}</option>`).join("")}</optgroup>`).join("")}</select>`;
}
// The operators a field takes, each with its negation where it has one.
function opSelect(c) {
  const F = R.FIELDS[c.f], cur = (c.not ? "!" : "") + c.op;
  const opts = ["address", "text", "size", "age", "date"].includes(F.kind) ? F.ops.flatMap(op => [[op, R.OP_WORDS[op][0]], [`!${op}`, R.OP_WORDS[op][1]]])
    : [["is", "is"], ["!is", "is not"]];
  return `<select data-k="op">${opts.map(([v, t]) => `<option value="${v}"${v === cur ? " selected" : ""}>${t}</option>`).join("")}</select>`;
}
const SENDER_LABELS = { people: "someone you have written to", pinned: "a pinned contact", others: "in Others", hidden: "hidden", unknown: "not in Contacts" };
const STATUS_LABELS = { unread: "unread", read: "read", starred: "starred" };
const sizeUnit = v => v && v % 1048576 === 0 ? "MB" : "KB";
const UNIT_MULT = { KB: 1024, MB: 1048576 };
function valueHtml(c) {
  const F = R.FIELDS[c.f], v = c.v;
  const choose = (labels, k = "v") => `<select data-k="${k}">${Object.entries(labels).map(([x, t]) => `<option value="${x}"${x === v ? " selected" : ""}>${t}</option>`).join("")}</select>`;
  switch (F.kind) {
    case "size": { const u = sizeUnit(v); return `<input type="number" data-k="n" min="0" step="any" value="${+(v / UNIT_MULT[u]).toFixed(2)}"> <select data-k="unit">${["KB", "MB"].map(x => `<option${x === u ? " selected" : ""}>${x}</option>`).join("")}</select>`; }
    case "age": return `<input type="number" data-k="n" min="1" value="${v.n}"> <select data-k="unit">${Object.entries({ h: "hours", d: "days", w: "weeks", m: "months", y: "years" }).map(([x, t]) => `<option value="${x}"${x === v.unit ? " selected" : ""}>${t}</option>`).join("")}</select>`;
    case "date": return `<input type="date" data-k="v" value="${attr(v)}">`;
    case "status": return choose(STATUS_LABELS);
    case "sender": return choose(SENDER_LABELS);
    case "folder": return `<button data-pick="cond" title="Choose the folder">${esc(v?.id || v?.path || v?.type ? nameOf(v) : "Choose a folder...")}</button>`;
  }
  const head = c.f === "header" ? `<input data-k="h" class="ru-h" placeholder="Header, as List-Id" value="${attr(c.h || "")}" spellcheck="false"> ` : "";
  if (["exists", "me", "only"].includes(c.op)) return head;
  if (c.op === "re") return `${head}<input data-k="re" class="ru-v" placeholder="regular expression" value="${attr(v?.p || "")}" spellcheck="false"> <label title="Upper and lower case alike"><input type="checkbox" data-k="i"${v?.i ? " checked" : ""}> any case</label>`;
  if (c.op === "in") return `${head}<input data-k="in" class="ru-v" placeholder="one, another, a third" value="${attr((v || []).join(", "))}" spellcheck="false"${F.kind === "address" ? ' list="ru-people"' : ""}>`;
  const hint = c.op === "wild" ? "pattern: * is anything" : c.op === "domain" ? "example.com" : F.kind === "address" ? "name or address" : "text";
  return `${head}<input data-k="v" class="ru-v" placeholder="${hint}" value="${attr(v ?? "")}" spellcheck="false"${F.kind === "address" ? ' list="ru-people" autocomplete="off"' : ""}>`;
}
const condHtml = (c, path) => `<div class="ru-cond" data-path="${path}">${fieldSelect(c.f)} ${opSelect(c)} ${valueHtml(c)}<button class="ru-x" data-x="cond" title="Take this condition out">×</button></div>`;
// Simple's rows: one list of conditions, all or any of them.
function groupHtml(g, path) {
  const pick = g.kids.length > 1 ? `<div class="ru-gh">Match <select data-k="g"><option value="all"${g.g === "all" ? " selected" : ""}>all</option><option value="any"${g.g === "any" ? " selected" : ""}>any</option></select> of these:</div>` : "";
  return `<div class="ru-group" data-path="${path}">${pick}${g.kids.map((k, i) => condHtml(k, `${path}.${i}`)).join("")}<div class="ru-adds"><a href="#" class="ru-add" data-add="cond">+ condition</a></div></div>`;
}
// Conditions as an indented outline in words: what Simple shows of grouped conditions, and what
// Advanced says the text reads as.
const outlineHtml = tree => `<div class="ru-outline">${R.outline(tree, { name: nameOf }).map(l => `<div style="--depth: ${l.depth}">${esc(l.text)}</div>`).join("")}</div>`;
const readsHtml = tree => tree ? `<span class="ru-hint">Reads as:</span>${outlineHtml(tree)}` : "";
function condsHtml(which) {
  const r = st.draft, tree = r[which], advanced = !!r.advanced;
  const title = which === "if" ? `If<span class="seg ru-mode" role="group" aria-label="Conditions as"><button data-mode="simple"${advanced ? "" : ' class="on"'} title="Choose conditions from rows">Simple</button><button data-mode="advanced"${advanced ? ' class="on"' : ""} title="Write the conditions, with groups and all the language has">Advanced</button></span><button class="ru-help" data-help title="The rule language (F1 in the text)">?</button>` : "Except if";
  const head = `<div class="ru-sec" data-sec="${which}" data-path="${which}"><h3>${title}</h3>`;
  if (advanced) {
    return head + `<textarea data-k="text" class="ru-text" rows="2" spellcheck="false" placeholder="${which === "if" ? "from:@github.com subject:build -is:read" : "list:* OR sender:people   (empty: no exception)"}">${esc(R.printText(tree))}</textarea>` +
      `<div class="ru-err hidden" role="alert" title="Show where"></div><div class="ru-reads">${readsHtml(tree)}</div>${which === "if" ? '<div class="ru-cost ru-hint"></div>' : ""}</div>`;
  }
  const none = which === "if" ? `<div class="ru-hint">No condition yet.</div>` : `<div class="ru-hint">No exception.</div>`;
  const rows = !tree ? `${none}<div class="ru-adds"><a href="#" class="ru-add" data-add="cond">+ ${which === "if" ? "condition" : "exception"}</a></div>`
    : R.flat(tree) ? groupHtml(tree, which)
    : `${outlineHtml(tree)}<div class="ru-line ru-hint">These conditions are grouped: Simple shows them but cannot change them. <button data-mode="advanced">Edit in Advanced</button></div>`;
  return head + rows + `${which === "if" ? '<div class="ru-cost ru-hint"></div>' : ""}</div>`;
}
// The value a condition starts with for its field and operator.
function fresh(f, op = R.FIELDS[f].ops[0], was = null) {
  const F = R.FIELDS[f], c = { f, op };
  if (f === "header") c.h = was?.h || "";
  switch (F.kind) {
    case "size": c.v = 1048576; break;
    case "age": c.v = { n: 30, unit: "d" }; break;
    case "date": { const d = new Date(); c.v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; break; }
    case "folder": c.v = null; break;
    case "status": case "sender": c.v = R.VALUES[F.kind][0]; break;
    default: {
      const text = was ? (Array.isArray(was.v) ? was.v.join(", ") : typeof was.v === "object" && was.v ? was.v.p || "" : String(was.v ?? "")) : "";
      if (op === "re") c.v = { p: text, i: true };
      else if (op === "in") c.v = text.split(",").map(s => s.trim()).filter(Boolean);
      else if (!["exists", "me", "only"].includes(op)) c.v = text;
    }
  }
  return c;
}

// ---------- actions ----------
const ACTION_ORDER = ["move", "label", "archive", "delete", "spam", "read", "star", "forward", "reply", "notify"];
function actionHtml(a, i) {
  const pick = `<select data-k="do">${ACTION_ORDER.filter(k => k !== "label" || hooks.labels || a.do === "label").map(k => `<option value="${k}"${k === a.do ? " selected" : ""}>${R.ACTIONS[k].label}</option>`).join("")}</select>`;
  // more: what the action takes on its first line, beside its menu; below: its text, on lines of its own
  let more = "", below = "";
  switch (a.do) {
    case "move": case "label": more = `<button data-pick="act" title="Choose the folder">${esc(a.to ? nameOf(a.to) : "Choose a folder...")}</button>`; break;
    case "read": more = `<select data-k="value"><option value="1"${a.value ? " selected" : ""}>read</option><option value="0"${a.value ? "" : " selected"}>unread</option></select>`; break;
    case "star": more = `<select data-k="value"><option value="1"${a.value ? " selected" : ""}>star</option><option value="0"${a.value ? "" : " selected"}>unstar</option></select>`; break;
    case "forward": more = `<input data-k="to" class="ru-v" placeholder="address, another" value="${attr(a.to.join(", "))}" list="ru-people" spellcheck="false" autocomplete="off"> <label><input type="checkbox" data-k="files"${a.files ? " checked" : ""}> with its attachments</label>`;
      below = `<textarea data-k="note" class="ru-reply" rows="2" placeholder="A note above the forwarded message (optional)">${esc(a.text || "")}</textarea>`; break;
    case "reply": below = `<textarea data-k="reply" class="ru-reply" rows="3" placeholder="Your reply, above the message it answers">${esc(a.text)}</textarea><span class="ru-hint">at most once every <input type="number" data-k="once" min="1" max="365" value="${a.once}"> days to each sender; never to mailing lists, automatic mail or your own</span>`; break;
  }
  return `<div class="ru-act" data-path="then.${i}">${pick} ${more}<button class="ru-x" data-x="act" title="Take this action out">×</button>${below}</div>`;
}
const thenHtml = r => `<div class="ru-sec" data-sec="then" data-path="then"><h3>Then</h3>${r.then.map(actionHtml).join("")}<div class="ru-adds"><a href="#" class="ru-add" data-add="act">+ action</a></div>` +
  `<label class="ru-line"><input type="checkbox" data-k="stop"${r.stop ? " checked" : ""}> Stop running the rules below on a message this rule matches</label></div>`;
const freshAction = d => d === "move" || d === "label" ? { do: d, to: null } : d === "read" || d === "star" ? { do: d, value: true } : d === "forward" ? { do: d, to: [], files: true } : d === "reply" ? { do: d, text: "", once: 4 } : { do: d };

// ---------- test and runs ----------
function testHtml(x) {
  const ref = st.testRef?.id === x.rule.id ? st.testRef.ref : x.rule.when.arrive[0] || { type: "INBOX" };
  const t = st.tested?.id === x.rule.id ? st.tested : null;
  let out = "";
  if (t?.busy) out = "<i>looking...</i>";
  else if (t?.r) {
    const r = t.r;
    if (r.problems?.length) out = `<i>${esc(r.problems[0].text)}.</i>`;
    else {
      const head = `${r.matched.length ? plural(r.matched.length, "message") : "No message"} of the ${r.truncated ? `${plural(r.checked, "newest message")}` : plural(r.checked, "message")} in ${esc(nameOf(ref))} ${r.matched.length === 1 ? "matches" : "match"}${r.stopped ? " (stopped)" : ""}.${r.skipped.length ? ` ${plural(r.skipped.length, "message")} could not be checked: ${esc(r.skipped[0].why)}.` : ""}`;
      out = `<div class="ru-said">${head}</div>` + r.matched.slice(0, 50).map((m, i) => `<div class="p-msg" data-test="${i}" title="${esc(m.headers?.subject || "")}"><span class="subj">${esc(noBidi(m.headers?.subject || "(no subject)"))}</span><span class="fo">${esc(noBidi(m.headers?.from?.[0]?.name || m.headers?.from?.[0]?.email || ""))}</span><span class="dt">${esc(hooks.date(m.headers?.date))}</span></div>`).join("") +
        (r.matched.length > 50 ? `<div class="ru-hint">and ${(r.matched.length - 50).toLocaleString()} more</div>` : "");
    }
  }
  return `<div class="ru-sec ru-test" data-sec="test"><h3>Test</h3><div class="ru-line">Look in <button data-pick="test" title="Choose the folder to test the rule on">${esc(nameOf(ref))}</button> <span class="ru-hint">Test lists what it would act on there; nothing is changed</span></div><div class="ru-found">${out}</div></div>`;
}
async function test() {
  const x = current(); if (!x) return;
  await flush();
  const ref = st.testRef?.id === x.rule.id ? st.testRef.ref : x.rule.when.arrive[0] || { type: "INBOX" };
  st.tested = { id: x.rule.id, busy: true };
  paintTest();
  $("rule").querySelector(".ru-test")?.scrollIntoView({ block: "nearest" });
  const r = await run.test(st.draft || x.rule, { refs: [ref] }).catch(e => ({ problems: [{ text: e.message }], matched: [], skipped: [] }));
  if (st.tested?.id !== x.rule.id) return;
  st.tested = { id: x.rule.id, r };
  paintTest();
}
// The Test section drawn again, the keyboard kept on its folder button.
function paintTest() {
  const x = current(), sec = $("rule").querySelector(".ru-test"); if (!x || !sec) return;
  const had = sec.contains(document.activeElement);
  sec.outerHTML = testHtml(x);
  if (had) $("rule").querySelector('.ru-test [data-pick="test"]')?.focus();
}
async function runsHtml(id) {
  const recs = await run.activity({ rule: id, limit: RUNS });
  const box = $("rule").querySelector(".ru-runs-list"); if (!box || st.cur !== id) return;
  box.innerHTML = recs.length ? recs.map(a => `<div class="p-msg${a.undone ? " undone" : ""}${a.ok === false ? " failed" : ""}" data-run="${attr(a.id || "")}" data-folder="${attr(whereNow(a))}" title="${esc(a.why || new Date(a.at).toLocaleString())}"><span class="subj">${esc(didWords(a))}: ${esc(a.subject || "(no subject)")}</span><span class="fo">${esc(a.from)}</span><span class="dt">${esc(hooks.date(a.at / 1000))}</span></div>`).join("")
    : "<i>It has not acted on any message yet.</i>";
}

// ---------- editor events ----------
// The keyboard back where it was after the editor is drawn again.
function focusKey() { const el = document.activeElement; if (!el || !$("rule").contains(el)) return null; return { path: el.closest("[data-path]")?.dataset.path || "", k: el.dataset.k || el.dataset.r || "" }; }
function restoreFocus(key) {
  if (!key) return;
  const box = $("rule");
  const el = [...box.querySelectorAll("[data-k], [data-r]")].find(e => (e.closest("[data-path]")?.dataset.path || "") === key.path && (e.dataset.k || e.dataset.r) === key.k);
  // what had the keyboard is gone (a row taken out): the first control of its section has it
  const sec = box.querySelector(`.ru-sec[data-path="${CSS.escape(key.path.split(".")[0])}"]`);
  (el || sec?.querySelector("select, input, textarea, button, a[href]"))?.focus();
}
// The rule's editor shown, a message being written put away first, with the keyboard in it.
async function showRule(fill = false, what = "") { if (await hooks.uncover()) editorFocus(fill, what); }
// The keyboard in the editor: on its first control the rule still needs (fill), on its name
// (name), or on its first control.
function editorFocus(fill = false, what = "") {
  const box = $("rule");
  if (what === "name") { startRename(); return; }
  const blank = fill && [...box.querySelectorAll(".ru-v, button[data-pick]")].find(el => el.tagName === "INPUT" ? !el.value.trim() : /^Choose/.test(el.textContent));
  (blank || box.querySelector("[data-k], button"))?.focus();
}
function onEditorClick(e) {
  const t = e.target;
  const b = t.closest("[data-r]"), add = t.closest("[data-add]"), x = t.closest("[data-x]"), pick = t.closest("[data-pick]");
  const folderAdd = t.closest("[data-folder]"), unfolder = t.closest("[data-unfolder]"), found = t.closest("[data-test]"), runRow = t.closest("[data-run]");
  const mode = t.closest("[data-mode]"), help = t.closest("[data-help]"), err = t.closest(".ru-err[data-at]");
  if (b && !b.disabled) { e.preventDefault(); if (b.dataset.r === "rename") startRename(); else act(b.dataset.r); return; }
  if (mode) { e.preventDefault(); setAdvanced(mode.dataset.mode === "advanced"); return; }
  if (help) { e.preventDefault(); grammar(help); return; }
  if (err) { const ta = err.parentElement.querySelector("textarea.ru-text"); ta.focus(); ta.setSelectionRange(Number(err.dataset.at), Number(err.dataset.end)); return; }
  const unmark = t.closest("[data-unmark]");
  if (unmark) { mark(unmark.dataset.unmark, false); return; }
  if (found) { const m = st.tested?.r?.matched?.[Number(found.dataset.test)]; if (m) hooks.goTo(m); return; }
  if (runRow) { if (runRow.dataset.run) hooks.goTo({ id: runRow.dataset.run, folder: { id: runRow.dataset.folder } }); return; }
  const d = st.draft; if (!d) return;
  if (add) {
    e.preventDefault();
    const path = add.closest("[data-path]").dataset.path;
    if (add.dataset.add === "act") d.then.push(freshAction("move"));
    else {
      const node = getNode(d, path), kid = fresh("from");
      if (node?.g) node.kids.push(kid); else d[path] = { g: "all", kids: [kid] };
      if (path === "if" || path === "unless" || path.includes(".")) st.tested = null;
    }
    commit(true); return;
  }
  if (x) {
    e.preventDefault();
    const path = x.closest("[data-path]").dataset.path;
    if (x.dataset.x === "act") d.then.splice(Number(path.split(".")[1]), 1);
    else {
      // a group left with nothing in it goes too, up to the root, which is then no condition
      let at = path;
      do { const parent = getNode(d, parentOf(at)); parent.kids.splice(Number(at.split(".").pop()), 1); at = parentOf(at); } while (at.includes(".") && !getNode(d, at).kids.length);
      if (!getNode(d, path.split(".")[0])?.kids?.length) d[path.split(".")[0]] = null;
      st.tested = null;
    }
    commit(true); return;
  }
  if (unfolder) { e.preventDefault(); d.when[unfolder.dataset.unfolder].splice(Number(unfolder.dataset.n), 1); commit(true); return; }
  if (folderAdd || pick) {
    e.preventDefault();
    const what = folderAdd ? folderAdd.dataset.folder : pick.dataset.pick, path = pick?.closest("[data-path]")?.dataset.path;
    const placeholder = { arrive: R.watches(d) ? "New mail arriving in..." : "A folder it runs on...", act: "Move or label to...", cond: "The folder it is in...", test: "Test it on..." }[what];
    hooks.pickFolder(placeholder, f => {
      const ref = { id: f.id, path: f.name, type: R.typeOf(f) };
      if (what === "test") { st.testRef = { id: d.id, ref }; test(); return; }
      if (what === "arrive") { if (!d.when.arrive.some(r => r.id === f.id)) d.when.arrive.push(ref); }
      else if (what === "act") d.then[Number(path.split(".")[1])].to = ref;
      else getNode(d, path).v = ref;
      commit(true);
    });
  }
}
// Typed text: applied to the editor's copy at once, kept once it rests. A date counts as typed: its
// year, typed a digit at a time, is a date at each digit.
function onEditorInput(e) {
  const el = e.target, k = el.dataset.k; if (!k || !st.draft) return;
  if (el.tagName === "SELECT" || el.type === "checkbox" || el.type === "radio") return;
  if (k === "text") { textInput(el); return; }
  apply(el);
  if (el.list?.id?.startsWith("ru-people")) suggest(el);
  paintHead(current());
  later();
}
// A choice: applied and kept at once, and the editor drawn again for what it changes.
function onEditorChange(e) {
  const el = e.target, k = el.dataset.k; if (!k || !st.draft) return;
  if (!(el.tagName === "SELECT" || el.type === "checkbox" || el.type === "radio")) return;
  if (k === "text") return;
  apply(el);
  commit(true);
}
function apply(el) {
  const d = st.draft, k = el.dataset.k, path = el.closest("[data-path]")?.dataset.path || "", node = path.includes(".") || path === "if" || path === "unless" ? getNode(d, path) : null;
  const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo));
  if (/^(if|unless)(\.|$)/.test(path)) untest();
  switch (k) {
    // when
    // as new mail arrives (in Inbox, when the rule has no folder yet), or only when run
    case "when":
      if (el.value === "manual") { d.when.manual = true; return; }
      delete d.when.manual;
      if (!d.when.arrive.length) d.when.arrive = [{ id: hooks.mine({ type: "INBOX" })?.id || null, path: "Inbox", type: "INBOX" }];
      return;
    case "stop": d.stop = el.checked; return;
    // all or any of Simple's conditions
    case "g": node.g = el.value === "any" ? "any" : "all"; return;
  }
  if (path.startsWith("then.")) {
    const i = Number(path.split(".")[1]), a = d.then[i];
    switch (k) {
      case "do": d.then[i] = freshAction(el.value); return;
      case "value": a.value = el.value === "1"; return;
      case "to": a.to = el.value.split(/[,;]/).map(s => s.trim()).filter(Boolean); return;
      case "files": a.files = el.checked; return;
      case "reply": case "note": a.text = el.value; return;
      case "once": a.once = num(el.value, 1, 365); return;
    }
    return;
  }
  if (!node || node.g) return;
  const c = node, F = R.FIELDS[c.f];
  switch (k) {
    case "f": Object.keys(c).forEach(x => delete c[x]); Object.assign(c, fresh(el.value, undefined, null)); return;
    case "op": {
      const not = el.value.startsWith("!"), op = el.value.replace(/^!/, ""), was = { ...c };
      if (op !== c.op) { const n = fresh(c.f, op, was); Object.keys(c).forEach(x => delete c[x]); Object.assign(c, n); }
      if (not) c.not = true; else delete c.not;
      // keep the keys in the order normalize writes them
      const { f, op: o, not: nt, ...rest } = c; Object.keys(c).forEach(x => delete c[x]); Object.assign(c, { f, op: o, ...(nt ? { not: true } : {}), ...rest });
      return;
    }
    case "v": c.v = el.value; return;
    case "h": c.h = el.value.trim().toLowerCase(); return;
    case "re": c.v = { p: el.value, i: !!c.v?.i }; return;
    case "i": c.v = { p: c.v?.p || "", i: el.checked }; return;
    case "in": c.v = el.value.split(",").map(s => s.trim()).filter(Boolean); return;
    case "n": c.v = F.kind === "size" ? Math.round(Number(el.value || 0) * UNIT_MULT[el.parentElement.querySelector('[data-k="unit"]').value]) : { n: num(el.value, 1, 99999), unit: c.v.unit }; return;
    case "unit": if (F.kind === "size") { const n = Number(el.parentElement.querySelector('[data-k="n"]').value || 0); c.v = Math.round(n * UNIT_MULT[el.value]); } else c.v = { n: c.v.n, unit: el.value }; return;
  }
}
// The conditions as text: kept when they read, and shown as they read; else what does not read is
// said under them, a click on it showing where.
function textInput(el) {
  const which = el.closest("[data-path]").dataset.path, r = R.parseText(el.value), sec = el.parentElement, err = sec.querySelector(".ru-err"), reads = sec.querySelector(".ru-reads");
  untest();
  grow(el);
  // what does not read is not kept: the rule keeps what it has stored, and the editor's copy with it
  if (r.error) {
    err.textContent = `At ${r.error.at + 1}: ${r.error.text}${/[.?!]$/.test(r.error.text) ? "" : "."}`; err.dataset.at = r.error.at; err.dataset.end = r.error.end ?? r.error.at + 1;
    err.classList.remove("hidden"); reads.classList.add("hidden");
    clearTimeout(typing); typing = null; st.draft[which] = clone(current()?.rule[which] ?? null); paintHead(current());
    return;
  }
  err.classList.add("hidden"); reads.classList.remove("hidden");
  reads.innerHTML = readsHtml(r.tree);
  st.draft[which] = r.tree;
  paintHead(current());
  later();
}
// The conditions' box as tall as its text, up to a part of the window.
function grow(el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight + 2, Math.round(innerHeight * 0.4))}px`; }
// Text that reads, written again in the standard form once its box is left.
function tidy(el) {
  const which = el.closest("[data-path]")?.dataset.path;
  if (!st.draft || !which || !el.parentElement.querySelector(".ru-err").classList.contains("hidden")) return;
  const text = R.printText(st.draft[which]);
  if (el.value !== text) { el.value = text; grow(el); }
}
// Simple or Advanced, for this rule alone, kept with it; what is being typed is kept first.
async function setAdvanced(on) {
  if (!st.draft || !!st.draft.advanced === on) return;
  await flush();
  if (!st.draft) return;
  if (on) st.draft.advanced = true; else delete st.draft.advanced;
  await commit(true);
  if (on) $("rule").querySelector("textarea.ru-text")?.focus();
}
// The language's help beside anchor; an example clicked goes into the conditions' text where the
// caret is (into If, in Advanced, when Simple is shown).
function grammar(anchor) {
  hooks.grammar(anchor, async text => {
    let ta = anchor.matches?.("textarea.ru-text") ? anchor : $("rule").querySelector('.ru-sec[data-path="if"] textarea.ru-text');
    if (!ta) { await setAdvanced(true); ta = $("rule").querySelector('.ru-sec[data-path="if"] textarea.ru-text'); if (!ta) return; ta.setSelectionRange(ta.value.length, ta.value.length); }
    const a = ta.selectionStart, b = ta.selectionEnd, pre = ta.value.slice(0, a), post = ta.value.slice(b);
    const put = (pre && !/\s$/.test(pre) ? " " : "") + text + (post && !/^\s/.test(post) ? " " : "");
    ta.value = pre + put + post;
    ta.focus(); ta.setSelectionRange(a + put.length, a + put.length);
    textInput(ta);
  });
}
// A Test's answer is for the conditions it was made with: one changed, it goes.
function untest() { if (st.tested && !st.tested.busy) { st.tested = null; paintTest(); } }
// Addresses from Contacts as they are typed.
let suggesting = 0;
async function suggest(el) {
  const seq = ++suggesting, q = el.value.split(",").pop().trim();
  if (q.length < 2) return;
  const got = await contacts.suggest(q, 8).catch(() => []);
  if (seq !== suggesting) return;
  const list = $(el.getAttribute("list")); if (!list) return;
  const head = el.value.includes(",") ? el.value.slice(0, el.value.lastIndexOf(",") + 1) + " " : "";
  list.innerHTML = got.map(a => `<option value="${attr(head + a.email)}">${esc(a.name || "")}</option>`).join("");
}

// The name becomes a box to type in: Enter or leaving it keeps it, Esc leaves it as it was.
function startRename() {
  const el = $("rule").querySelector(".ru-name"), x = current();
  if (!el || !x || el.tagName === "INPUT") return;
  const box = Object.assign(document.createElement("input"), { className: "ru-name", value: x.rule.name, maxLength: R.MAX.name, spellcheck: false, autocomplete: "off" });
  box.setAttribute("aria-label", "Rule name");
  let over = false;
  const end = async keep => {
    if (over) return; over = true;
    const name = box.value.trim();
    if (keep && name && name !== x.rule.name) {
      const { entry } = await run.save({ ...own(x.rule), name }, { label: `rename rule "${noBidi(x.rule.name)}" to "${noBidi(name)}"` });
      st.draft = null;
      await done(entry, `renamed to ${name}`);
    } else page(true);
  };
  box.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); end(true).then(() => $("list").focus()); }
    else if (e.key === "Escape") { e.preventDefault(); end(false).then(() => $("list").focus()); }
  };
  box.onblur = () => end(true);
  el.replaceWith(box);
  box.focus(); box.select();
}

// ---------- keys ----------
// Esc, a step at a time: out of the editor, then the selection, then Rules itself.
export function escape() {
  if ($("rule").contains(document.activeElement)) { flush(); $("list").focus(); return; }
  if (st.marked.size) { clearMarks(); return; }
  hooks.leave();
}
const move = d => { const n = st.list.length; if (!n) return; select(st.cursor < 0 ? (d > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, st.cursor + d))); };
const MOVE_KEYS = { ArrowUp: "up", ArrowDown: "down", Home: "top", End: "bottom" };
// Keys for the list while it is shown; true when the key was the list's. On a control of the
// editor (a button, a link, the switch, the name) they are not the list's: Enter and Space work
// the control, and the list's own keys do nothing there.
export function onKey(e) {
  if (!st.shown) return false;
  // a menu open over the list (New rule, a rule's own) takes the mouse; the list's keys wait for it to close
  if (!$("ctx").classList.contains("hidden")) return true;
  const el = document.activeElement;
  // Enter on the link to the provider's own filters follows it
  if (e.key === "Enter" && el === $("ru-server")) return true;
  if (el && el !== $("list") && $("rule").contains(el)) {
    const r = el.closest("[data-r]");
    if ((e.key === "Enter" || e.key === " ") && r && el.tagName !== "BUTTON") { e.preventDefault(); if (r.dataset.r === "rename") startRename(); else act(r.dataset.r); return true; }
    return !["z", "Z", "y", "?", "g"].includes(e.key);
  }
  if (st.tab === "activity") return activityKey(e);
  const x = current(), any = targets().length > 0;
  if (e.altKey && MOVE_KEYS[e.key]) { e.preventDefault(); if (any) act(MOVE_KEYS[e.key]); return true; }
  switch (e.key) {
    case "j": case "ArrowDown": e.preventDefault(); move(1); return true;
    case "k": case "ArrowUp": e.preventDefault(); move(-1); return true;
    case "Home": e.preventDefault(); select(0); return true;
    case "End": e.preventDefault(); select(st.list.length - 1); return true;
    case "Enter": case "o": if (!x && !any) return false; e.preventDefault(); showRule(); return true;
    case "x": if (st.cursor >= 0) mark(st.list[st.cursor].rule.id); return true;
    case " ": if (!any) return false; e.preventDefault(); act("toggle"); return true;
    case "F2": if (!any) return false; e.preventDefault(); if (grouped()) hooks.status("one rule is renamed at a time", { blink: true }); else showRule(false, "name"); return true;
    case "#": case "Delete": if (!any) return false; e.preventDefault(); act("delete"); return true;
    case "n": { e.preventDefault(); const r = $("ru-new").getBoundingClientRect(); newMenu(r.left, r.bottom); return true; }
  }
  return false;
}
// Keys in Activity: a cursor over what was done, Enter shows its message.
function activityKey(e) {
  const n = Math.min(st.activity.length, st.limit);
  switch (e.key) {
    case "j": case "ArrowDown": e.preventDefault(); pickAct(st.act + 1); return true;
    case "k": case "ArrowUp": e.preventDefault(); pickAct(st.act < 0 ? n - 1 : st.act - 1); return true;
    case "Home": e.preventDefault(); pickAct(0); return true;
    case "End": e.preventDefault(); pickAct(n - 1); return true;
    case "Enter": case "o": if (st.act < 0) return false; e.preventDefault(); openAct(st.activity[st.act]); return true;
    case "n": { e.preventDefault(); const r = $("ru-new").getBoundingClientRect(); newMenu(r.left, r.bottom); return true; }
  }
  return false;
}
