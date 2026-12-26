// Settings and the layout: the page's look (applyLayout), the Settings box, the splitters, staying
// awake, and the update check.
import * as api from "./api.js";
import { THEMES, applyTheme, clampContrast } from "./themes.js";
import * as compose from "./compose.js";
import * as contacts from "./contacts.js";
import * as rulerun from "./rulerun.js";
import * as update from "./update.js";
import { rich, copyRow } from "./guide.js";
import * as awake from "./awake.js";
import * as symbols from "./symbols.js";
import { $, DEFAULTS, TAB, saveSettings, settings, state } from "./state.js";
import { clearNotice, handleError, notify, status } from "./notices.js";
import { holding } from "./signin.js";
import { renderFolders } from "./folders.js";
import { currentBody, darkApp, messageScale, relinkBody, showBody,
  syncDarkButton } from "./reader.js";
import { pendingSends } from "./writing.js";
import { CONTACTS_AFTER, contactsBuilt, rebuildContacts, renderContactsRow, startPolling,
  stopContacts } from "./checks.js";
import { keepInMailbox, keeper, syncKeepBox } from "./transfer.js";

// Only what the other tab changed is taken: a change made here and not yet stored stays.
chrome.storage.onChanged?.addListener((changes, area) => {
  const c = area === "local" && changes.settings;
  if (!c || changes.settingsBy?.newValue?.startsWith(TAB)) return;
  const was = c.oldValue || {}, now = c.newValue || {};
  const keys = Object.keys(DEFAULTS).filter(k => JSON.stringify(was[k]) !== JSON.stringify(now[k]));
  if (!keys.length) return;
  for (const k of keys) settings[k] = k in now ? now[k] : DEFAULTS[k];
  for (const sel of ["darkTheme", "lightTheme"]) if (!THEMES[settings[sel]]) settings[sel] = DEFAULTS[sel];
  takeUpSettings(keys);
});

const systemDark = matchMedia("(prefers-color-scheme: dark)");

// The lists whose first text column has a divider to drag (wireDivider). rows: the list's element;
// row, cell: the selectors of a row and of the cell the divider ends; key: the setting of the
// cell's width in the layout with the preview beside the list (key + "Stacked" in the one with the
// preview under it); prop: the CSS property the width goes in; min: the least width of the cell.
// Widths are kept as they are at the normal text size, so that they grow with the text as the rows
// do. A width never dragged is null, and its column is then as wide as the style sheet makes it,
// which also says how wide a dragged one may be in the room its list has.
const DIVIDERS = [
  { rows: "rows", row: ".row", cell: ".fr", key: "fromW", prop: "--from-w", min: 40 },
  { rows: "p-rows", row: ".prow", cell: ".pn", key: "nameW", prop: "--name-w", min: 60 },
  { rows: "ru-rows", row: ".rrow", cell: ".rn", key: "ruleW", prop: "--rule-w", min: 60 },
];

// Visual settings only; the poll timer is managed separately so drags don't restart it.
export function applyLayout() {
  const mode = settings.theme === "system" ? (systemDark.matches ? "dark" : "light") : settings.theme;
  const wasDark = document.documentElement.dataset.theme === "dark";
  applyTheme(mode === "dark" ? settings.darkTheme : settings.lightTheme, settings.contrast);
  syncDarkButton();
  if (wasDark !== darkApp() && currentBody && state.openId) showBody();
  const r = document.documentElement.style;
  // Saved pane sizes are kept, but shown no wider than the window allows: the reader keeps 300 px.
  const room = Math.max(0, innerWidth - 10);
  const folderW = Math.max(120, Math.min(settings.folderW, Math.round(room * 0.3)));
  // Three columns need 360 px for the list (at the normal text size) beside the reader's 300. A
  // window with less room puts the messages above the preview; the layout setting stays as it is.
  const beside = room - folderW - 300;
  const stacked = settings.layout === "horizontal" || beside < 360 * settings.textPct / 100;
  $("app").classList.toggle("horizontal", stacked);
  const listW = stacked ? settings.listW : Math.max(200, Math.min(settings.listW, beside));
  r.setProperty("--folder-w", folderW + "px");
  r.setProperty("--list-w", listW + "px");
  r.setProperty("--list-h", settings.listH + "%");
  // Text size, as a percentage of the 13px design size, scales every text in the interface
  // together. Row height is relative to the text: 100% is 1.7 lines of it (22 px at normal
  // size), and the 80% minimum still fits the 1.35 line height, at every text size.
  const fs = 13 * settings.textPct / 100;
  r.setProperty("--fs", fs + "px");
  r.setProperty("--row-h", Math.round(fs * 1.7 * settings.rowPct / 100) + "px");
  // The dragged width of each list's column, for the layout shown (DIVIDERS).
  const fu = settings.textPct / 100;
  for (const d of DIVIDERS) {
    const w = Number(settings[d.key + (stacked ? "Stacked" : "")]);
    if (w > 0) r.setProperty(d.prop, Math.round(w * fu) + "px"); else r.removeProperty(d.prop);
  }
  // A divider's line is one pixel of the screen thicker than a 1 px line is at this text size,
  // which is drawn in whole pixels of the screen, rounded down. The quarter of a pixel is there so
  // that the browser, which rounds a border down the same way, arrives at that count.
  const dpr = devicePixelRatio || 1;
  r.setProperty("--col-line", (Math.max(1, Math.floor(fu * dpr)) + 1.25) / dpr + "px");
  // The recent messages on a contact's page have a zoom of their own on top of the text size
  // (zoomContact); the page's heading keeps the size of the rest of the interface
  $("person").style.setProperty("--p-fu", fs * settings.contactZoom / 100 / 13 + "px");
}

export function syncSettingsForm() {
  $("darkTheme").value = settings.darkTheme;
  $("lightTheme").value = settings.lightTheme;
  $("contrast").value = settings.contrast;
  $("contrast-n").textContent = settings.contrast;
  for (const el of document.querySelectorAll("#settings input[type=radio]")) el.checked = settings[el.name] === el.value;
  $("poll").value = settings.pollSec;
  $("awake").checked = settings.awake;
  $("density").value = settings.rowPct;
  $("textpct").value = settings.textPct;
  $("markread").value = settings.markReadSec == null ? "" : settings.markReadSec;
  $("undosend").value = settings.undoSendSec;
  if (!$("composeFont").options.length) compose.fillFonts($("composeFont"));
  // a font saved as a bare name (or an older list) shows as its entry
  $("composeFont").value = compose.fontEntry(settings.composeFont)?.[1] || compose.DEFAULT_FONT; $("composeSize").value = String(settings.composeSize);
  // the line being typed in is left as it is
  if (document.activeElement !== $("font-sample")) $("font-sample").value = settings.fontSample || $("font-sample").placeholder;
  showFontSample();
}
// The line of a message under the default font and size, in them, with the line height of the
// editor. It is the user's to type over: what they type is kept (fontSample), and a line left
// empty is the built-in one (the placeholder) again.
function showFontSample() { $("font-sample").style.font = `${$("composeSize").value}px/1.45 ${$("composeFont").value}`; }

function applySettings() { applyLayout(); syncSettingsForm(); startPolling(); }
// The settings another tab changed (keys), shown here as the same change made here shows.
function takeUpSettings(keys) {
  const has = k => keys.includes(k);
  if (has("expanded") || has("sections")) { state.expanded = new Set(settings.expanded); if (state.folders.length) renderFolders(); }
  applyLayout(); syncSettingsForm();
  if (has("pollSec")) startPolling();
  if (has("awake")) { applyAwake(); if (!$("settings").classList.contains("hidden")) renderAwake(); }
  if (has("messageZoom")) {
    if (compose.isOpen()) compose.applyZoom();
    const html = $("r-body").contentDocument?.documentElement;
    if (html) html.style.zoom = messageScale();
  }
  if (has("links")) relinkBody();
  else if ((has("readerOriginal") || has("textPct")) && currentBody && state.openId) showBody();
}
systemDark.addEventListener("change", () => { if (settings.theme === "system") applyLayout(); });
// before what places itself against the layout (the search language's help, searchbox.js)
window.addEventListener("resize", () => applyLayout());

// ---------- theme / settings ----------
export function toggleTheme() {
  const wasSystem = settings.theme === "system";
  settings.theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  applySettings(); saveSettings();
  status(`${settings.theme} theme${wasSystem ? "; Follow system is off (Settings turns it back on)" : ""}`);
}

export function openSettings(show) {
  $("settings").classList.toggle("hidden", !show);
  if (show) { showAwakeSteps(false); renderAwake(); renderContactsRow(); syncKeepBox(); }
}

export function wireSettings() {
  for (const [sel, dark] of [["darkTheme", true], ["lightTheme", false]]) {
    const el = $(sel);
    el.innerHTML = Object.entries(THEMES).filter(([, t]) => t.dark === dark).map(([id, t]) => `<option value="${id}">${t.name}</option>`).join("");
    el.onchange = () => { settings[sel] = el.value; applySettings(); saveSettings(); };
  }
  // The palette follows the slider while it moves; the setting is saved when it is let go.
  $("contrast").oninput = () => {
    settings.contrast = clampContrast($("contrast").value);
    $("contrast-n").textContent = settings.contrast;
    applyLayout();
  };
  $("contrast").onchange = () => { settings.contrast = clampContrast($("contrast").value); applySettings(); saveSettings(); };
  for (const el of document.querySelectorAll("#settings input[type=radio]"))
    el.onchange = () => { settings[el.name] = el.value; applySettings(); saveSettings(); if (el.name === "links") relinkBody(); };
  $("poll").onchange = () => { settings.pollSec = Math.max(5, Number($("poll").value) || 20); applySettings(); saveSettings(); };
  $("awake").onchange = () => { settings.awake = $("awake").checked; applyAwake(); saveSettings(); renderAwake(); };
  $("awake-how").onclick = () => showAwakeSteps($("awake-steps").classList.contains("hidden"));
  $("keep-rules").onchange = () => keepInMailbox($("keep-rules").checked);
  $("ct-rebuild").onclick = () => contactsBuilt ? rebuildContacts() : stopContacts();
  $("composeFont").onchange = () => { settings.composeFont = $("composeFont").value; saveSettings(); showFontSample(); };
  $("composeSize").onchange = () => { settings.composeSize = Number($("composeSize").value) || 13; saveSettings(); showFontSample(); };
  const sample = $("font-sample");
  sample.oninput = () => { settings.fontSample = sample.value.trim() && sample.value !== sample.placeholder ? sample.value : ""; saveSettings(); };
  sample.onblur = () => { if (!sample.value.trim()) sample.value = sample.placeholder; };
  // pasted lines join into one, a space between them, cut to the room the length limit leaves;
  // inserted as typing is, so Ctrl+Z takes the paste back
  sample.onpaste = e => {
    e.preventDefault();
    const room = sample.maxLength - sample.value.length + (sample.selectionEnd - sample.selectionStart);
    const text = e.clipboardData.getData("text/plain").replace(/\s+/g, " ").slice(0, Math.max(0, room));
    if (text) document.execCommand("insertText", false, text);
  };
  $("undosend").onchange = () => { settings.undoSendSec = Math.min(60, Math.max(0, Number($("undosend").value) || 0)); saveSettings(); };
  $("markread").onchange = () => { const v = $("markread").value.trim(); settings.markReadSec = v === "" ? null : Math.max(0, Number(v) || 0); saveSettings(); };
  $("textpct").onchange = () => {
    settings.textPct = Math.min(150, Math.max(85, Math.round((Number($("textpct").value) || 100) / 5) * 5));
    applySettings(); saveSettings();
    if (currentBody && state.openId) showBody();
  };
  $("density").onchange = () => { settings.rowPct = Math.min(150, Math.max(80, Math.round((Number($("density").value) || 100) / 5) * 5)); applySettings(); saveSettings(); };
  $("settings-close").onclick = () => openSettings(false);
  // A provider the extension signs in to itself (Gmail) can be signed out of here, after a
  // confirmation, since it withdraws the permission at Google. The address book, the symbols learned
  // from the mail and the Keep in mailbox switch go with the sign-in (its draft stays, for the other
  // computers), and the page loads afresh, so nothing of the mailbox stays in memory; the sign-in
  // panel then asks again.
  if (api.signOut) {
    $("signout").classList.remove("hidden");
    $("signout").onclick = async () => {
      if (pendingSends.length) { openSettings(false); status("not signed out: a message is still waiting to be sent", { blink: true }); return; }
      if (!confirm(`Sign out of ${$("account").textContent || "this account"}? The extension's access to the account is withdrawn at Google and its Contacts are cleared.`)) return;
      openSettings(false);
      if (!(await compose.close(true))) return;
      try { await api.signOut(); } catch (e) { handleError(e, "sign out"); return; }
      await contacts.clear().catch(() => {});
      await rulerun.clear();
      await keeper.forget();
      await symbols.forget();
      await chrome.storage.local.remove(CONTACTS_AFTER).catch(() => {});
      location.reload();
    };
  }
  $("settings").onclick = e => { if (e.target.id === "settings") openSettings(false); };
  $("gear").onclick = () => openSettings($("settings").classList.contains("hidden"));
}

// ---------- splitters ----------
export function wireSplitters() {
  const drag = (el, onMove) => {
    el.onmousedown = e => {
      e.preventDefault();
      el.classList.add("drag"); document.body.classList.add("dragging");
      const move = ev => { onMove(ev); applyLayout(); };
      const up = () => { el.classList.remove("drag"); document.body.classList.remove("dragging");
        document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); saveSettings(); };
      document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
    };
  };
  const app = $("app");
  drag($("split1"), ev => { settings.folderW = Math.max(120, Math.min(600, ev.clientX)); });
  drag($("split2"), ev => {
    if (app.classList.contains("horizontal")) {
      const top = $("top").getBoundingClientRect().bottom;
      settings.listH = Math.max(15, Math.min(85, Math.round((ev.clientY - top) / app.clientHeight * 100)));
    } else {
      settings.listW = Math.max(200, Math.min(app.clientWidth - settings.folderW - 300, ev.clientX - settings.folderW - 5));
    }
  });
  for (const d of DIVIDERS) wireDivider(d);
}

// The divider of a list's column (d of DIVIDERS) shows nothing of its own: over the gap between the
// cell and the one after it in a row (and 1 px to each side) the mouse is a column resizer, and a
// drag from there sets the cell's width for the layout shown. A press that does not move 3 px stays
// the click it is anywhere else on the row, and a double click there gives a dragged column the
// width of one never dragged again. A line marks the divider down the rows once the mouse has
// rested on it for half a second, so that a mouse only crossing it draws none, and during the drag.
// Half a second is how long Chromium waits before it shows a tooltip, which a page cannot read.
function wireDivider(d) {
  const rows = $(d.rows);
  let rest = 0, resizing = false;
  const key = () => d.key + ($("app").classList.contains("horizontal") ? "Stacked" : "");
  // the cell of the row under the mouse, when the mouse is on the gap between it and the one after it
  const atEdge = e => {
    const cell = e.target.closest?.(d.row)?.querySelector(d.cell), next = cell?.nextElementSibling;
    return (next && e.clientX >= cell.getBoundingClientRect().right - 1 && e.clientX <= next.getBoundingClientRect().left + 1) ? cell : null;
  };
  const hover = on => {
    if (on === rows.classList.contains("col-edge")) return;
    rows.classList.toggle("col-edge", on);
    clearTimeout(rest);
    if (on) rest = setTimeout(() => rows.classList.add("col-line"), 500); else rows.classList.remove("col-line");
  };
  rows.addEventListener("mousemove", e => { if (!resizing) hover(!!atEdge(e)); });
  rows.addEventListener("mouseleave", () => { if (!resizing) hover(false); });
  rows.addEventListener("mousedown", e => {
    const cell = e.button === 0 ? atEdge(e) : null;
    if (!cell) return;
    // neither a drag of the row nor selected text; the list takes the focus as for any press on a row
    e.preventDefault();
    rows.closest("[tabindex]")?.focus({ preventScroll: true });
    document.body.classList.add("dragging");
    // The cell is at least min wide, or as narrow as it is now. How far it grows is the style
    // sheet's to say, so what is kept in the end is the width the cell then has, and nothing new
    // when that is the width it began with.
    const k = key(), before = settings[k], fu = settings.textPct / 100, was = cell.getBoundingClientRect().width, least = Math.min(was, d.min * fu);
    const move = ev => {
      if (!ev.buttons) return up(ev);          // released where no mouseup came from
      if (!resizing && Math.abs(ev.clientX - e.clientX) < 3) return;
      if (!resizing) { resizing = true; clearTimeout(rest); rows.classList.add("col-edge", "col-line"); document.body.classList.add("col-resizing"); }
      settings[k] = Math.max(1, Math.round(Math.max(least, was + ev.clientX - e.clientX) / fu));
      applyLayout();
    };
    const up = ev => {
      document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
      document.body.classList.remove("dragging", "col-resizing");
      if (!resizing) return;
      resizing = false;
      const now = (cell.isConnected ? cell : rows.querySelector(`${d.row} ${d.cell}`))?.getBoundingClientRect().width ?? was;
      settings[k] = Math.round(now) === Math.round(was) ? before : Math.max(1, Math.round(now / fu));
      applyLayout();
      hover(!!atEdge(ev));
      if (settings[k] !== before) saveSettings();
      // neither the click that ends the drag nor a double click it completes is one on the row under the mouse
      const eat = c => { c.stopPropagation(); c.preventDefault(); };
      addEventListener("click", eat, true); addEventListener("dblclick", eat, true);
      setTimeout(() => { removeEventListener("click", eat, true); removeEventListener("dblclick", eat, true); });
    };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
  // A double click on the divider of a dragged column, before the list's own double click on the
  // row: the column is never dragged again. On one never dragged, the double click is the row's.
  rows.addEventListener("dblclick", e => {
    const k = key();
    if (settings[k] == null || !atEdge(e)) return;
    e.stopPropagation(); e.preventDefault();
    settings[k] = null;
    applyLayout(); saveSettings();
    hover(!!atEdge(e));
  }, true);
}

// ---------- staying awake ----------
// While signed in, the tab holds the lock that keeps a browser from putting it to sleep
// (ext/awake.js), unless Settings says otherwise. A sleep that happens all the same is recorded
// for Settings to tell; the first long one of a tab that was to stay awake is also told in a
// notice, once, with the way to the browser's own setting, which Settings always offers.
export function applyAwake() { if (settings.awake && state.signedIn) awake.hold(); else awake.release(); }
awake.watch(async (start, length) => {
  if (!state.signedIn) return;
  const wasHeld = awake.held();
  await awake.note(start, length, wasHeld).catch(() => {});
  if (!$("settings").classList.contains("hidden")) renderAwake();
  if (wasHeld && length >= awake.LONG && await awake.noteOnce().catch(() => false))
    notify(awake.wakeNote(length), { info: true, key: "sleep", action: { label: "What to do", run: async () => { clearNotice("sleep"); openSettings(true); await renderAwake(); showAwakeSteps(true); } } });
});
async function renderAwake() {
  const r = awake.report(await awake.sleeps().catch(() => []), { now: Date.now(), on: settings.awake });
  $("awake-status").textContent = r.text;
}
// The browser's own list of pages it keeps awake: this copy's address to add, and where. A page of
// the browser's settings cannot be linked to, so its button opens it in a tab.
function showAwakeSteps(show) {
  const box = $("awake-steps");
  $("awake-how").setAttribute("aria-expanded", String(show));
  $("awake-how").textContent = show ? "Hide" : "Show";
  box.classList.toggle("hidden", !show);
  if (!show) return;
  const s = awake.steps(awake.browser(), chrome.runtime.id);
  const list = holding("ol", ...s.lines.map(t => holding("li", rich(t))));
  list.className = "g-lines";
  const open = s.open && Object.assign(document.createElement("button"), { type: "button", id: "awake-open", textContent: s.open.label,
    onclick: () => chrome.tabs.create({ url: s.open.url }).catch(() => status(`open ${s.open.url} from the address bar`, { blink: true })) });
  box.replaceChildren(holding("p", s.lead), copyRow(s.copy), list, ...(open ? [holding("p", open)] : []));
  box.scrollIntoView({ block: "nearest" });
}

// The installed version heads Settings. When GitHub has a newer release, a pill left of the gear
// opens its download page, whose notes say how to update; a note right under the version, where a
// small screen shows it without scrolling, says the same and why GitHub is asked.
export async function checkUpdate() {
  const have = chrome.runtime.getManifest().version, note = $("update-note"), mark = $("update-mark");
  $("app-number").textContent = have;
  $("app-repo").href = update.REPO;
  if (!await loadedFromZip()) return;
  const v = await update.latest().catch(() => null);
  const avail = !!v && update.newer(v, have);
  mark.classList.toggle("hidden", !avail);
  note.classList.toggle("hidden", !avail);
  if (!avail) return;
  Object.assign(mark, { href: update.RELEASES, textContent: `Update ${v}`, title: `Version ${v} is available: open its download page on GitHub` });
  const a = Object.assign(document.createElement("a"), { href: update.RELEASES, target: "_blank", rel: "noopener", textContent: "Download it from GitHub" });
  note.replaceChildren(`Version ${v} is available. `, a, ". Checked daily with GitHub; no data about you is sent.");
}

// A release ZIP is loaded with "Load unpacked" and never updates itself, so only then is GitHub
// asked. A store install is updated by the browser and contacts nothing but the mail service.
async function loadedFromZip() {
  try { return (await chrome.management.getSelf()).installType === "development"; } catch { return false; }
}
