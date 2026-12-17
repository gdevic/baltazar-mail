// The search box: the people it suggests, and the help for the search and rule language.
import * as contacts from "./contacts.js";
import * as rules from "./rules.js";
import { esc } from "./text.js";
import { $ } from "./state.js";
import { openContacts, searchPerson } from "./views.js";

// ---------- people in the search box ----------
// A name typed in the search box offers the people it could mean in a list under the box (the
// addresses suggested while writing, so none that is hidden). Nothing is highlighted until an
// arrow key moves there, so Enter still searches for what was typed. A pick puts the address in
// the word's place, after from: or to: where the word had one; a word that was all the box held
// shows all mail with the person at once. The last line opens Contacts filtered by the word.
const SUGGEST_MAX = 6;
export let sgSel = -1;
let sgItems = [], sgSeq = 0, sgWord = null;
// What is being typed that could name a person, likeliest first: everything in the box when it is
// only plain words (a name in full), then the word the caret ends, with its from: or to: apart.
// Nothing when the caret is inside a word, or the word is an operator or another field's value.
function searchWords() {
  const box = $("search"), end = box.selectionStart ?? box.value.length;
  if (end !== box.selectionEnd || /^\S/.test(box.value.slice(end))) return [];
  const before = box.value.slice(0, end), all = before.trim(), out = [];
  if (!box.value.slice(end).trim() && /\s/.test(all) && !/[:()"]|(^|\s)(AND|OR|NOT|-\S*)(\s|$)/.test(all))
    out.push({ start: before.length - before.trimStart().length, end, field: "", text: all });
  const m = /(^|[\s(])((?:from|to):)?([^\s:()"-][^\s:()"]+)$/i.exec(before);
  if (m && !/^(AND|OR|NOT)$/.test(m[3])) out.push({ start: m.index + m[1].length, end, field: (m[2] || "").toLowerCase(), text: m[3] });
  return out;
}
export const searchSuggestOpen = () => !$("search-suggest").classList.contains("hidden");
export function hideSearchSuggest() { ++sgSeq; sgItems = []; sgSel = -1; $("search-suggest").classList.add("hidden"); }
async function suggestPeople() {
  const seq = ++sgSeq;
  let w = null, items = [];
  for (w of searchWords()) {
    items = await contacts.suggest(w.text, SUGGEST_MAX);
    if (seq !== sgSeq || document.activeElement !== $("search")) return;
    if (items.length) break;
  }
  if (!items.length) { hideSearchSuggest(); return; }
  if (langHelpOpen()) langHelp();
  sgItems = items; sgSel = -1; sgWord = w; sgSeq = seq;
  const pop = $("search-suggest"), box = $("search-box").getBoundingClientRect();
  pop.innerHTML = items.map((a, i) => `<div data-i="${i}" id="sg-${i}" role="option" title="${esc(w.field ? `${w.field}${a.email}` : `All mail with ${a.name || a.email}`)}"><span>${a.name ? `${esc(a.name)}<i>${esc(a.email)}</i>` : esc(a.email)}</span></div>`).join("") +
    `<div data-i="${items.length}" id="sg-${items.length}" class="sg-all" role="option" title="Open Contacts filtered by this word"><span>Contacts matching “${esc(w.text)}”...</span></div>`;
  pop.style.left = `${box.left}px`; pop.style.top = `${box.bottom + 2}px`; pop.style.width = `${box.width}px`;
  pop.classList.remove("hidden");
}
// Past either end of the list the highlight goes back to what was typed.
export function moveSearchSuggest(d) {
  const n = sgItems.length + 1;
  sgSel = sgSel < 0 ? (d > 0 ? 0 : n - 1) : sgSel + d;
  if (sgSel >= n) sgSel = -1;
  $("search-suggest").querySelectorAll("div").forEach((el, i) => el.classList.toggle("kb", i === sgSel));
  if (sgSel >= 0) $("search").setAttribute("aria-activedescendant", `sg-${sgSel}`); else $("search").removeAttribute("aria-activedescendant");
}
export function pickSearchSuggest(i) {
  const w = sgWord, a = sgItems[i], box = $("search");
  hideSearchSuggest();
  box.removeAttribute("aria-activedescendant");
  if (!w) return;
  if (!a) { openContacts({ filter: w.text }); return; }
  const rest = box.value.slice(w.end).replace(/^\s+/, "");
  if (!w.field && !box.value.slice(0, w.start).trim() && !rest) { searchPerson(a.email); return; }
  const head = box.value.slice(0, w.start) + w.field + a.email + " ";
  box.value = head + rest;
  box.focus(); box.setSelectionRange(head.length, head.length);
}
$("search").addEventListener("input", e => { if (!e.isComposing) suggestPeople(); });
$("search").addEventListener("blur", hideSearchSuggest);
$("search-suggest").onmousedown = e => {
  e.preventDefault();                                       // the box keeps the focus
  const d = e.target.closest("[data-i]"); if (d) pickSearchSuggest(Number(d.dataset.i));
};
window.addEventListener("resize", hideSearchSuggest);

// The language's help, drawn from rules.GUIDE: the search's part of it under the search box
// (where "search"), or all of it, rules' terms too, by a rule's ? (where "rules"). A clicked example
// goes to pick: into the search box, or into the rule's text. where null closes it.
const lang = { pick: null, anchor: null };
export const langHelpOpen = () => !$("lang-help").classList.contains("hidden");
const SEARCH_WHERE = "<b>Where:</b> the chip on the left shows the scope, the open folder and its subfolders (or Starred). A line below the matches tells how many more are in other folders. Click the chip, or press Backspace in the empty box, to switch to all mail; <b>Shift+Enter</b> searches all mail at once.";
function langHelpHtml(where) {
  const forRules = where === "rules", G = rules.GUIDE;
  const words = s => esc(s).replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);
  const body = G.sections.map(s => {
    const rows = s.rows.filter(r => forRules || r.search);
    return rows.length ? `<tr><th colspan="2">${esc(s.title)}</th></tr>` + rows.map(r => `<tr><td>${r.write.map(w => `<code>${esc(w)}</code>`).join(" ")}</td><td>${words(r.means)}</td></tr>`).join("") : "";
  }).join("");
  const notes = (forRules ? G.notes.rules : G.notes.search).map(n => `<p>${words(n)}</p>`).join("");
  return `<div class="lh-title">${forRules ? "The rule language" : "How to search"} <span>${forRules ? "click an example to put it in" : "click an example to try it"}</span></div>` +
    `<table>${body}</table><div class="lh-notes">${forRules ? "" : `<p>${SEARCH_WHERE}</p>`}${notes}</div>`;
}
export function langHelp(where = null, anchor = null, pick = null) {
  const pop = $("lang-help");
  if (!where || (langHelpOpen() && pop.dataset.where === where)) { pop.classList.add("hidden"); $("search-help-btn").classList.remove("on"); lang.pick = lang.anchor = null; return; }
  hideSearchSuggest();
  Object.assign(lang, { pick, anchor });
  pop.dataset.where = where;
  pop.setAttribute("aria-label", where === "rules" ? "The rule language" : "How to search");
  pop.innerHTML = langHelpHtml(where);
  pop.classList.remove("hidden");
  $("search-help-btn").classList.toggle("on", where === "search");
  placeLangHelp();
}
// Under the search box at its right end; for a rule, beside the editor where there is room, else
// under the rule's text, so the text being written stays in sight. Kept inside the window.
function placeLangHelp() {
  const pop = $("lang-help"), a = lang.anchor?.isConnected ? lang.anchor : $("search-box"), r = a.getBoundingClientRect();
  let top = r.bottom + 6, left = r.right - pop.offsetWidth, room = innerHeight - top - 12;
  if (pop.dataset.where === "rules") {
    const text = (a.closest(".ru-sec")?.querySelector("textarea") || a).getBoundingClientRect();
    if (text.left - pop.offsetWidth - 8 >= 12) { left = text.left - pop.offsetWidth - 8; top = r.top - 40; room = innerHeight - 24; }
    else { top = text.bottom + 6; left = r.left - 16; room = innerHeight - top - 12; }
  }
  pop.style.maxHeight = `${Math.max(200, room)}px`;
  pop.style.left = `${Math.max(12, Math.min(left, innerWidth - pop.offsetWidth - 12))}px`;
  pop.style.top = `${Math.max(12, Math.min(top, innerHeight - pop.offsetHeight - 12))}px`;
}
$("search-help-btn").onmousedown = e => e.preventDefault();   // keep focus where it is
$("search-help-btn").onclick = () => langHelp("search", $("search-box"), text => { $("search").value = text; $("search").focus(); });
$("lang-help").onmousedown = e => { if (e.target.closest("td:first-child code")) e.preventDefault(); };   // the box being written in keeps the caret
$("lang-help").onclick = e => { const code = e.target.closest("td:first-child code"); if (code) lang.pick?.(code.textContent); };
// a click outside closes it, but not one in what it helps write
document.addEventListener("mousedown", e => { if (langHelpOpen() && !e.target.closest("#lang-help, #search-help-btn, #search-box, [data-help], textarea.ru-text")) langHelp(); });
window.addEventListener("resize", () => { if (langHelpOpen()) placeLangHelp(); });
