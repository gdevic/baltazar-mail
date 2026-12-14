import * as api from "./api.js";
import { remember, rememberUntil } from "./cache.js";
import { THEMES, applyTheme, clampContrast } from "./themes.js";
import * as compose from "./compose.js";
import * as contacts from "./contacts.js";
import * as viewer from "./viewer.js";
import * as files from "./files.js";
import * as people from "./people.js";
import * as rules from "./rules.js";
import * as rulerun from "./rulerun.js";
import * as ruleview from "./ruleview.js";
import * as contactsFile from "./contactsfile.js";
import { parse, check, nativeQuery, evaluate, describe, CAP } from "./query.js";
import * as update from "./update.js";
import { darkenHtml, PAGE as DARK } from "./darken.js";
import { attr, esc, inertHtml, noBidi, plural } from "./text.js";
import { cleanLink } from "./links.js";
import { isTracker } from "./pixels.js";
import * as history from "./history.js";
import { arrange } from "./thread.js";
import { drawGuide, drawHelp, focusStep, rich, pageLink, copyRow, copyText } from "./guide.js";
import * as awake from "./awake.js";
import * as symbols from "./symbols.js";
import * as kept from "./kept.js";
import * as keptbox from "./keptbox.js";

const $ = id => document.getElementById(id);
// The name the page shows: the adapter's title where it gives one, otherwise the extension's name
// as its manifest gives it, since this client serves more than one extension.
const APP = api.PROVIDER.title || chrome.runtime.getManifest().name || "Baltazar Mail";
const SYSTEM_ORDER = ["INBOX", "DRAFT", "SENT", "ARCHIVE", "BULK", "TRASH"];
const PAGE = 100;
const DRAG_TYPE = "application/x-baltazar-mail-ids";

// ---------- settings ----------
const DEFAULTS = { layout: "vertical", theme: "light", darkTheme: "dark", lightTheme: "light", contrast: 0, pollSec: 20, awake: true, markReadSec: 2, undoSendSec: 10, composeHtml: true, composeFont: compose.DEFAULT_FONT, composeSize: 13, fontSample: "", scaledImages: "full", images: "safe", links: "asis", readerOriginal: false, messageZoom: 100, contactZoom: 100, textPct: 100, rowPct: 100, folderW: 230, listW: 460, listH: 40, expanded: [] };
let settings = { ...DEFAULTS };

async function loadSettings() {
  const stored = (await chrome.storage.local.get("settings")).settings || {};
  settings = { ...DEFAULTS, ...stored };
  // Row height used to be pixels at the normal text size (22 px is 100%).
  if (stored.rowH && stored.rowPct == null) settings.rowPct = Math.min(150, Math.max(80, Math.round(stored.rowH / 22 * 20) * 5));
  delete settings.rowH;
  // A palette that is gone (renamed or dropped in an update) falls back to the default.
  for (const sel of ["darkTheme", "lightTheme"]) if (!THEMES[settings[sel]]) settings[sel] = DEFAULTS[sel];
  state.expanded = new Set(settings.expanded);
}

// Settings belong to the extension, not to one tab: what another open mail tab stores is taken
// up here at once (takeUpSettings), so no tab goes on with, or writes back, a copy older than
// what is stored. Each write names its tab, which passes over its own write coming back.
const TAB = crypto.randomUUID();
let saveTimer = null, writes = 0;
function saveSettings() {
  settings.expanded = [...state.expanded];
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.local.set({ settings, settingsBy: `${TAB} ${++writes}` }), 150);
}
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

// Visual settings only; the poll timer is managed separately so drags don't restart it.
function applyLayout() {
  const mode = settings.theme === "system" ? (systemDark.matches ? "dark" : "light") : settings.theme;
  const wasDark = document.documentElement.dataset.theme === "dark";
  applyTheme(mode === "dark" ? settings.darkTheme : settings.lightTheme, settings.contrast);
  syncDarkButton();
  if (wasDark !== darkApp() && currentBody && state.openId) showBody();
  $("app").classList.toggle("horizontal", settings.layout === "horizontal");
  const r = document.documentElement.style;
  // Saved pane sizes are kept, but shown no wider than the window allows: the reader keeps 300 px.
  const room = Math.max(0, innerWidth - 10);
  const folderW = Math.max(120, Math.min(settings.folderW, Math.round(room * 0.3)));
  const listW = settings.layout === "horizontal" ? settings.listW : Math.max(200, Math.min(settings.listW, room - folderW - 300));
  r.setProperty("--folder-w", folderW + "px");
  r.setProperty("--list-w", listW + "px");
  r.setProperty("--list-h", settings.listH + "%");
  // Text size, as a percentage of the 13px design size, scales every text in the interface
  // together. Row height is relative to the text: 100% is 1.7 lines of it (22 px at normal
  // size), and the 80% minimum still fits the 1.35 line height, at every text size.
  const fs = 13 * settings.textPct / 100;
  r.setProperty("--fs", fs + "px");
  r.setProperty("--row-h", Math.round(fs * 1.7 * settings.rowPct / 100) + "px");
  // The recent messages on a contact's page have a zoom of their own on top of the text size
  // (zoomContact); the page's heading keeps the size of the rest of the interface
  $("person").style.setProperty("--p-fu", fs * settings.contactZoom / 100 / 13 + "px");
}

function syncSettingsForm() {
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
  if (has("expanded")) { state.expanded = new Set(settings.expanded); if (state.folders.length) renderFolders(); }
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

// ---------- state ----------
const state = {
  folders: [], byId: new Map(), expanded: new Set(),
  view: { kind: "folder", folderId: null, term: "" },
  messages: [], more: false, selected: -1, openId: null, elseN: 0, loading: false,
  marked: new Set(), anchor: -1,
  modseq: new Map(), polling: null, kbFolder: -1, listToken: 0, signedIn: false,
};

// ---------- helpers ----------
let saidAt = 0;                  // when the status line last said something (ms)
// The status line says msg. The caller knows what kind of thing it is saying, and says so. blink:
// what the user asked for cannot be done, which is easily missed down there, so the words blink
// three times in inverse, as #st-wait does, and then read as anything else said. ms: the time the
// request behind msg took, shown at the line's end.
const status = (msg, { blink = false, ms = null } = {}) => {
  const el = $("st-msg");
  if (msg) saidAt = Date.now();
  el.textContent = msg;
  el.classList.remove("blink");
  // the width read in between has a blink that follows another start from its beginning
  if (blink) { void el.offsetWidth; el.classList.add("blink"); }
  if (ms != null) $("st-lat").textContent = `${ms} ms`;
};
// A running count (the Contacts build, a step a second for minutes) takes the status line only
// once what it last said has been there long enough to read, and does not count as said itself.
// A cleared line has nothing to read, so the count takes it at once.
const SAID_FOR = 4000;
const statusQuietly = msg => { if (Date.now() - saidAt >= SAID_FOR) $("st-msg").textContent = msg; };
// What the mail service is waited for. The adapter tells what holds its requests up (api.activity:
// a sign-in being renewed, the service's limit on requests, an answer that is late), and the
// status bar says it beside the status line for as long as it lasts, with the seconds left where
// the end is known and the seconds passed where not. A wait too short to read (under WAIT_SAID,
// with less than that left) is not said. waitNote(true) says any wait there is, for an action
// that could not start because of one.
const WAIT_SAID = 1000;
function waitNote(any = false) {
  const w = api.activity?.waiting(), now = Date.now();
  if (!w || (!any && now - w.since < WAIT_SAID && w.until - now < WAIT_SAID)) return "";
  return w.until ? `${w.text}, ${Math.max(1, Math.ceil((w.until - now) / 1000))} s more` : `${w.text} (${Math.round((now - w.since) / 1000)} s)`;
}
let waitTicker = 0;
function showWait() {
  const note = waitNote(), el = $("st-wait");
  if (el.textContent !== note) el.textContent = note;
  el.classList.toggle("hidden", !note);
  if (api.activity?.waiting()) waitTicker ||= setInterval(showWait, 500);
  else { clearInterval(waitTicker); waitTicker = 0; }
}
api.activity?.watch(showWait);
// The time at the right of the status bar is the last request's. A click copies what the adapter
// kept of this session's requests and waits (when, how long, how each ended, what it was, with no
// message, address or subject in it), under the version and the browser, to tell what was slow.
// The quota of a provider that has one (Gmail's units a minute): what the last minute's calls cost,
// of what the provider allows, refreshed every second since the minute slides; amber as the app
// nears the pace it keeps under the limit, red while the provider refuses until its minute is over.
if (api.usage) {
  const el = $("st-quota");
  el.classList.remove("hidden");
  const paint = () => {
    const u = api.usage(), used = u.refused ? Math.max(u.used, u.limit) : u.used;
    el.textContent = `${used.toLocaleString()} / ${u.limit.toLocaleString()}`;
    el.classList.toggle("near", !u.refused && u.used >= u.pace * 0.9);
    el.classList.toggle("over", u.refused);
    el.title = u.refused ? `${api.PROVIDER.name} refuses requests until its minute is over: the ${u.limit.toLocaleString()} quota units it allows a minute are used up`
      : `${api.PROVIDER.name} quota units used in the last minute, of the ${u.limit.toLocaleString()} it allows each user a minute, counted at its published prices`;
  };
  paint();
  setInterval(paint, 1000);
}
$("st-lat").onclick = async () => {
  if (!api.activity) return;
  const report = [`${APP} ${chrome.runtime.getManifest().version}`, navigator.userAgent, `Requests and waits up to ${new Date().toTimeString().slice(0, 8)}: ${api.activity.report()}`].join("\n");
  try { await navigator.clipboard.writeText(report); status("copied this session's requests and waits, to paste into a report"); }
  catch { status("could not copy to the clipboard", { blink: true }); }
};
const folderType = f => f ? (SYSTEM_ORDER.find(t => f.types?.includes(t)) || null) : null;
// Whether messages can be moved into a folder, by dragging them there or with the move picker: the
// edition names the folder types that take none (api.NO_MOVE_INTO).
const takesMove = f => !api.NO_MOVE_INTO.some(t => f.types?.includes(t));
// System folders of the primary account (the one holding the mailbox's own Inbox, folder 1 at
// Yahoo); linked accounts bring an Inbox, Sent and so on of their own.
const ofPrimary = f => { const acct = state.byId.get("1")?.acctId; return acct == null || f.acctId == null || f.acctId === acct; };
const folderByType = t => { const all = state.folders.filter(f => f.types.includes(t)); return all.find(ofPrimary) || all[0]; };
const inboxId = () => folderByType("INBOX")?.id ?? "1";
const isHidden = f => f.types.some(t => t === "SYNC" || t === "INVISIBLE");
// The BULK folder type is the spam folder, shown as Spam whatever the provider calls it.
const folderName = f => f ? (folderType(f) === "BULK" ? "Spam" : f.name) : "";

function toDate(epoch) {
  const d = new Date(Number(epoch) * 1000);
  return isNaN(d) ? null : d;
}

function fmtDate(epoch) {
  const d = toDate(epoch); if (!d) return "";
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: "short", day: "numeric" });
  return d.toLocaleDateString([], { year: "numeric", month: "2-digit", day: "2-digit" });
}

function dayLabel(epoch) {
  const d = toDate(epoch); if (!d) return "Undated";
  const now = new Date();
  const diff = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { year: "numeric", month: "long" });
}

// Subjects from search carry ^_term^_ hit markers; turn them into <mark>.
const subjectHtml = s => esc(s || "(no subject)").replace(/\^_(.*?)\^_/g, "<mark>$1</mark>");
const plainSubject = s => noBidi(s || "(no subject)").replace(/\^_/g, "");

// What the user must not miss (something failed or did not happen) appears in a notice above the
// status bar until dismissed; routine progress stays in the status line. A notice given a key is
// also cleared by clearNotice(key) once its cause is resolved. Errors offer a copyable report; an
// action ({ label, run }) is a link after the text, or with button set a button.
let noticeKey = null, noticeReport = "";
function notify(text, { info = false, key = null, err = null, what = "", detail = "", action = null } = {}) {
  status(detail ? `${text} ${detail}` : text);
  const tech = document.createElement("span");
  tech.className = "tech"; tech.textContent = detail;
  const act = action && Object.assign(document.createElement("button"), { type: "button", className: action.button ? "" : "link", textContent: action.label, onclick: action.run });
  $("notice-text").replaceChildren(text, ...(detail ? [" ", tech] : []), ...(act ? [" ", act] : []));
  $("notice").classList.toggle("info", info);
  noticeKey = key;
  noticeReport = err ? errorReport(what, err) : "";
  $("notice-copy").classList.toggle("hidden", !noticeReport);
  $("notice").classList.remove("hidden");
  return tech;
}
function clearNotice(key) { if (key === noticeKey) $("notice").classList.add("hidden"); }
function errorReport(what, e) {
  const detail = e.detail === undefined ? "" : (typeof e.detail === "string" ? e.detail : JSON.stringify(e.detail)).slice(0, 1500);
  return [`${APP} ${chrome.runtime.getManifest().version}`, navigator.userAgent, `${what}: ${e.name}: ${e.message}`,
    detail, (e.stack || "").split("\n").slice(1, 6).join("\n")].filter(Boolean).join("\n");
}
$("notice-close").onclick = () => $("notice").classList.add("hidden");
async function copyReport(report, button) {
  let text = report;
  try { const how = (await chrome.management.getSelf()).installType; text = text.replace(/^[^\n]*/, m => `${m} (${how})`); } catch { /* version alone */ }
  try { await copyText(text, button); } catch { status("could not copy to the clipboard", { blink: true }); }
}
$("notice-copy").onclick = () => copyReport(noticeReport, $("notice-copy"));

// What failed, in words, for each action that reports errors; the technical cause follows it.
const FAILED = {
  start: "Could not load your mailbox.", list: "Could not load the message list.", conversation: "Could not show the conversation.",
  "fetching the message": "Could not open the message.", "rendering the message": "Could not show the message.",
  "mark read": "Could not mark the message as read.", draft: "Could not open the draft.",
  send: "The message was not sent; it is back in the composer.", print: "Could not print the message.",
  undo: "Could not undo the last action.", redo: "Could not redo the action.", compose: "Could not open the composer.", forward: "Could not load the messages to forward.",
  mark: "Could not change whether the messages are read.", star: "Could not change the stars.",
  move: "Could not move the messages.", archive: "Could not archive the messages.", delete: "Could not delete the messages.",
  spam: "Could not mark the messages as spam.", notspam: "Could not mark the messages as not spam.",
  create: "Could not create the folder.", rename: "Could not rename the folder.", "move folder": "Could not move the folder.",
  "delete folder": "Could not delete the folder.", empty: "Could not empty the folder.", "mark all read": "Could not mark the folder read.",
  "sign in": "Could not sign in.", "sign out": "Could not sign out.", files: "Could not list the folder's attachments.",
  rules: "Could not run the rules.", "rule send": "A message a rule was to send was not sent.", export: "Could not write the file.", import: "Could not read the file.",
  "keep in mailbox": "Could not keep the rules in the mailbox.", "stop the build": "Could not stop building Contacts.",
};
// A lost connection (api.Offline) in words: no network at all, or one the provider does not answer
// over. A request the browser could not make while others got through is not the connection's.
const noConnection = e => e.offline ? "No connection: this computer is offline." : `No connection to ${api.PROVIDER.name}: the network or ${api.PROVIDER.name} is not answering.`;
const cause = e => e instanceof api.Offline ? noConnection(e) : e instanceof TypeError && /fetch/i.test(e.message) ? `The request could not be made (${e.message}).` : e.message;

// Errors that mean "no session" show the sign-in panel, or while the mailbox is on screen and the
// provider asks only to confirm the sign-in, a notice of their own (see renew); a lost connection
// its own notice (see offline). Both take again, to load once that is over what could not be
// loaded. A send that lost its connection may still have gone (mayHaveSent), and says so in a
// notice of its own rather than the lost connection's. Others show a notice, or with quiet (a
// background check that simply runs again) only the status line. A quiet one, and a lost
// connection, go to the console as information: the browser's extension page lists console errors
// and warnings as the extension's own, and a dropped connection or a computer waking from sleep is
// neither.
function handleError(e, what, { quiet = false, again = null } = {}) {
  if (e instanceof api.NotSignedIn) { if (e.code === "renew" && state.signedIn) renew(what, again); else showSignIn(e); return; }
  if (e instanceof api.Offline && !e.mayHaveSent) { console.info(what, e); offline(e, what, again); return; }
  if (quiet) { console.info(what, e); status(`${what}: ${cause(e)}`); }
  else { console.error(what, e); notify(FAILED[what] || `Something went wrong (${what}).`, { detail: cause(e), err: e, what }); }
}

// ---------- the connection ----------
// A read that does not get through is asked again by the adapter for a minute (api.link), while the
// status bar says so. Past that, or when what the user did could not be sent, it fails as
// api.Offline: the network's doing, not the app's, and said so in one notice, which tries again
// every RETRY_EVERY (and at once when the browser says the network is back, or on Try now) and
// counts down to it. What could not be loaded meanwhile (the list, the open message) is loaded
// again once a request gets through, and the notice goes.
const RETRY_EVERY = 15000;
const NOTHING_WRONG = "Nothing is wrong with the app or your mail.";
const reloads = new Map();        // what could not be loaded: the function that loads it again
let lostAt = 0, tryTimer = 0, tryDue = 0, tryTicker = 0, offlineWords = null;
// The count to the next try, in the notice and on the start page, whichever says it.
const tryWords = () => `${NOTHING_WRONG} ${tryDue ? `Trying again in ${Math.max(1, Math.ceil((tryDue - Date.now()) / 1000))} s.` : "Trying again now."}`;
function tickTries() {
  if (offlineWords && noticeKey === "offline") offlineWords.textContent = tryWords();
  if (startOffline) $("fail-note").textContent = tryWords();
}
function countTries(due) {
  tryDue = due; tickTries();
  if (!tryTicker) tryTicker = setInterval(tickTries, 1000);
}
function offline(e, what, again) {
  if (again) reloads.set(what, again);
  // what the user did and could not be done; a load is done again by itself, so it is not named
  const failed = again || what === "poll" ? "" : FAILED[what] || "";
  if (!lostAt || noticeKey !== "offline" || failed) {
    const text = failed ? `${failed} ${noConnection(e)}` : noConnection(e);
    offlineWords = notify(text, { info: true, key: "offline", detail: tryWords(), action: { label: "Try now", run: tryConnection } });
    status(text);
  }
  if (!lostAt) { lostAt = Date.now(); nextTry(); }
}
function nextTry() { clearTimeout(tryTimer); tryTimer = setTimeout(tryConnection, RETRY_EVERY); countTries(Date.now() + RETRY_EVERY); }
// A mail check is the try: once it gets through, connected() loads again what could not be loaded.
async function tryConnection() {
  if (!lostAt || !tryDue) return;
  clearTimeout(tryTimer); countTries(0);
  await poll();
  if (lostAt) nextTry();
}
function connected() {
  if (!lostAt) return;
  lostAt = 0; tryDue = 0; clearTimeout(tryTimer); clearInterval(tryTicker); tryTicker = 0;
  clearNotice("offline");
  status(`connected to ${api.PROVIDER.name} again`);
  const again = [...reloads.values()]; reloads.clear();
  for (const f of again) f();
  pollNow();
}
api.link?.watch(() => { if (!api.link.lost) connected(); });

// ---------- a sign-in to confirm ----------
// The provider asks to confirm the sign-in while the mailbox is on screen (NotSignedIn with code
// "renew"): the mailbox stays as it is, and a notice offers the sign-in button, which opens the
// provider's own page in a window of its own (api.signIn) that closes itself once the session
// works; pressed again while the window is open, it brings the window to the front. A mail check
// that finds the session working (renewed in another tab) ends it as well.
// Either way, what could not be loaded meanwhile is loaded then. renewing: a sign-in is to be
// confirmed, whether or not its notice is still the one shown.
let renewing = false;
function renew(what, again) {
  if (again) reloads.set(what, again);
  // what the user did and could not be done, as offline() names it
  const failed = again || what === "poll" ? "" : FAILED[what] || "";
  if (renewing && noticeKey === "renew" && !failed) return;
  renewing = true;
  const s = api.PROVIDER.signIn;
  notify(failed ? `${failed} ${s.renew.notice}` : s.renew.notice, { info: true, key: "renew", action: { label: s.button, run: confirmSignIn, button: true } });
}
async function confirmSignIn() {
  status(api.PROVIDER.signIn.waiting);
  let s = null;
  try { s = await api.signIn(); }
  catch (e) { if (e instanceof api.NotSignedIn) status(""); else handleError(e, "sign in"); }
  if (s) renewed(s);
}
// s: the session now read, when the sign-in button read it; another account than the one on
// screen loads its own mailbox.
function renewed(s = null) {
  if (!renewing) return;
  renewing = false;
  clearNotice("renew");
  if (s?.email && s.email !== $("account").textContent) { start(); return; }
  status(`signed in to ${api.PROVIDER.name} again`);
  const again = [...reloads.values()]; reloads.clear();
  for (const f of again) f();
  pollNow();
}

// ---------- folders ----------
function renderFolders() {
  const list = $("folder-list");
  const filter = $("folder-filter").value.toLowerCase();
  const visible = state.folders.filter(f => !isHidden(f));
  // System folders in their usual order, the primary account's before a linked account's.
  const sys = visible.filter(folderType).sort((a, b) => SYSTEM_ORDER.indexOf(folderType(a)) - SYSTEM_ORDER.indexOf(folderType(b)) || ofPrimary(b) - ofPrimary(a));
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
  const under = new Map(sys.map(s => [s, user.filter(u => u.name.startsWith(s.name + "/") && (u.acctId || "1") === (s.acctId || "1"))]));
  const nested = new Set([...under.values()].flat());
  const frag = document.createDocumentFragment();
  const add = (f, depth, twisty, label = folderName(f).split("/").pop()) => {
    const el = document.createElement("div");
    el.className = "folder" + (f.unread ? " unread" : "") + (folderType(f) ? " sys" : "") +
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
      else if (ids.length) run(() => doMove(ids, f.id));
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
      if (ids.length) run(() => doSetStarred(ids, true));
    };
    frag.appendChild(el);
  };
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
  // "Folders" heads the user's own folders: its menu creates top-level folders, and its toggle
  // opens or closes the first level of subfolders. It holds no mail and opens nothing.
  if (!filter) {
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
  list.innerHTML = "";
  list.appendChild(frag);
  $("contacts-link").classList.toggle("active", state.view.kind === "contacts");
  $("rules-link").classList.toggle("active", state.view.kind === "rules");
  updateFolderCounts();
  const items = list.querySelectorAll(".folder");
  if (state.kbFolder >= 0 && items[state.kbFolder]) items[state.kbFolder].classList.add("kb");
}

// The expand toggle: a chevron that points down when open; data-tw carries the state.
const CHEVRON = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 1.8 6.8 5 3.5 8.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const twistyHtml = state => `<span class="tw"${state ? ` data-tw="${state}"` : ""}>${state ? CHEVRON : ""}</span>`;

// ---------- folder management ----------
// User folders can be moved, renamed, given subfolders and deleted when empty; system folders
// offer what fits them (Mark all read, Empty Trash and Spam). Folders are never moved by dragging.
// Folders are compared by id (a poll replaces every folder record) and paths only within one
// account, as a linked account can have folders of the same names.
const managed = f => !!f && !folderType(f);
const acctOf = f => String(f?.acctId || folderByType("INBOX")?.acctId || "1");
const sameAcct = (a, b) => acctOf(a) === acctOf(b);
// Folders may also live under Inbox.
const canParent = f => managed(f) || f.id === folderByType("INBOX")?.id;
const leafName = f => f.name.split("/").pop();
const parentPath = f => f.name.split("/").slice(0, -1).join("/");
const parentOf = f => state.folders.find(p => p.name === parentPath(f) && sameAcct(p, f))?.id ?? "";
const subfolders = f => state.folders.filter(x => x.name.startsWith(f.name + "/") && sameAcct(x, f));
// Where a folder may go: user folders and Inbox of its account, never itself or anything inside it.
const parentChoices = f => state.folders.filter(p => canParent(p) && sameAcct(p, f) && !isHidden(p) && p.id !== f.id && !p.name.startsWith(f.name + "/"))
  .sort((a, b) => (managed(a) ? 1 : 0) - (managed(b) ? 1 : 0) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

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
  // the rules can be run over any folder that holds mail they act on
  if (real && t !== "DRAFT") items.splice(1, 0, ["rules", "Run rules...", "", "Run the rules that are on over the newest mail here; they say what they would do first"]);
  const grey = openMenu(x, y, items, act => {
    if (act === "files") openFiles(f ? f.id : STARRED);
    else if (act === "rules") runRules({ refs: [refOf(f)], where: `"${folderName(f)}"` });
    else if (act === "new") createFolderIn(null);
    else if (act === "expand") setExpandedAll(true);
    else if (act === "collapse") setExpandedAll(false);
    else if (act === "move") openMovePicker([], f);
    else if (act === "rename") renameFolderAsk(f);
    else if (act === "sub") createFolderIn(f);
    else if (act === "delete") deleteFolderAsk(f);
    else if (act === "empty") emptyFolderAsk(f);
    else if (act === "mark-read") markAllRead(f);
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
function checkFolderName(name, parent, except = null, acct = except ? acctOf(except) : acctOf(null)) {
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

async function moveFolder(f, target) {
  const to = target === TOP_LEVEL ? leafName(f) : `${target.name}/${leafName(f)}`;
  const err = checkFolderName(leafName(f), target === TOP_LEVEL ? "" : target.name, f);
  if (err) { notify(`Could not move the folder: ${err}`); return; }
  await folderOp("move folder", () => api.renameFolder(f.id, to), `moved "${leafName(f)}" to ${target === TOP_LEVEL ? "Folders" : `"${folderName(target)}"`}`, () => renamePaths(f.name, to));
  if (target !== TOP_LEVEL) { state.expanded.add(target.name); saveSettings(); renderFolders(); }
}

// Expanded subtrees follow a renamed or moved folder.
function renamePaths(from, to) {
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
  await folderOp("empty", () => api.emptyFolder(f.id, f.total, f.acctId || "1"), `emptied ${folderName(f)}`, () => {
    if (state.view.kind === "folder" && state.view.folderId === f.id) { clearReader(); loadList("fresh"); }
    else if (state.view.kind === "files" && files.scopeIds().includes(f.id)) { clearReader(); files.reload(); }
  });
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

async function markAllRead(f) {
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
function backdropCloses(el, close) {
  let down = null;
  el.onmousedown = e => { down = e.target; };
  el.onclick = e => { if (e.target === el && down === el) close(); down = null; };
}
// Tab and Shift+Tab stay among a dialog's own controls.
function trapFocus(box) {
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
let promptDone = null;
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
function updateFolderCounts() {
  for (const el of $("folder-list").querySelectorAll(".folder")) {
    if (el.dataset.id === STARRED) { el.querySelector(".ct").textContent = state.starredCount == null ? "" : state.starredCount >= STARRED_MAX && !state.starredExact ? `${STARRED_MAX}+` : (state.starredCount || ""); continue; }
    const f = state.byId.get(el.dataset.id); if (!f) continue;
    el.querySelector(".ct").textContent = f.unread ? f.unread : (f.total || "");
    el.classList.toggle("unread", !!f.unread);
    // new mail: its own, or a closed parent's for the folders inside it
    const n = fresh.get(f.id) || 0, inside = !n && !!el.querySelector('.tw[data-tw="closed"]') && [...fresh.keys()].some(id => (state.byId.get(id)?.name || "").startsWith(f.name + "/"));
    el.classList.toggle("fresh", !!(n || inside));
    el.querySelector(".nd")?.setAttribute("title", n ? `${plural(n, "new message")} since you last looked at it` : inside ? "New mail in a folder inside" : "");
  }
  updateTitle();
  // the tab's dot, and what is new kept for a reload, as the counts now are (bumpFolder's too)
  setNewMail(away && fresh.size > 0);
  keepNew();
}

function toggleExpand(name) {
  if (state.expanded.has(name)) state.expanded.delete(name); else state.expanded.add(name);
  saveSettings();
  renderFolders();
}

// Folder changes seen by any folder refresh wait here until acted on, so none is lost to a refresh
// made for another reason (after a send or a move) or while an action was running. A provider's
// search can trail a change by a moment (Yahoo's trails a move: see checkContacts), so a refresh
// of a conversation that acted on changes is made once more at the next poll (lookAgain).
const listDirty = new Set(), contactsDirty = new Set();
let lookAgain = false;
// A conversation spans folders: a change in any folder that can hold part of it counts.
const holdsConversation = id => { const f = state.byId.get(id); return !!f && !isHidden(f) && !outOfMail(f); };
async function actOnChanges() {
  const v = state.view;
  if (v.kind === "folder" && listDirty.has(v.folderId) && !busy) { listDirty.clear(); await loadList("refresh"); }
  else if (v.kind === "files" && !busy && files.scopeIds().some(id => listDirty.has(id))) { listDirty.clear(); await files.reload(); }
  else if (v.kind === "conversation" && !busy && (lookAgain || [...listDirty].some(holdsConversation))) await loadList("refresh");
  if (contactsDirty.has(inboxId()) || contactsDirty.has(folderByType("SENT")?.id)) { contactsDirty.clear(); syncContacts(); }
}

let lastFoldersShown = "", lastTree = "", lastStarredCount = 0;
// The draft Keep in mailbox keeps is in no list, so it is in no count either: the total of a folder
// list's Drafts leaves out the kept drafts, as the last step found them where the rules are kept
// here, and otherwise as Drafts' own list last named them hidden (draftsHidden), which costs no
// request.
let draftsHidden = 0;
function leaveOutKept(folders) {
  const all = folders.filter(f => f.types.includes("DRAFT")), d = all.find(ofPrimary) || all[0];
  const n = keeper.isKeeping() ? keeper.present() : draftsHidden;
  if (d && n) d.total = Math.max(0, (d.total || 0) - n);
}
async function loadFolders(silent = false) {
  const asked = acted;
  const r = await api.folders();
  // An answer asked for before an action began knows nothing of the counts the action changed,
  // and would take them back, so that the next check took them for new mail: it is passed over
  // whole, and the next check sees all that changed. One asked for within an action cannot be,
  // since no other action begins while it runs.
  if (asked !== acted && state.folders.length) return [];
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
let ruleNotes = [];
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
const fresh = new Map();         // folder id -> how many of its messages are new
let away = false, awayTimer = 0, newMail = false;
const NO_NEW = ["BULK", "TRASH", "SENT", "DRAFT", "ARCHIVE"];
const takesNew = f => !!f && !isHidden(f) && !NO_NEW.includes(folderType(f));
// The folder the user is looking at: open, in the tab, which has the focus.
const lookedAt = id => document.hasFocus() && state.view.kind === "folder" && state.view.folderId === id;
const unreadNow = () => new Map(state.folders.map(f => [f.id, f.unread || 0]));
// Unread mail grown or shrunk since before (folder id -> unread then): grown is new where its
// folder is not looked at; shrunk (read, or filed elsewhere) takes from what is new. own: the
// counts were changed by the app's own action (a rule's filing of new mail), whose shrinking
// bumpFolder has taken from what is new already.
function grew(before, own = false) {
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
function showNew() {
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

const PLAIN_ICONS = { 16: "icons/16.png", 32: "icons/32.png" };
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

// ---------- list ----------
// Shown on a row under the pointer and on selected rows, just before the date.
const TRASH_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v5M9.2 6.5v5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// mode: "fresh" (new view), "refresh" (same view, keep cursor and marks by id, same depth), "more" (next page).
// focusId: after a refresh, put the cursor on this message and open it (undo of a move).
// told: the status line reports the load. A refresh the app makes by itself says nothing, so it
// cannot cover the confirmation of what the user just did; one the user asked for (R) does.
// A load is wanted until the next one begins, or a view takes the list's place (nextList): its
// answer is then passed over, and the requests it has yet to make are not made (listAbort, which
// a provider with a request quota heeds), so clicking through folders spends nothing on the ones
// passed. An action (run) makes the load stale as well; the load after the action ends it.
let listAbort = new AbortController();
function nextList() {
  listAbort.abort();
  listAbort = new AbortController();
  return ++state.listToken;
}
async function loadList(mode = "fresh", focusId = null, { told = mode !== "refresh" } = {}) {
  const v = state.view;
  // a folder's attachments keep a list of their own: what would refresh the message list
  // refreshes that one
  if (v.kind === "files") { if (mode === "refresh") await files.reload(told); return; }
  if (v.kind === "contacts") { if (mode === "refresh") await people.reload(); return; }
  if (v.kind === "rules") { if (mode === "refresh") await ruleview.reload(); return; }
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
  if (mode === "refresh") state.refreshing = token;
  // what a fresh load replaces, put back if it fails
  const shown = mode === "fresh" ? { messages: state.messages, selected: state.selected, anchor: state.anchor, marked: new Set(state.marked), more: state.more, elseN: state.elseN } : null;
  if (mode === "fresh") { state.messages = []; state.selected = -1; state.anchor = -1; state.marked.clear(); state.more = false; state.loading = true; renderList(); }
  else if (mode === "more" && !state.messages.length) return;
  if (told) status(mode === "more" ? "loading more..." : "loading...");
  let r, elseFound = null;
  try {
    // Searches the provider can answer in one query page normally; compound ones it cannot (AND
    // between words, NOT of words or senders, at Yahoo) are evaluated whole by query.js. A scoped
    // search also searches everything outside the scope, only to count what the scope leaves out.
    // A conversation comes whole from the provider.
    const nq = v.kind === "search" ? (v.raw || nativeQuery(parse(v.term), api.dialect)) : null;
    if (v.kind === "search" && !nq) {
      const t0 = performance.now(), ast = parse(v.term);
      const runQ = (s, n) => api.query(s, n, 0, { signal }).then(x => x.messages);
      const [res, oth] = await Promise.all([
        evaluate(ast, runQ, api.scopeFilter({ include: v.scope }), api.dialect),
        v.scope ? evaluate(ast, runQ, api.scopeFilter({ exclude: v.scope }), api.dialect).catch(() => null) : null,
      ]);
      r = { messages: res.messages, ms: Math.round(performance.now() - t0), complete: true, truncated: res.truncated || !!oth?.truncated };
      if (oth) elseFound = Math.min(oth.messages.length, ELSEWHERE_MAX);
    } else if (v.kind === "search" && v.scope) {
      let oth;
      [r, oth] = await Promise.all([
        api.searchScoped(nq, { include: v.scope }, count, offset, { signal }),
        mode === "more" ? null : api.searchScoped(nq, { exclude: v.scope }, ELSEWHERE_MAX, 0, { signal }).catch(() => ({ messages: [] })),
      ]);
      if (oth) elseFound = oth.messages.length;
    } else r = v.kind === "conversation" ? await api.conversation(v.message, { signal }) : v.kind === "search" ? await api.search(nq, count, offset, { signal }) : await api.list(v.folderId, count, offset, { signal });
  } catch (e) {
    if (token !== state.listToken) { stillDirty(); return; }
    if (state.refreshing === token) state.refreshing = null;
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
  if (state.refreshing === token) state.refreshing = null;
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
  const name = v.starred ? "Starred" : v.kind === "search" ? `“${v.term}” in ${v.scope ? v.scope.name : "all mail"}` : v.kind === "conversation" ? conversationName()
    : (folderName(state.byId.get(v.folderId)) || v.folderId);
  $("list-title").textContent = noBidi(name);
  $("list-title").title = v.kind === "search" && !v.raw ? `Searched for: ${describe(parse(v.term))}`
    : v.kind === "conversation" ? "Its messages in every folder but Spam and Trash, each reply beneath the message it answers. Esc goes back." : "";
  const elseN = state.elseN, elseStr = elseN >= ELSEWHERE_MAX ? `${ELSEWHERE_MAX}+` : String(elseN);
  if (v.kind === "search" && v.scope && elseN && state.more) {
    // The line counting matches in other folders waits below the scoped pages; offer them up front.
    const link = document.createElement("a");
    link.className = "else-link"; link.href = "#";
    link.textContent = `+${elseStr} elsewhere`; link.title = "Search all mail (Shift+Enter in the search box)";
    link.onclick = e => { e.preventDefault(); doSearch(v.term, true); };
    $("list-title").append(" ", link);
  }
  // a search can become a rule, for mail like what it found
  const ruleable = v.kind === "search" && !v.raw && !v.starred;
  $("list-rule").classList.toggle("hidden", !ruleable);
  if (ruleable) $("list-rule").onclick = e => { e.preventDefault(); const f = v.scope?.id && state.byId.get(v.scope.id); openRules({ make: rules.fromSearch(v.term, f ? refOf(f) : null) }); };
  const shownRows = state.messages.length;
  if (told && v.kind === "conversation") status(`${plural(shownRows, "message")} in the conversation`, { ms: r.ms });
  else if (told) status(`${name}: ${shownRows} messages${v.scope && elseN ? `, ${elseStr} more in other folders` : ""}${r.truncated ? ` (a term matched over ${CAP} messages; only the newest ${CAP} were combined)` : ""}`, { ms: r.ms });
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

function renderList() {
  const rows = $("rows");
  const scrollTop = rows.scrollTop;
  rows.innerHTML = "";
  dragging = null;
  const frag = document.createDocumentFragment();
  let lastDay = null;
  const showFolder = state.view.kind === "search";
  // A conversation is in tree order, not by day, and each row is as far in as its place in the
  // tree. Its rows share their subject, so each names its folder before it.
  const conversation = state.view.kind === "conversation";
  const outgoing = ["SENT", "DRAFT"].includes(folderType(state.byId.get(state.view.folderId)));
  state.messages.forEach((m, i) => {
    const h = m.headers || {};
    const day = dayLabel(h.date);
    // each row's name carries its date, so screen readers skip the day headings
    if (day !== lastDay && !conversation) { const d = document.createElement("div"); d.className = "day"; d.setAttribute("aria-hidden", "true"); d.textContent = day; frag.appendChild(d); lastDay = day; }
    const el = document.createElement("div");
    el.className = "row" + (m.flags?.read ? "" : " unread") + (i === state.selected ? " sel" : "") + (state.marked.has(m.id) ? " marked" : "");
    if (conversation && m.depth) el.style.paddingLeft = `calc(8px + ${m.depth * 12} * var(--fu))`;
    el.dataset.i = i;
    el.id = `row-${i}`;
    el.setAttribute("role", "option");
    el.draggable = true;
    const who = outgoing ? h.to?.[0] : h.from?.[0];
    el.innerHTML = `<span class="st" title="Star / unstar (s)"></span><span class="fl"></span><span class="fr" data-email="${attr(who?.email || "")}">${esc(who?.name || who?.email || "")}</span>` +
      `<span class="sb">${conversation ? `<em class="lead">${esc(m.folder?.name || "")}</em>` : ""}${subjectHtml(h.subject)}${showFolder ? `<em>${esc(m.folder?.name || "")}</em>` : ""}</span>` +
      `<span class="dt"><span class="tr" title="Delete (Del)">${TRASH_ICON}</span>${fmtDate(h.date)}</span>`;
    paintFlags(el, m);
    el.onclick = e => {
      if (e.target.classList.contains("st")) { e.stopPropagation(); run(() => doSetStarred([m.id], !m.flags?.flagged)); return; }
      // The trash icon deletes every selected row when it is one of them, else only its own row,
      // leaving the selection as it is.
      if (e.target.closest(".tr")) { e.stopPropagation(); if (state.marked.has(m.id)) runAction("delete"); else run(() => doDelete([m.id])); return; }
      if (e.shiftKey) { markRange(state.anchor < 0 ? i : state.anchor, i); select(i, false); return; }
      // Ctrl/⌘-click adds a row to the selection, which starts with the row already selected
      if (e.ctrlKey || e.metaKey) {
        if (!state.marked.size && state.selected >= 0 && state.selected !== i) toggleMark(state.selected);
        toggleMark(i); select(i, false); return;
      }
      clearMarks(); select(i); openOrEdit(i);
    };
    el.oncontextmenu = e => { e.preventDefault(); if (!state.marked.has(m.id)) clearMarks(); select(i, false); showContextMenu(e.clientX, e.clientY); };
    el.ondragstart = e => {
      if (!state.marked.has(m.id)) { clearMarks(); select(i, false); }
      const ids = targetIds();
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(DRAG_TYPE, ids.join(","));
      e.dataTransfer.setData("text/plain", `${ids.length} message(s)`);
      el.classList.add("dragging");
      dragging = el;
    };
    el.ondragend = () => { el.classList.remove("dragging"); dragging = null; };
    frag.appendChild(el);
  });
  // A scoped search lists only its scope; one line under the last page counts the matches in
  // other folders and offers them all.
  const v = state.view, n = state.elseN;
  if (v.kind === "search" && v.scope && n && !state.more && !state.loading) {
    const d = document.createElement("div");
    d.className = "elsewhere";
    d.setAttribute("role", "presentation");
    d.innerHTML = `<span>${state.messages.length ? "" : `Nothing in ${esc(v.scope.name || "this folder")}. `}${n >= ELSEWHERE_MAX ? `${ELSEWHERE_MAX}+ matches` : `${n} match${n === 1 ? "" : "es"}`} in other folders</span>` +
      `<a href="#" title="Search all mail, with paging (Shift+Enter in the search box)">Search all mail</a>`;
    d.querySelector("a").onclick = e => { e.preventDefault(); doSearch(v.term, true); };
    frag.appendChild(d);
  } else if (!state.messages.length && !state.loading) frag.appendChild(emptyNote());
  rows.appendChild(frag);
  rows.scrollTop = scrollTop;
  $("more").classList.toggle("hidden", !state.more);
  updateToolbar();
}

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

function paintFlags(el, m) {
  const st = el.querySelector(".st");
  st.textContent = m.flags?.flagged ? "★" : "☆";
  st.classList.toggle("on", !!m.flags?.flagged);
  el.querySelector(".fl").innerHTML = fileCount(m) ? CLIP : "";
  el.setAttribute("aria-label", rowLabel(m));
}
// What a screen reader says for a row: its state, then who, what and when.
function rowLabel(m) {
  const h = m.headers || {};
  const who = (["SENT", "DRAFT"].includes(folderType(state.byId.get(state.view.folderId))) ? h.to?.[0] : h.from?.[0]) || {};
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
  // and in Contacts the person under the cursor (people.js)
  if (state.view.kind === "files" || state.view.kind === "contacts" || state.view.kind === "rules") {}
  else if (state.selected >= 0 && rowEl(state.selected)) $("list").setAttribute("aria-activedescendant", `row-${state.selected}`);
  else $("list").removeAttribute("aria-activedescendant");
  rows.setAttribute("aria-label", $("list-title").textContent || "Messages");
}
// Files a message carries, as the attachment strip counts them: images built into the body
// (disposition inline) are not files. Older list entries without the part list fall back to the count.
const fileCount = m => Array.isArray(m.attachments) ? m.attachments.filter(a => a.disposition !== "inline").length : (m.attachmentCount || 0);
const rowEl = i => $("rows").querySelector(`.row[data-i="${i}"]`);

function select(i, resetAnchor = true) {
  if (i < 0 || i >= state.messages.length) return;
  state.selected = i;
  if (resetAnchor) state.anchor = i;
  $("rows").querySelectorAll(".row.sel").forEach(e => e.classList.remove("sel"));
  const el = rowEl(i);
  if (el) { el.classList.add("sel"); el.scrollIntoView({ block: "nearest" }); }
  updateToolbar();
}

function toggleMark(i) {
  const m = state.messages[i]; if (!m) return;
  if (state.marked.has(m.id)) state.marked.delete(m.id); else state.marked.add(m.id);
  state.anchor = i;
  rowEl(i)?.classList.toggle("marked", state.marked.has(m.id));
  updateToolbar();
}

function markRange(a, b) {
  const n = state.messages.length; if (!n) return;
  const clamp = x => Math.max(0, Math.min(n - 1, x));
  const [lo, hi] = a < b ? [clamp(a), clamp(b)] : [clamp(b), clamp(a)];
  for (let i = lo; i <= hi; i++) { state.marked.add(state.messages[i].id); rowEl(i)?.classList.add("marked"); }
  updateToolbar();
}

function clearMarks() {
  if (!state.marked.size) return;
  state.marked.clear();
  $("rows").querySelectorAll(".row.marked").forEach(e => e.classList.remove("marked"));
  updateToolbar();
}

// Ids an action applies to: the multi-selection if any, else the highlighted row.
function targetIds() {
  if (state.marked.size) return state.messages.filter(m => state.marked.has(m.id)).map(m => m.id);
  const m = state.messages[state.selected];
  return m ? [m.id] : [];
}

function spamLabel(ids) {
  const msgs = byIds(ids || targetIds());
  return inSpamView() || (msgs.length && msgs.every(m => folderType(state.byId.get(m.folder?.id)) === "BULK")) ? "Not spam" : "Spam";
}

function updateToolbar() {
  const n = state.marked.size || (state.selected >= 0 ? 1 : 0);
  const ids = targetIds(), rows = byIds(ids);
  // a button that is not for a draft is greyed out with one among the messages, and says so
  for (const b of $("toolbar").querySelectorAll("button[data-act]")) {
    const why = draftWhy(ids, b.dataset.act);
    b.dataset.tip ||= b.title;
    b.disabled = busy || n === 0 || !!why;
    b.title = why ? why[0].toUpperCase() + why.slice(1) : b.dataset.tip;
  }
  greyBusy();
  paintUndo();
  $("toolbar").querySelector('[data-act="read"]').textContent = readWay(rows) ? "Mark read" : "Mark unread";
  $("toolbar").querySelector('[data-act="star"]').textContent = starWay(rows) ? "Star" : "Unstar";
  $("toolbar").querySelector('[data-act="spam"]').textContent = spamLabel();
  $("list-count").textContent = `${state.messages.length}${state.more ? "+" : ""}` + (state.marked.size ? ` · ${state.marked.size} selected` : "");
  syncAria();
}

// ---------- reader ----------
let currentBody = null;
// The row of the message in the reader, which a search that does not find it leaves there.
let readerRow = null;
let markReadTimer = null;

// DOMPurify (vendor/purify.min.js) removes anything in a message that could run, navigate or
// submit, whatever the sender wrote and whether or not the provider cleaned it first. Links (HTML
// and SVG <a>, image-map <area>) open in a new tab, since the reader frame cannot navigate.
// The reader shrinks wide images with height:auto, which would otherwise follow the picture's own
// shape; an image's width and height attributes set its proportions instead, as mail clients
// honour them (a 640x1 spacer built from a 1x1 PNG stays one pixel tall, not a 640px square). A
// height attribute alone caps the height, so a spacer given its width in CSS stays flat too; a
// cap, not a height, so a narrow column still shrinks a picture in proportion.
const purify = globalThis.DOMPurify;
// A link's target resolves against the app's page, so only absolute web, mail and phone links keep
// theirs: a relative one would open an extension page. An in-message anchor scrolls the message
// (see setFrame). With the links setting at "clean", a web link loses its tracking (see links.js),
// and so does its text when that is the link written out, as in plain-text mail. A tracking
// picture (see pixels.js) leaves the message whatever the settings, so it loads nowhere: not in
// the reader, a printed copy, an HTML attachment or the quote of a reply or forward. Only mail is
// cleaned this way (cleanHtml); HTML pasted into the composer, which shares this hook, is not.
const LINK_OK = /^(https?:\/\/|mailto:|tel:)/i;
// While cleanHtml runs: whether links are cleaned, and the api.body result the HTML belongs to.
let cleaning = null;
// The message's own parts come from the mailbox, not from the sender, so none is a tracker.
const trackingPicture = img => {
  const src = (img.getAttribute("src") || "").trim();
  return !api.isInlineRef(src, cleaning.body) && isTracker({ src: api.imageOrigin(src), width: img.getAttribute("width"), height: img.getAttribute("height"), style: img.style });
};
purify.addHook("afterSanitizeAttributes", node => {
  if ((node.localName === "a" || node.localName === "area") && (node.hasAttribute("href") || node.hasAttribute("xlink:href"))) {
    const href = (node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "").trim();
    if (/^#[^#]*$/.test(href) && node.localName === "a") { node.removeAttribute("target"); return; }
    if (!LINK_OK.test(href)) { node.removeAttribute("href"); node.removeAttribute("xlink:href"); node.removeAttribute("target"); return; }
    const clean = cleaning?.links ? cleanLink(href) : href;
    if (clean !== href) {
      node.setAttribute(node.hasAttribute("href") ? "href" : "xlink:href", clean);
      const t = node.firstChild;
      if (node.childNodes.length === 1 && t.nodeType === Node.TEXT_NODE && t.data.trim() === href) t.data = t.data.replace(href, clean);
    }
    node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer");
  }
  if (node.tagName === "IMG" && cleaning && trackingPicture(node)) { node.remove(); return; }
  if (node.tagName === "IMG" && !node.style.aspectRatio) {
    const w = Number(node.getAttribute("width")), h = Number(node.getAttribute("height"));
    if (w > 0 && h > 0) node.style.aspectRatio = `${w} / ${h}`;
    else if (h > 0 && !node.style.maxHeight) node.style.maxHeight = `${h}px`;
  }
});
// A message's own style sheets may not depend on what the message says. An attribute selector
// matches on values (a link's address, with the token in it) and :has() on what an element holds,
// so with images loading, a rule under either can fetch an address picked by the content and so
// tell a server what the message says. A provider may hand over the sender's CSS as written, so
// every sheet is read by the browser's own parser and loses the rules such a selector applies or
// sits in the condition of. A rule for :host goes too: in a printed copy, where each message is
// in a shadow root, it would style the message's own box and could move it over the header. A
// sheet with none of them keeps its text as written, less the @import rules it begins with
// (withoutImports); the text read is the text kept, so no rule goes through unread.
const READS_CONTENT = /\[|:has\(|:host/i;
function pruneRules(owner) {
  let cut = 0;
  for (let i = owner.cssRules.length - 1; i >= 0; i--) {
    const rule = owner.cssRules[i], text = rule.cssText, brace = text.indexOf("{");
    if (READS_CONTENT.test(rule.selectorText ?? (brace < 0 ? "" : text.slice(0, brace)))) { owner.deleteRule(i); cut++; }
    else if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) cut += pruneRules(rule);
  }
  return cut;
}
// The @import rules a sheet begins with (after its @charset and @layer statements, between
// comments), the only ones CSS honours. A sheet made by script refuses them and the browser says
// so in the console, as an error of the extension; what shows cleaned HTML never loads them anyway.
// Each ends at its semicolon outside quotes, brackets and comments, as a web font's address holds
// semicolons of its own.
function withoutImports(css) {
  const n = css.length;
  // just past the statement that begins at i; -1 when a block opens first, where rules begin
  const statementEnd = i => {
    for (let depth = 0; i < n; i++) {
      const c = css[i];
      if (c === "\\") i++;
      else if (c === '"' || c === "'") { for (i++; i < n && css[i] !== c; i++) if (css[i] === "\\") i++; }
      else if (c === "/" && css[i + 1] === "*") { const e = css.indexOf("*/", i + 2); i = e < 0 ? n : e + 1; }
      else if (c === "(") depth++;
      else if (c === ")") depth = Math.max(0, depth - 1);
      else if (!depth && c === ";") return i + 1;
      else if (!depth && c === "{") return -1;
    }
    return n;
  };
  const blank = /\s+|\/\*[\s\S]*?(?:\*\/|$)/y, statement = /@(import|charset|layer)\b/iy;
  let out = "", at = 0;
  for (;;) {
    blank.lastIndex = statement.lastIndex = at;
    const b = blank.exec(css);
    if (b) { out += b[0]; at = blank.lastIndex; continue; }
    const s = statement.exec(css), stop = s ? statementEnd(at) : -1;
    if (stop < 0) return out + css.slice(at);
    if (s[1].toLowerCase() !== "import") out += css.slice(at, stop);
    at = stop;
  }
}
function contentBlindCss(css) {
  css = withoutImports(css);
  const sheet = new CSSStyleSheet();
  try { sheet.replaceSync(css); } catch { return ""; }
  if (!pruneRules(sheet)) return css;
  // As the browser writes a sheet back, a string in it may spell the end of the style element,
  // which the text as written never can; the escape keeps the string and ends nothing.
  return [...sheet.cssRules].map(r => r.cssText).join("\n").replace(/<(?=\/style)/gi, "\\3c ");
}
purify.addHook("afterSanitizeAttributes", node => {
  if (node.localName === "style") node.textContent = contentBlindCss(node.textContent);
});
// body: the api.body result the HTML belongs to, none for an HTML attachment.
function cleanHtml(html, body = null) {
  cleaning = { links: settings.links === "clean", body };
  try { return purify.sanitize(inertHtml(html), { FORCE_BODY: true, FORBID_TAGS: ["form", "input", "button", "textarea", "select", "option"], FORBID_ATTR: ["ping"], ADD_ATTR: ["target"] }); }
  finally { cleaning = null; }
}

// Inline images (cid parts of the message) cannot be loaded by the sandboxed frame, which has no
// session; the provider fetches them here (api.inlineSource) and they go to the frame as data:
// URLs. body: the api.body result the HTML belongs to. Only sources the provider recognises as
// references to that message's own parts are asked for, at most max per message (60 to read
// one), so references to anything else take none of them.
const ownImages = (root, body) => [...root.querySelectorAll("img[src]")].filter(img => api.isInlineRef(img.getAttribute("src"), body));
async function inlineImages(html, body, max = 60) {
  const tpl = document.createElement("template");      // inert: nothing in it loads
  tpl.innerHTML = html;
  const imgs = ownImages(tpl.content, body);
  if (!imgs.length) return html;
  const srcs = [...new Set(imgs.map(img => img.getAttribute("src")))].slice(0, max);
  const got = new Map(await Promise.all(srcs.map(async s => [s, await api.inlineSource(s, body).catch(() => null)])));
  for (const img of imgs) { const d = got.get(img.getAttribute("src")); if (typeof d === "string") img.setAttribute("src", d); }
  return tpl.innerHTML;
}
// How many of the message's own inline pictures its HTML still refers to, after inlineImages:
// those that could not be fetched.
function imagesLeft(html, body) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return new Set(ownImages(tpl.content, body).map(img => img.getAttribute("src"))).size;
}

// ---------- contact cards ----------
// Hover an address in the reader header or a sender in the list to see what the address book
// knows about the person and the last messages exchanged with them.
const addrHtml = l => (l || []).map(a => `<span class="who" data-email="${attr(a.email || "")}" data-name="${attr(a.name || "")}">${esc(a.name ? `${a.name} <${a.email}>` : a.email || "")}</span>`).join(", ");

let cardTimer = null, cardHideTimer = null, cardFor = null;
function wireContactCards() {
  const show = el => {
    clearTimeout(cardHideTimer); clearTimeout(cardTimer);
    const email = el.dataset.email; if (!email) return;
    cardTimer = setTimeout(() => openCard(el, email, el.dataset.name), 450);
  };
  const leave = () => { clearTimeout(cardTimer); cardHideTimer = setTimeout(closeCard, 250); };
  // Hover works on the reader header's addresses only; in the list, right-click › About sender.
  document.addEventListener("mouseover", e => { const el = e.target.closest(".who"); if (el) show(el); else if (e.target.closest("#card")) clearTimeout(cardHideTimer); });
  document.addEventListener("mouseout", e => { if (e.target.closest(".who, #card")) leave(); });
  document.addEventListener("mousedown", e => { if (!e.target.closest("#card")) closeCard(); });
}

function closeCard() { $("card").classList.add("hidden"); cardFor = null; }

let cardSeq = 0;
async function openCard(anchor, email, name) {
  const card = $("card"), seq = ++cardSeq;
  cardFor = email;
  const c = await contacts.lookup(email);
  if (seq !== cardSeq) return;          // a newer card was asked for meanwhile
  const me = email.toLowerCase() === $("account").textContent.toLowerCase();
  const when = s => s ? new Date(s * 1000).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "never";
  card.innerHTML = `<div class="card-head"><b>${esc(c?.name || name || email)}</b><span>${esc(email)}</span></div>
    <div class="card-stats">${me ? "This is you." : c ? `Last exchange ${when(c.last)} · <a href="#" data-c="book" title="Show this address in Contacts">Open in Contacts</a>` : "Not in Contacts yet."}</div>
    <div class="card-actions"><button data-c="write">Write</button><button data-c="search">Find all from</button><button data-c="copy">Copy address</button></div>
    <div class="card-recent"><i>loading recent messages...</i></div>`;
  const r = anchor.getBoundingClientRect();
  card.classList.remove("hidden");
  card.style.left = Math.max(4, Math.min(r.left, innerWidth - card.offsetWidth - 8)) + "px";
  card.style.top = (r.bottom + card.offsetHeight + 6 > innerHeight ? Math.max(4, r.top - card.offsetHeight - 4) : r.bottom + 4) + "px";
  card.onclick = async e => {
    const b = e.target.closest("[data-c]"); if (!b) return;
    if (b.dataset.c === "write") { closeCard(); writeTo([{ name: c?.name || name || "", email }]); }
    else if (b.dataset.c === "book") { e.preventDefault(); closeCard(); openContacts({ select: email }); }
    else if (b.dataset.c === "search") { closeCard(); findFrom(email); }
    else if (b.dataset.c === "copy") { await navigator.clipboard.writeText(email).catch(() => {}); b.textContent = "Copied"; }
  };
  const q = api.queries.person(email);
  let res;
  try { res = await api.search(q, 5); } catch { res = { messages: [] }; }
  if (cardFor !== email || seq !== cardSeq) return;
  const recent = card.querySelector(".card-recent");
  recent.innerHTML = res.messages.length ? res.messages.map(m => {
    const out = (m.headers.from?.[0]?.email || "").toLowerCase() !== email.toLowerCase();
    return `<div data-id="${attr(m.id)}" title="${esc(plainSubject(m.headers.subject))}">${people.dirIcon(out)}<span class="subj">${esc(plainSubject(m.headers.subject))}</span><span class="dt">${fmtDate(m.headers.date)}</span></div>`;
  }).join("") : "<i>No messages found.</i>";
  recent.onclick = e => {
    const row = e.target.closest("[data-id]"), m = row && res.messages.find(x => x.id === row.dataset.id);
    closeCard();
    if (m) goToMessage(m, email); else searchPerson(email);
  };
}

// Opens a message's folder with the message highlighted and open in the reader, loading further
// pages of the folder until it turns up; failing that, the person's search shows it.
const GO_TO_PAGES = 10;
async function goToMessage(m, email) {
  const from = focusWhere();
  const fid = m.folder?.id;
  if (!fid || !state.byId.has(fid)) { if (email) searchPerson(email); else status("that message is no longer where it was", { blink: true }); return; }
  await openFolder(fid);
  const v = state.view;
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
const findFrom = (emails, field = "from") => doSearch([].concat(emails).map(e => `${field}:${bareAddress(e)}`).join(" OR "), true);
// All mail with a person, either way. openId: a message to select and open there. A search begun
// in Contacts, or in a search that was, goes back to Contacts (Esc).
async function searchPerson(email, openId = null) {
  const from = focusWhere();
  const back = [state.view, state.view.back].find(v => v?.kind === "contacts");
  leaveView();
  state.prevView = state.view;
  state.view = { kind: "search", folderId: null, term: email, raw: api.queries.person(email), back };
  $("search").value = email;
  updateScopeChip();
  renderFolders();
  const v = state.view;
  await loadList("fresh");
  focusListIfStill(from);
  const i = openId && state.view === v ? state.messages.findIndex(m => m.id === openId) : -1;
  if (i >= 0) { select(i); open(i); }
}
// A new message to these people ({ name, email }). When the message being written cannot be put
// away, no new one opens, and that message keeps the recipients it had.
async function writeTo(list) {
  if (!(await startCompose("new"))) return;
  for (const a of list) compose.addRecipient(a);
}

// look: "light" (as written), "dark" (declared colours darkened, see darken.js) or "dim" (as
// written, at 90% brightness so a white message does not glare in a dark app).
// Images come only from where the provider allows (api.IMAGE_SRC) and data: URLs, and are asked
// for without a referrer. The document says so itself, since the frame's own referrerpolicy
// attribute covers only the loading of the frame, not what the document in it then asks for.
function bodyDoc(html, images, look = "light") {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src ${images ? `${api.IMAGE_SRC} data:` : "'none'"};`;
  const dark = look === "dark";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<style>body{margin:12px 16px;font:14px/1.45 -apple-system,"Segoe UI",system-ui,sans-serif;color:${dark ? DARK.fg : "#111"};word-wrap:break-word}` +
    (dark ? `html{background:${DARK.bg};color-scheme:dark}a{color:${DARK.link}}` : look === "dim" ? "html{background:#fff;filter:brightness(.9)}" : "") +
    // The text size setting and the message zoom scale the message as a whole, so mail that
    // fixes its own sizes follows too.
    (messageScale() !== 1 ? `html{zoom:${messageScale()}}` : "") +
    `img{max-width:100%;height:auto${images ? "" : ";display:none"}}pre{white-space:pre-wrap}blockquote{border-left:3px solid ${dark ? DARK.rule : "#ccc"};margin:6px 0;padding-left:10px;color:${dark ? DARK.quote : "#444"}}</style></head>` +
    `<body>${html}</body></html>`;
}

// The open message in the reader. In a dark theme it is darkened unless the sun/moon button in
// the header asked for the original colours; that one choice applies to every message.
let bodyImages = false;
const darkApp = () => document.documentElement.dataset.theme === "dark";
function showBody(images = bodyImages) {
  bodyImages = images;
  const look = !darkApp() ? "light" : settings.readerOriginal ? "dim" : "dark";
  setFrame(bodyDoc(look === "dark" ? darkenHtml(currentBody.html) : currentBody.html, images, look), look === "dark" ? DARK.bg : "#fff");
  if (images) watchImages($("r-body"), currentBody);
}

// The pictures of the open message that could not load (gone at the sender, refused, or a part of
// the message that could not be had), each handed to noteFailedProxy (the diagnostic below) and
// then to mendImage. The frame's load event waits for every picture, so those of the message as
// first shown have failed before it, and a listener added then hears only those that fail later;
// the others are found when it fires, as the pictures that finished loading with no width. One
// still loading is left alone, and an SVG with no size of its own has a width all the same.
// Only while the message's pictures are on: with them off the reader hides every picture, which
// the frame's policy refuses.
function watchImages(frame, body) {
  const failed = img => { noteFailedProxy(img, body); mendImage(img); };
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    if (!doc) return;
    for (const img of [...doc.images]) if (img.complete && !img.naturalWidth && (img.currentSrc || img.getAttribute("src"))) failed(img);
    doc.addEventListener("error", e => { if (e.target?.localName === "img") failed(e.target); }, true);
  }, { once: true });
}

// A picture that could not load shows in its place what its sender wrote for that case, its alt
// text, as plain text: many mail programs show that text where they hold pictures back, so senders
// write it to be read and style it on the picture itself (its font, size and colour). The text
// keeps that style, all but the picture's box, so it wraps in its column as words do rather than
// being cut to the picture's size. A picture with no alt text is hidden in its space, so the layout
// stays as written; either way no broken-image icon shows. Only the frame changes: the message's
// HTML keeps the picture, so a reply or forward carries it, and a redraw tries it again.
const IMAGE_BOX = ["width", "height", "min-width", "min-height", "max-width", "max-height", "aspect-ratio"];
function mendImage(img) {
  const alt = (img.getAttribute("alt") || "").trim();
  if (!alt) { img.style.visibility = "hidden"; return; }
  const text = img.ownerDocument.createElement("span");
  text.textContent = alt;
  const style = img.getAttribute("style");
  if (style) text.setAttribute("style", style);
  for (const p of IMAGE_BOX) text.style.removeProperty(p);
  img.replaceWith(text);
}

// DIAGNOSTIC, temporary: remove it, with its call in watchImages and fetchedAt and fromMemory in
// readBody, once it has answered.
// The question: do the links of Yahoo's image proxy expire? Yahoo serves every remote picture in a
// message through links it signs (<host>.yusercontent.com/mail?url=...&t=...&sig=...), given with
// the body. The reader keeps opened bodies for the tab's life (readBody), so a message opened again
// hours later shows the links of its first fetch; if Yahoo's signatures expire, its pictures would
// fail where a fresh fetch of the body would show them, and the cache would then need an age limit
// or a fresh fetch on failure.
// A picture's error event does not say why it failed: an expired link, a sender's server that no
// longer has the picture, or no connection look the same, and the extension cannot ask the proxy
// itself (the page's policy blocks it, and it would be one more request to a sender's tracker). So
// every proxied picture that fails is logged with what tells those apart: whether the body came
// from memory and how many minutes ago it was fetched, how old the link is by its t parameter (it
// looks like a Unix time; the logs of fresh bodies show whether it is the time the link was made),
// and whether the browser is online. Failures only in bodies kept for long, with old links, while
// online, mean the links expire; failures in fresh bodies as well are pictures gone at the sender.
// Filter the mail tab's console on "[kept bodies]" to see them.
// It sees the pictures watchImages finds, so only while the message's pictures are on. Pictures
// set by CSS fail without being seen, and the Gmail edition logs none, since its pictures come
// from their senders directly (api.imageOrigin gives every address back as it is there).
function noteFailedProxy(img, body) {
  const src = img.currentSrc || img.getAttribute("src") || "";
  if (api.imageOrigin(src) === src) return;
  let t = null; try { t = new URL(src).searchParams.get("t"); } catch { /* no address */ }
  const now = Date.now(), minutes = ms => Math.round(ms / 60000);
  console.info("[kept bodies] a picture through the image proxy failed to load", {
    message: body?.message?.id, fromMemory: !!body?.fromMemory, fetchedMinutesAgo: body?.fetchedAt ? minutes(now - body.fetchedAt) : null,
    linkMinutesOld: Number(t) > 1e9 ? minutes(now - Number(t) * 1000) : null, t, online: navigator.onLine,
  });
}
function syncDarkButton() {
  const b = $("r-dark");
  b.classList.toggle("hidden", !darkApp());
  b.textContent = settings.readerOriginal ? "☾" : "☀";
  b.title = settings.readerOriginal ? "Darken messages" : "Show messages in their original colours";
}
function toggleReaderColours() {
  settings.readerOriginal = !settings.readerOriginal;
  saveSettings(); syncDarkButton();
  if (currentBody && state.openId) showBody();
}
// An HTML attachment is shown as a message is: cleaned, and in a dark theme darkened, unless
// messages are shown in their original colours.
function attachedHtml(source) {
  const html = cleanHtml(source), dark = darkApp() && !settings.readerOriginal;
  return { html: dark ? darkenHtml(html) : html, page: dark ? DARK : null };
}

// The message zoom, on top of the text size setting, is one choice for every message read or
// written: steps of 10% between 50% and 300%, 0 back to normal. The open frame, or the editor, is
// scaled in place, so the message keeps its scroll position; the next message gets it from bodyDoc
// or from the composer as it opens. A badge over the pane shows the level for a moment.
const messageScale = () => settings.textPct * settings.messageZoom / 10000;
function zoomMessage(dir) {
  const writing = compose.isOpen();
  if (!writing && !(currentBody && state.openId)) return;
  settings.messageZoom = dir === 0 ? 100 : Math.min(300, Math.max(50, settings.messageZoom + dir * 10));
  saveSettings();
  if (writing) compose.applyZoom();
  else { const html = $("r-body").contentDocument?.documentElement; if (html) html.style.zoom = messageScale(); }
  showZoomBadge(writing ? $("c-body") : $("r-body"));
}
// The recent messages on a contact's page in Contacts are zoomed the same way (Ctrl+wheel over
// them, or + - 0 there), as a choice of its own kept with the settings. The name, address and
// buttons above them stay as they are, as a message's heading does.
function zoomContact(dir) {
  settings.contactZoom = dir === 0 ? 100 : Math.min(300, Math.max(50, settings.contactZoom + dir * 10));
  saveSettings();
  applyLayout();
  showZoomBadge($("person").querySelector(".p-recent") || $("person"), settings.contactZoom);
}
let zoomBadgeTimer;
function showZoomBadge(pane, pct = settings.messageZoom) {
  const b = $("zoom-badge"), r = pane.getBoundingClientRect();
  b.textContent = `${pct}%`;
  b.style.left = `${r.left + r.width / 2}px`; b.style.top = `${r.top + r.height / 2}px`;
  b.classList.add("show");
  clearTimeout(zoomBadgeTimer);
  zoomBadgeTimer = setTimeout(() => b.classList.remove("show"), 900);
}

// how: "user" (a click or Enter) or "auto" (the reader following the cursor or restoring a folder).
// Only what the user opens, or sees opened, is marked read: never a message they marked unread in
// this session that the reader reopened by itself.
const keptUnread = new Set();
// A row opened by the user (a click, Enter) opens as what it is: a draft in the composer, to go
// on writing it, any other message in the reader.
const openOrEdit = i => rowIsDraft(state.messages[i]) ? editDraft(i) : open(i);
async function open(i, how = "user") {
  const m = state.messages[i];
  if (m) await openMessage(m, how);
}
// The bodies of the messages opened in this tab, the most recently opened kept: a message opened
// again shows at once, asks the mail service nothing (Gmail counts 60 units for each reading), and
// still opens while the connection is lost. A message's body never changes, so what is kept stays
// true; what does change, its flags, folder and labels, is taken from its row. Drafts change as they
// are written, and mail in Spam and Trash is seldom opened twice, so those are fetched each time.
// A failed fetch is not kept, so the next opening asks again. Each caller gets a copy of its own,
// since showing, printing and answering a message write into what they are given.
// fetchedAt (when the body was fetched) and fromMemory (whether this copy came from the cache) are
// there for the diagnostic of Yahoo's proxied pictures (noteFailedProxy), and go with it.
const bodyCache = new Map(), BODIES = { max: 300, maxBytes: 32 << 20, sizeOf: r => 2 * ((r.html?.length || 0) + (r.text?.length || 0)) };
const keepsBody = m => !rowTypes(m).some(t => t === "DRAFT" || t === "TRASH" || t === "BULK");
const fetchBody = id => {
  const p = api.body(id).then(r => ({ ...r, fetchedAt: Date.now() }));
  p.catch(() => { if (bodyCache.get(id) === p) bodyCache.delete(id); });
  return rememberUntil(bodyCache, id, p, BODIES);
};
async function readBody(m) {
  if (!keepsBody(m)) return api.body(m.id);
  const kept = bodyCache.get(m.id);
  if (kept !== undefined) remember(bodyCache, m.id, kept, BODIES.max);
  const r = structuredClone(await (kept ?? fetchBody(m.id)));
  for (const k of ["flags", "folder", "labelIds"]) if (m[k] !== undefined) r.message[k] = m[k];
  if (kept !== undefined && !(kept instanceof Promise)) { r.ms = 0; r.fromMemory = true; }
  return r;
}
// m: a row of the list, or of a folder's attachments, whose rows are not in it.
async function openMessage(m, how = "user") {
  if (how === "user") keptUnread.delete(m.id);
  if (!(await compose.close(true))) return;
  state.openId = m.id;
  if (ruleNotes.some(n => n.id === m.id && !n.seen)) rulerun.noteSeen(m.id).catch(() => {});
  clearTimeout(markReadTimer);
  status("fetching body...");
  let r;
  // a failure for a message the user has left meanwhile is no news about the one now open
  try { r = await readBody(m); }
  catch (e) {
    if (api.isGone(e)) { messageGone(m.id); return; }
    // with no connection, the message opens once there is one, if it is still the one to show
    if (state.openId === m.id) showReaderError(e, "fetching the message", () => { if (state.openId === m.id && !compose.isOpen()) openMessage(m, how); });
    return;
  }
  if (state.openId !== m.id) return;
  try { await renderMessage(m, r, how); } catch (e) { showReaderError(e, "rendering the message"); }
}

// A message removed elsewhere (another device, or a draft already discarded) leaves the list
// quietly; the list is refreshed in case more changed.
function messageGone(id) {
  if (state.openId === id) clearReader();
  removeLocal([id]);
  loadList("refresh").finally(() => status("that message no longer exists; the list was refreshed", { blink: true }));
}

function showReaderError(e, what, again = null) {
  handleError(e, what, { again });
  const renewal = e instanceof api.NotSignedIn && e.code === "renew" && state.signedIn;
  if (e instanceof api.NotSignedIn && !renewal) return;
  currentBody = null; readerRow = null;      // the previous message must not come back on a redraw, or print
  $("reader-empty").textContent = renewal ? "The message opens once you are signed in."
    : e instanceof api.Offline ? `${noConnection(e)} The message opens by itself once the connection is back.` : `Error ${what}: ${e.message}`;
  $("reader-empty").classList.remove("hidden");
  $("r-attach").classList.add("hidden");
  $("reader-head").classList.add("hidden");
  $("r-body").classList.add("hidden");
}

// A fresh frame per message: a sandboxed srcdoc frame that has been hidden and reused
// does not reliably repaint in every Chromium build.
// The frame runs no scripts (no allow-scripts, and its CSP has no script-src) but shares the
// app's origin, so the app hears keys pressed while the message has focus: shortcuts work there
// as anywhere else, and the keys that scroll the message stay with it. Its images are limited to
// the provider's image hosts and data: URLs, so mail cannot make a request that carries session cookies.
const READER_SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " "]);
// When a key brings the keyboard into the message (Tab, or → from the list), its frame says so (the
// class kb): nothing in a message without links would show where the focus went. A click in the
// message does not: a press of the mouse, here or in the message, forgets the key before it. The
// folder list tells a key from a click the same way (folderKeys). keyedAt: when a key last moved
// the focus, or was about to.
let keyedAt = 0;
const byMouse = () => { keyedAt = 0; };
const folderKeys = () => $("folder-list").classList.contains("kb");
document.addEventListener("keydown", e => { if (e.key === "Tab") keyedAt = Date.now(); }, true);
document.addEventListener("mousedown", byMouse, true);
// ← and → move the keyboard between the panes, as they lie: the folders, the list, the message (its
// frame, where the arrows then scroll it, its buttons and its files). Whether there was a pane that way.
function movePane(dir) {
  const a = document.activeElement, frame = $("r-body");
  const to = (a === $("folder-list") ? 0 : (a === frame || a?.closest?.("#r-attach, .r-actions")) ? 2 : 1) + dir;
  if (to === 0) { keyedAt = Date.now(); $("folder-list").focus(); }
  else if (to === 1) $("list").focus();
  else if (to === 2 && frame.getClientRects().length && frame.contentWindow) { keyedAt = Date.now(); frame.contentWindow.focus(); }
  else return false;
  return true;
}
// Whether the message in the frame has nothing further left to scroll to, so that ← there leaves it.
function atLeftEdge(doc) {
  const el = doc.scrollingElement; if (!el) return true;
  const was = el.scrollLeft;
  el.scrollLeft = was - 1;
  const stuck = el.scrollLeft === was;
  el.scrollLeft = was;
  return stuck;
}
function setFrame(doc, bg = "#fff") {
  const old = $("r-body");
  const f = document.createElement("iframe");
  f.id = "r-body";
  f.style.background = bg;
  f.setAttribute("sandbox", READER_SANDBOX);
  f.setAttribute("referrerpolicy", "no-referrer");
  f.addEventListener("load", () => {
    const doc = f.contentDocument;
    doc?.addEventListener("keydown", e => {
      if (e.key === "ArrowLeft" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && atLeftEdge(doc)) { e.preventDefault(); movePane(-1); }
      else if (!SCROLL_KEYS.has(e.key) || e.ctrlKey || e.metaKey) onKey(e);
    });
    for (const t of ACTIVITY) doc?.addEventListener(t, markActive, { capture: true, passive: true });
    doc?.addEventListener("mousedown", byMouse, true);
    f.contentWindow?.addEventListener("focus", () => f.classList.toggle("kb", Date.now() - keyedAt < 500));
    f.contentWindow?.addEventListener("blur", () => f.classList.remove("kb"));
    // An in-message anchor (#section) would resolve against the app's URL and load it into the
    // frame; the app scrolls to the target instead.
    doc?.addEventListener("click", e => {
      const a = e.target.closest?.('a[href^="#"]'); if (!a) return;
      e.preventDefault();
      let id = a.getAttribute("href").slice(1); try { id = decodeURIComponent(id); } catch { /* as written */ }
      (id && (doc.getElementById(id) || doc.getElementsByName(id)[0]))?.scrollIntoView();
    });
    // Ctrl+wheel over the message zooms the message, not the tab.
    doc?.addEventListener("wheel", e => { if (e.ctrlKey) { e.preventDefault(); zoomMessage(e.deltaY < 0 ? 1 : -1); } }, { passive: false });
  });
  f.srcdoc = doc;
  old.replaceWith(f);
}

// r.source keeps the HTML as the provider gave it, for relinkBody.
async function renderMessage(m, r, how = "user") {
  r.source = r.html;
  r.html = cleanHtml(r.html, r);
  learnSymbols(m, r).catch(() => {});   // the symbol picker then learns less
  currentBody = r; readerRow = m;
  const h = r.message.headers || {};
  $("reader-empty").classList.add("hidden");
  $("reader-head").classList.remove("hidden");
  $("r-body").classList.remove("hidden");
  $("r-subject").textContent = plainSubject(h.subject);
  $("r-from").innerHTML = addrHtml(h.from);
  $("r-to").innerHTML = addrHtml(h.to);
  $("r-cc-row").classList.toggle("hidden", !(h.cc && h.cc.length));
  $("r-cc").innerHTML = addrHtml(h.cc);
  $("r-date").textContent = toDate(h.date)?.toLocaleString() || "";
  $("r-folder").textContent = noBidi(r.message.folder?.name);
  const inTrash = rowInTrash(m);
  $("r-delete").textContent = inTrash ? "Undelete" : "Delete";
  $("r-delete").title = inTrash ? "Move this message to Inbox" : "Delete this message";
  const auto = autoImages(r);
  // images, and anything else that loads a picture: CSS backgrounds, SVG images, posters
  const hasImg = /<img\b|url\(|\bbackground\s*=|<image\b|\bposter\s*=|image-set\(/i.test(r.html);
  $("r-images").classList.toggle("hidden", !hasImg || auto);
  viewer.renderStrip(r.message, r.attachments, id => state.openId === id);
  if (auto) { const inlined = await inlineImages(r.html, r); if (state.openId !== m.id) return; r.html = inlined; }
  showBody(auto);
  // the reader shows what is open; the status line drops what loading it said
  status("", { ms: r.ms });
  clearTimeout(markReadTimer);
  if (settings.markReadSec != null && !m.flags?.read && !(how === "auto" && keptUnread.has(m.id))) {
    // In a hidden tab nobody has read it yet: the timer starts again once the tab is seen.
    // The message is found by its id each time, as a refresh of the list puts new rows in place
    // of the old; one that is no row of the list (a message shown from a folder's attachments)
    // has its folder counted here. While an action runs, the mark waits for it.
    const fire = () => {
      const row = () => state.messages.find(x => x.id === m.id);
      if (state.openId !== m.id || (row() || m).flags?.read) return;
      if (document.hidden) { document.addEventListener("visibilitychange", function again() { if (document.hidden) return; document.removeEventListener("visibilitychange", again); if (state.openId === m.id) arm(); }); return; }
      if (busy) { arm(500); return; }
      run(async () => {
        try {
          const r2 = await api.setRead([m.id], true);
          applyFlags(r2.ok, { read: true });
          if (r2.ok.includes(m.id) && !row()) {
            if (!m.flags?.read) bumpFolder(m.folder?.id, 0, -1);
            m.flags = { ...(m.flags || {}), read: true };
            updateFolderCounts();
          }
        }
        catch (e) { handleError(e, "mark read"); }
      });
    };
    const arm = (ms = settings.markReadSec * 1000) => { clearTimeout(markReadTimer); markReadTimer = setTimeout(fire, ms); };
    arm();
  }
}

// The composer's symbol picker (symbols.js) offers the text symbols of mail with people the user
// writes to, and of the user's own in Sent. A sender never written to (a newsletter, a shop) adds
// nothing, and is turned away before the message is read for them.
async function learnSymbols(m, r) {
  const html = r.html, h = r.message.headers || {}, from = h.from?.[0]?.email, f = state.byId.get(m.folder?.id);
  if (outOfMail(f)) return;
  if (folderType(f) !== "SENT" && !(from && (await contacts.lookup(from))?.lastSent)) return;
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("style, script").forEach(e => e.remove());
  await symbols.note(m.id, `${h.subject || ""}\n${doc.body.textContent}`);
}

async function loadImages() {
  if (!currentBody) return;
  const id = state.openId;
  currentBody.html = await inlineImages(currentBody.html, currentBody);
  if (state.openId === id) { showBody(true); $("r-images").classList.add("hidden"); }
}

// A change to the links setting redraws the open message at once, so a link that cleaning broke
// can be had as the sender wrote it without opening the message again.
async function relinkBody() {
  const body = currentBody;
  if (!body || !state.openId) return;
  let html = cleanHtml(body.source, body);
  if (bodyImages) html = await inlineImages(html, body);
  if (currentBody !== body) return;
  body.html = html;
  showBody();
}

const READER_EMPTY = "Select a message to read it. Press ? for keyboard shortcuts.";
function clearReader() {
  state.openId = null; currentBody = null; readerRow = null;
  $("reader-empty").textContent = READER_EMPTY;
  $("r-attach").classList.add("hidden");
  clearTimeout(markReadTimer);
  $("reader-empty").classList.remove("hidden");
  $("reader-head").classList.add("hidden");
  $("r-body").classList.add("hidden");
}

// ---------- compose integration ----------
function hideReaderForCompose(hide) {
  for (const id of ["reader"]) $(id).classList.toggle("hidden", hide);
}

// Reply, reply all and forward answer the message in the reader, wherever the cursor is. The body
// is taken once, so opening another message meanwhile cannot change what is answered. A failure
// brings the reader back. Answers whether it opened a composer.
let composeSeq = 0;
async function startCompose(mode) {
  const seq = ++composeSeq;
  if (!(await compose.close(true))) return;
  const me = $("account").textContent;
  const body = currentBody, images = bodyImages;
  if (mode !== "new" && (!body || !state.openId || body.message.id !== state.openId)) { status("open a message first", { blink: true }); return; }
  hideReaderForCompose(true);
  try {
    // the reader stays hidden only if a composer is open once the opening is over
    if (mode === "new") { const opened = await compose.open({ mode, myEmail: me }); hideReaderForCompose(compose.isOpen()); return opened; }
    status("preparing...");
    const html = await inlineImages(body.html, body);
    if (seq !== composeSeq) return;
    body.html = html;
    const opened = await compose.open({ mode, message: body.message, body, images, myEmail: me });
    hideReaderForCompose(compose.isOpen());
    status("");
    return opened;
  } catch (e) { if (!compose.isOpen()) hideReaderForCompose(false); handleError(e, "compose"); }
}
// One message for several (ids): a reply to the people a reply to each would go to, or a forward
// carrying each whole, as a file of its source (.eml) named after its subject. A forward the
// provider's size limit would refuse is refused before anything is fetched.
async function composeMany(mode, ids) {
  const seq = ++composeSeq, rows = byIds(ids);
  if (!(await compose.close(true))) return;
  const files = [];
  if (mode === "forward") {
    const size = rows.reduce((n, m) => n + (m.size || 0), 0), max = api.LIMITS.messageBytes;
    if (size > max) { status(`not forwarded: the ${rows.length} messages come to ${Math.ceil(size / 1048576)} MB, and a message carries at most ${Math.round(max / 1048576)} MB`, { blink: true }); return; }
    const taken = new Set();
    try {
      for (const [k, m] of rows.entries()) {
        status(`preparing ${k + 1} of ${rows.length}...`);
        const bytes = await api.rawMessage(m.id);
        if (seq !== composeSeq) return;
        files.push(new File([bytes], emlName(m, taken), { type: "message/rfc822" }));
      }
    } catch (e) { status(""); handleError(e, "forward"); return; }
  }
  hideReaderForCompose(true);
  try {
    const opened = await compose.open({ mode, messages: rows, files, myEmail: $("account").textContent });
    hideReaderForCompose(compose.isOpen());
    status("");
    return opened;
  } catch (e) { if (!compose.isOpen()) hideReaderForCompose(false); handleError(e, "compose"); }
}
// The file name of a message's source: its subject, with what file names may not hold replaced,
// and a number where taken (lowercase names) has it already.
function emlName(m, taken) {
  const stem = plainSubject(m.headers?.subject).replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "message";
  let name = `${stem}.eml`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n}).eml`;
  taken.add(name.toLowerCase());
  return name;
}

async function editDraft(i, { anyway = false } = {}) {
  const m = state.messages[i]; if (!m) return;
  const seq = ++composeSeq;              // a later click on another draft wins
  if (!(await compose.close(true))) return;
  status("loading draft...");
  let r;
  try { r = await api.body(m.id); } catch (e) { if (api.isGone(e)) messageGone(m.id); else handleError(e, "draft"); return; }
  if (seq !== composeSeq) return;
  // Each save replaces the draft, so its inline images and attachments must travel again with
  // it: images as embedded data, attachments as files fetched from the provider. If they cannot
  // be loaded the draft stays closed, so a save cannot strip them; a picture that cannot be had
  // at all may be given up with Open anyway.
  r.html = await inlineImages(r.html, r, Infinity);
  if (seq !== composeSeq) return;
  const missing = imagesLeft(r.html, r);
  if (missing && !anyway) {
    const reopen = () => { clearNotice("draft"); const j = state.messages.findIndex(x => x.id === m.id); if (j >= 0) editDraft(j, { anyway: true }); };
    notify(`Could not load ${plural(missing, "picture")} of the draft, so it was not opened: saving it would leave ${missing === 1 ? "that picture" : "them"} out.`, { key: "draft", what: "draft", action: { label: "Open anyway", run: reopen } });
    return;
  }
  const atts = r.attachments.filter(a => a.disposition !== "inline" && a.partId);
  let files = [];
  if (atts.length) {
    status(`loading the draft's ${plural(atts.length, "attachment")}...`);
    try {
      files = await Promise.all(atts.map(async a => {
        const x = await api.partBytes(m.id, a);
        return new File([x.bytes], a.filename || x.filename || "attachment", { type: x.type || "application/octet-stream" });
      }));
    } catch (e) { notify("Could not load the draft's attachments, so it was not opened (it is unchanged).", { detail: e.message, err: e, what: "draft" }); return; }
  }
  if (seq !== composeSeq) return;
  hideReaderForCompose(true);
  // a draft's quote may come from mail whose images the reader holds back: the reopened draft holds
  // the pictures its last save held, and every picture with images set to never
  await compose.open({ mode: "draft", message: r.message, body: r, files, partIds: atts.map(a => a.partId), myEmail: $("account").textContent, images: settings.images !== "never" && !compose.heldIn(r.html) });
  hideReaderForCompose(compose.isOpen());
  status("");
}

// Undo-send: the message is held client-side for settings.undoSendSec, then sent.
// Sends wait undoSendSec before going out, each on its own timer; z cancels the newest, and the
// undo history's list any one of them.
const pendingSends = [];
let sendTicker = null;
// job: { label, run(), restore() (the message back where it came from, after a send that failed or
// was cancelled) }, and for a message a rule sends: hold (seconds it waits at least), what (the
// words of its failure), cancelText and cancel() (what a cancel says and does instead of restore).
function scheduleSend(job) {
  const secs = Math.max(settings.undoSendSec, job.hold || 0);
  const entry = { job, until: Date.now() + secs * 1000 };
  const fire = async () => {
    const i = pendingSends.indexOf(entry); if (i >= 0) pendingSends.splice(i, 1);
    showUndo();
    status(`sending...`);
    try {
      const r = await job.run();
      // The confirmation comes after the follow-up (the folders and the list the send changed),
      // whose own status would otherwise cover it at once.
      await loadFolders(true).catch(() => {}); await actOnChanges().catch(() => {});
      status(`sent: ${job.label.replace(/^send /, "")}`, { ms: r.ms });
      // what the provider says went missing from a message that went all the same
      if (r.warning) notify(r.warning);
    }
    catch (e) { handleError(e, job.what || "send"); await job.restore(); hideReaderForCompose(compose.isOpen()); }
  };
  if (!secs) { fire(); return; }
  entry.timer = setTimeout(fire, secs * 1000);
  pendingSends.push(entry);
  showUndo();
  if (!sendTicker) sendTicker = setInterval(() => { showUndo(); if (!pendingSends.length) { clearInterval(sendTicker); sendTicker = null; } }, 1000);
}

async function cancelSend(entry = pendingSends[pendingSends.length - 1]) {
  const i = pendingSends.indexOf(entry);
  if (i < 0) return false;
  pendingSends.splice(i, 1);
  clearTimeout(entry.timer);
  showUndo();
  status(entry.job.cancelText || "send cancelled; message reopened");
  await (entry.job.cancel || entry.job.restore)();
  hideReaderForCompose(compose.isOpen());
  return true;
}

// Closing or reloading the tab would drop messages still waiting to be sent and composer changes
// not yet in Drafts; the browser asks first.
window.addEventListener("beforeunload", e => {
  if (pendingSends.length || compose.hasUnsaved()) { e.preventDefault(); e.returnValue = ""; }
});

// ---------- print ----------
// Opens print.html in a new tab with the messages' sanitised HTML; several selected messages print as one document.
// Whether the remote images of a message (r: its body, api.body) load by the setting: always, never,
// or except in Spam and Trash and in a draft or sent copy that holds pictures the composer held
// (compose.heldIn: a reply or forward of mail whose images were not loaded).
function autoImages(r) {
  const message = r.message, ft = folderType(state.byId.get(message.folder?.id)) || folderType(state.byId.get(state.view.folderId));
  return settings.images === "always" || (settings.images !== "never" && ft !== "BULK" && ft !== "TRASH" && !compose.heldIn(r.html));
}
// The same decision for a message, honouring images the user loaded in the reader.
const imagesFor = r => currentBody && r.message.id === currentBody.message.id ? bodyImages : autoImages(r);

// Printed messages show remote images only when the reader would. The print page enforces that
// with its own image policy (print.js); this removes what that policy would block anyway, so the
// page shows no broken images. An image that still refers to a part of the message (one that
// could not be inlined) is always dropped.
function printableImages(html, allowed) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  for (const img of tpl.content.querySelectorAll("img")) {
    const src = img.getAttribute("src") || "";
    if (src.startsWith("data:")) { img.removeAttribute("srcset"); continue; }
    if (!allowed || api.isStrayImage(src)) img.remove(); else img.removeAttribute("srcset");
  }
  if (!allowed) {
    for (const el of tpl.content.querySelectorAll("[background]")) el.removeAttribute("background");
    for (const el of tpl.content.querySelectorAll("[style]")) el.setAttribute("style", el.getAttribute("style").replace(/url\([^)]*\)/gi, "none"));
    for (const st of tpl.content.querySelectorAll("style")) st.textContent = st.textContent.replace(/url\([^)]*\)/gi, "none");
  }
  return tpl.innerHTML;
}

// ids: the messages to print; the selected ones, or else the open one, when none are given.
async function printMessages(ids = state.marked.size ? targetIds() : (currentBody ? [currentBody.message.id] : [])) {
  if (!ids.length) { status("open or select a message to print", { blink: true }); return; }
  status(`preparing ${plural(ids.length, "message")} for printing...`);
  const bodies = [];
  for (const id of ids) {
    let r;
    if (currentBody && currentBody.message.id === id) r = currentBody;
    else { try { const m = byIds([id])[0]; r = await (m ? readBody(m) : api.body(id)); r.html = cleanHtml(r.html, r); } catch (e) { handleError(e, "print"); return; } }
    bodies.push(r);
  }
  // The printed page has one rule for images: they load only if every message's may, and a
  // message whose images may load keeps them only then, so none prints as a broken image.
  const images = bodies.every(imagesFor);
  const messages = [];
  for (const r of bodies) messages.push({ headers: r.message.headers, attachments: r.attachments.filter(a => a.disposition !== "inline").map(a => a.filename), html: printableImages(await inlineImages(r.html, r), images), images });
  const key = `print:${Date.now()}`;
  // The hand-off goes through session storage, whose quota a large selection with images can pass.
  try { await chrome.storage.session.set({ [key]: { messages, images, auto: true } }); }
  catch (e) { notify(`Could not print ${plural(messages.length, "message")}: too much to hand to the print page at once. Try fewer.`, { detail: e.message, err: e, what: "print" }); return; }
  // While the print dialog is open Chrome blocks the renderer process of the page that opened it,
  // and every page of the extension shares that process, so this one stops too. A blocked page
  // draws nothing, and neither does a tab in the background, so the reason goes up, and is painted,
  // before the print tab takes over. It stays until that tab is closed, which it does by itself
  // once the dialog closes (print.js); as its opener, this tab is where the browser goes back to.
  $("printbox").classList.remove("hidden");
  $("printbox-box").focus();
  if (!document.hidden) await Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise(r => setTimeout(r, 200))]);
  try {
    const self = await chrome.tabs.getCurrent().catch(() => null);
    printTab = (await chrome.tabs.create({ url: chrome.runtime.getURL(`print.html?job=${encodeURIComponent(key)}`), openerTabId: self?.id })).id;
  } catch (e) { $("printbox").classList.add("hidden"); chrome.storage.session.remove(key); handleError(e, "print"); return; }
  status(`print: ${plural(messages.length, "message")}`);
}
// The print tab now open, if any: the notice that this page is paused goes when it closes.
let printTab = null;
chrome.tabs.onRemoved.addListener(id => { if (id === printTab) { printTab = null; $("printbox").classList.add("hidden"); } });

// ---------- local model updates ----------
function applyFlags(ids, flags) {
  const set = new Set(ids);
  state.messages.forEach((m, i) => {
    if (!set.has(m.id)) return;
    const wasUnread = !m.flags?.read;
    m.flags = { ...(m.flags || {}), ...flags };
    const el = rowEl(i);
    if (el) { el.classList.toggle("unread", !m.flags.read); paintFlags(el, m); }
    if ("read" in flags && wasUnread !== !m.flags.read) for (const id of countedIn(m)) bumpFolder(id, 0, m.flags.read ? -1 : 1);
  });
  updateFolderCounts(); updateToolbar();
}

// Remove rows that left the current view and keep the cursor on a sensible row.
function removeLocal(ids) {
  const set = new Set(ids);
  const keep = state.messages.filter(m => !set.has(m.id));
  if (keep.length === state.messages.length) return;
  const cur = state.messages[state.selected];
  const curRemoved = cur && set.has(cur.id);
  // A removed cursor moves to the first remaining row after it, else the last one before it.
  const after = curRemoved ? state.messages.slice(state.selected + 1).find(m => !set.has(m.id)) : null;
  state.messages = keep;
  for (const id of ids) state.marked.delete(id);
  const openGone = state.openId && set.has(state.openId);
  state.selected = !curRemoved ? keep.findIndex(m => m.id === cur?.id) : after ? keep.indexOf(after) : keep.length - 1;
  state.anchor = state.selected;
  renderList();
  if (curRemoved && state.selected >= 0) select(state.selected);
  if (openGone) followCursor();
}

// The open message left the list: the reader moves on to the cursor row and empties only when
// the list does. While composing, opening would close the draft, so the reader just clears.
function followCursor() {
  if (state.selected >= 0 && !compose.isOpen()) open(state.selected, "auto"); else clearReader();
}

// A read, or a move out of the folder, also takes from its new mail, as one a check sees does (grew).
function bumpFolder(id, dTotal, dUnread) {
  const f = state.byId.get(id); if (!f) return;
  f.total = Math.max(0, (f.total || 0) + dTotal);
  f.unread = Math.max(0, (f.unread || 0) + dUnread);
  if (dUnread < 0 && fresh.has(id)) { const n = fresh.get(id) + dUnread; if (n > 0) fresh.set(id, n); else fresh.delete(id); }
}
// The folders whose unread count holds a message: its own, and every label of it that the folder
// pane lists, since Gmail counts unread mail by label (a Yahoo row has no labels).
const countedIn = m => [...new Set([m.folder?.id, ...(m.labelIds || [])])].filter(id => state.byId.has(id));

// ---------- serialisation ----------
// All mutations, undo and redo run one at a time; repeats while busy are dropped, not queued, and
// the status line says what the one that runs is waiting for, where the adapter tells (waitNote).
// Each one makes list loads already in flight stale, so they cannot undo its changes; a folder's
// first page among them is loaded again afterwards, or the folder would stay empty.
// acted counts the actions begun, so that a poll can tell a folder answer asked for before one.
let busy = false, acted = 0;
async function run(fn) {
  if (busy) { const why = waitNote(true); status(why ? `busy: ${why}` : "busy, try again in a moment", { blink: true }); return; }
  const firstPage = state.loading;
  busy = true; ++acted; ++state.listToken; updateToolbar();
  const refreshing = state.refreshing;       // a refresh in flight, which this makes stale
  state.refreshing = null;
  try { await fn(); } finally {
    busy = false; updateToolbar();
    if (firstPage && state.loading) loadList("fresh");
    else if (refreshing || (state.view.kind === "folder" && listDirty.has(state.view.folderId))) loadList("refresh");
  }
}

// ---------- undo ----------
// The undo history (history.js): z undoes the newest action and Shift+Z redoes the one undone
// last, as do Undo and Redo at the right of the status bar, which every view has; the history's
// list (y, or ▾ beside them) takes any entry alone that no later action has changed since. The
// status line itself only counts down the sends that wait.
const hist = history.create();

// entry: { label, touches, auto, count, undo(), redo(), reopen }; see history.js for touches and auto.
function pushUndo(entry) {
  entry.fails = 0; entry.at = Date.now();
  history.push(hist, entry);
  showUndo();
  // mail moved or labelled is no new mail where it lands, for the rules watching there, whichever
  // tab runs them (a rule's own run says so itself)
  if (!entry.auto) rulerun.noteFiled((entry.touches || []).filter(k => /^m:.+:folder$/.test(k)).map(k => k.slice(2, -7)));
}

function showUndo() {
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
function paintUndo() {
  const u = history.nextUndo(hist), r = history.nextRedo(hist), send = pendingSends[pendingSends.length - 1];
  const [undoB, redoB] = ["undo", "redo"].map(a => $("st-acts").querySelector(`[data-act="${a}"]`));
  undoB.disabled = !send && (busy || !u);
  undoB.title = send ? `Cancel: ${send.job.label} (z)` : (u ? `Undo: ${u.label} (z)` : "Undo (z)");
  redoB.disabled = busy || !r;
  redoB.title = r ? `Redo: ${r.label} (Shift+Z)` : "Redo (Shift+Z)";
  $("st-hist").disabled = !send && !hist.entries.length;
}

// What the undo history says of the messages an action changed: one by its subject and the person
// its row names (the sender, or the recipient of the user's own mail), several by their count and
// the first two subjects. verb and tail go before and after them: mark ... as spam.
function aboutMessages(msgs, n, verb, tail = "") {
  const subject = m => `"${plainSubject(m.headers?.subject)}"`;
  if (n === 1 && msgs[0]) {
    const m = msgs[0], own = ["SENT", "DRAFT"].includes(folderType(state.byId.get(m.folder?.id) || state.byId.get(state.view.folderId)));
    const p = (own ? m.headers?.to?.[0] : m.headers?.from?.[0]) || {}, who = noBidi(p.name || p.email || "");
    return `${verb} ${subject(m)}${who ? ` ${own ? "to" : "from"} ${who}` : ""}${tail}`;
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
async function undoOrRedo(e, step) {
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
const undo = () => undoOrRedo(history.nextUndo(hist), "undo");
const redo = () => undoOrRedo(history.nextRedo(hist), "redo");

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
const historyShown = () => !$("history").classList.contains("hidden");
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
function openHistory() {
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
function historyKey(e) {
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

// ---------- actions ----------
const byIds = ids => { const set = new Set(ids); return state.messages.filter(m => set.has(m.id)); };
// The same, with the message open in the reader where the list no longer holds it.
const rowsOrOpen = ids => { const out = byIds(ids); if (readerRow && ids.includes(readerRow.id) && !out.some(m => m.id === readerRow.id)) out.push(readerRow); return out; };
const groupBy = (pairs) => { const g = new Map(); for (const [k, v] of pairs) { if (!g.has(k)) g.set(k, []); g.get(k).push(v); } return g; };
// Some messages of a batch failed: say how many, and that the rest went through.
const DONE = { mark: "changed", star: "changed", move: "moved", archive: "archived", delete: "deleted", spam: "marked as spam", notspam: "marked not spam" };
const partial = (r, what) => {
  if (!r.failed.length) return;
  const n = r.failed.length, total = n + r.ok.length;
  const err = Object.assign(new Error(`${n} of ${total} failed`), { detail: { failed: r.failed } });
  notify(`${n} of ${plural(total, "message")} could not be ${DONE[what] || "changed"}; the rest were.`, { err, what });
};

// ---------- changes to messages given as rows ----------
// The change an action makes, for messages given as rows: the list's own, or rows from elsewhere
// (a rule's run). The folder counts, the list, the reader and Contacts are kept as the action keeps
// them, also for a message the list does not hold, and the given rows say what the mailbox now says,
// also once the change is undone or redone. Each answers what an undo entry needs, without pushing
// one, so a caller can make one entry of several changes: { ok, failed, ms, done (the rows changed),
// touches, about(verb, tail) (the history's words for them), undo(), redo() }. A row may be a stub
// ({ id }) whose state is unknown: it is changed, and an undo leaves it alone.
const inList = id => state.messages.some(m => m.id === id);
// the list's own row where it holds the message, which is its newest state
function current(rows) {
  const listed = new Map(state.messages.map(m => [m.id, m]));
  return rows.map(m => listed.get(m.id) || m);
}

// Read or unread, starred or not; flag is "read" or "flagged".
async function setFlagRows(given, flag, value) {
  const isRead = flag === "read", change = isRead ? api.setRead : api.setStarred;
  const rows = current(given), before = rows.filter(m => m.flags).map(m => [!!m.flags[flag], m.id]);
  const r = await change(rows.map(m => m.id), value);
  const okSet = new Set(r.ok), done = rows.filter(m => okSet.has(m.id));
  // The unread counts a change from read state from to read state to makes, now and on an undo or
  // redo: applyFlags keeps them for the list's rows, and here for a message outside the list.
  const recount = (ids, to, from) => {
    if (!isRead) return;
    if (to !== from) for (const m of done) if (m.flags && ids.includes(m.id) && !inList(m.id)) for (const f of countedIn(m)) bumpFolder(f, 0, to ? -1 : 1);
    applyFlags(ids, { read: to });
  };
  if (isRead) for (const [on, g] of groupBy(before.filter(([, id]) => okSet.has(id)))) recount(g, value, on);
  applyFlags(r.ok, { [flag]: value });
  if (!isRead) refreshStarredCount();
  else for (const id of r.ok) if (value) keptUnread.delete(id); else keptUnread.add(id);
  const was = new Map(before.map(([on, id]) => [id, on]));
  const note = to => { for (const m of given) if (okSet.has(m.id)) m.flags = { ...(m.flags || {}), [flag]: to(m.id) }; };
  note(() => value);
  const named = done.filter(m => m.headers);
  return { ...r, done, touches: r.ok.map(id => `m:${id}:${isRead ? "read" : "star"}`),
    about: (verb, tail = "") => aboutMessages(named, r.ok.length, verb, tail),
    undo: async () => {
      const out = [];
      for (const [on, g] of groupBy(before.filter(([, id]) => okSet.has(id)))) { const res = await change(g, on); out.push(res); recount(res.ok, on, value); }
      note(id => was.has(id) ? was.get(id) : value);
      return out;
    },
    redo: async () => {
      const out = await change(r.ok, value), again = new Set(out.ok);
      for (const [on, g] of groupBy(before.filter(([, id]) => again.has(id)))) recount(g, value, on);
      note(() => value);
      return out;
    } };
}

// The draft the composer holds moves as it was last written, so that undo brings back what was
// typed: it is saved first, and its row takes the id of that save (each save gives a draft a new
// id), for the move, the list and undo to follow. Throws, moving nothing, when it cannot be saved.
async function toLatestDraft(rows) {
  const m = rows.find(x => compose.holds(x.id)); if (!m) return;
  const id = await compose.saveLatest();
  if (!id || id === m.id) return;
  if (state.marked.delete(m.id)) state.marked.add(id);
  m.id = id;
}

// To a folder. Null when every message is in it already.
async function moveRows(given, dest) {
  const rows = current(given);
  await toLatestDraft(rows);
  const fallback = state.view.kind === "folder" ? state.view.folderId : null;
  const origins = rows.map(m => ({ id: m.id, from: m.folder?.id ?? fallback, unread: !m.flags?.read }));
  const moving = origins.filter(o => o.from !== dest.id);
  if (!moving.length) return null;
  const openWas = state.openId;
  // the folder each message is shown in, for a provider whose move depends on it (Gmail's labels)
  const from = Object.fromEntries(moving.filter(o => o.from != null).map(o => [o.id, o.from]));
  const r = await api.move(moving.map(o => o.id), dest.id, { from });
  const okSet = new Set(r.ok), done = moving.filter(o => okSet.has(o.id)), moved = rows.filter(m => okSet.has(m.id));
  // A draft the composer holds is no longer being written once it is moved (deleted to Trash): the
  // composer closes with nothing left to save, so no later save brings it back to Drafts.
  if (r.ok.some(id => compose.holds(id))) compose.close(false);
  // the history's words come from the rows as they were: whether a message was the user's own
  // (Sent, Drafts) decides whom it names
  const said = moved.map(m => ({ ...m }));
  for (const o of done) { bumpFolder(o.from, -1, o.unread ? -1 : 0); bumpFolder(dest.id, 1, o.unread ? 1 : 0); }
  const v = state.view;
  const leaves = v.kind === "folder" ? v.folderId !== dest.id
    : ["TRASH", "BULK"].includes(folderType(dest)) && !v.scope?.ids?.includes(dest.id);
  if (leaves) removeLocal(r.ok);
  else { for (const m of byIds(r.ok)) m.folder = { ...(m.folder || {}), id: dest.id, name: dest.name }; renderList(); }
  // messages that came into the folder being shown are listed once this change is over
  if (v.kind === "folder" && v.folderId === dest.id && done.length) listDirty.add(dest.id);
  // the open message moved from outside the list leaves the reader
  if (readerRow && okSet.has(readerRow.id) && !inList(readerRow.id)) clearReader();
  updateFolderCounts();
  const known = done.filter(o => o.from);
  // Contacts mirrors the mail outside Trash and Spam: these messages have left it, or come back
  // to it, and an undo turns that round (see mailLeft). A message that comes back into Drafts was
  // never sent, so it tells nothing of whom the user writes to.
  const unsent = f => folderType(f) === "DRAFT", origin = new Map(known.map(o => [o.id, o.from]));
  const toDest = unsent(dest) ? [] : moved, toOrigin = moved.filter(m => !unsent(state.byId.get(origin.get(m.id))));
  const [went, came] = outOfMail(dest) ? [() => mailLeft(moved), () => mailBack(toOrigin)]
    : done.some(o => outOfMail(state.byId.get(o.from))) ? [() => mailBack(toDest), () => mailLeft(moved)] : [() => {}, () => {}];
  went();
  const place = to => { for (const m of given) { const f = okSet.has(m.id) && state.byId.get(to(m.id)); if (f) m.folder = { ...(m.folder || {}), id: f.id, name: f.name }; } };
  place(() => dest.id);
  // A provider that can take back exactly what its move changed says how (undo); otherwise each
  // message moves back to the folder it came from. A redo's own answer undoes the redo.
  // Either changes the counts as the move did, for the messages it moved (res), out of the folder
  // away(o) gives into the one to(o) gives; a message is unread as the list shows it, or else as
  // it was when it moved.
  const recount = (res, away, to) => {
    const ok = new Set([res].flat(2).flatMap(x => x?.ok || []));
    for (const o of done) if (ok.has(o.id)) { const m = state.messages.find(x => x.id === o.id), u = (m ? !m.flags?.read : o.unread) ? 1 : 0; bumpFolder(away(o), -1, -u); bumpFolder(to(o), 1, u); }
    updateFolderCounts();
  };
  let last = r;
  return { ...r, done: moved, moved: done.length, reopen: openWas && okSet.has(openWas) ? openWas : null, touches: done.map(o => `m:${o.id}:folder`),
    about: (verb, tail = "") => aboutMessages(said, done.length, verb, tail),
    undo: async () => {
      const out = [];
      if (last.undo) out.push(await last.undo());
      else {
        for (const [to, g] of groupBy(known.map(o => [o.from, o.id]))) out.push(await api.move(g, to));
        if (known.length < done.length) notify(`${done.length - known.length} message(s) had no known origin folder and stayed in ${dest.name}`, { info: true });
      }
      recount(out, () => dest.id, o => o.from);
      came(); place(id => origin.get(id));
      return out.flat();
    },
    redo: async () => { last = await api.move(done.map(o => o.id), dest.id, { from }); recount(last, o => o.from, () => dest.id); went(); place(() => dest.id); return last; } };
}

// A label added or taken off (a provider with labels as well as folders: api.label), the message
// staying where it is; the label's count follows.
async function labelRows(given, labelId, on) {
  const rows = current(given);
  const r = await api.label(rows.map(m => m.id), labelId, on);
  const okSet = new Set(r.ok), done = rows.filter(m => okSet.has(m.id));
  const note = has => { for (const m of new Set([...given, ...done])) if (okSet.has(m.id)) m.labelIds = has ? [...new Set([...(m.labelIds || []), labelId])] : (m.labelIds || []).filter(l => l !== labelId); };
  // The label's count, for the messages whose label this changed (ids), now and on an undo or redo.
  const changed = done.filter(m => !!m.labelIds?.includes(labelId) !== on);
  const recount = (ids, adds) => {
    for (const m of current(changed)) if (ids.includes(m.id)) bumpFolder(labelId, adds ? 1 : -1, m.flags?.read ? 0 : (adds ? 1 : -1));
    updateFolderCounts();
  };
  recount(r.ok, on);
  note(on);
  if (state.view.kind === "folder" && state.view.folderId === labelId && done.length) listDirty.add(labelId);
  const named = done.filter(m => m.headers);
  return { ...r, done, touches: r.ok.map(id => `m:${id}:folder`), about: (verb, tail = "") => aboutMessages(named, r.ok.length, verb, tail),
    undo: async () => { const out = await api.label(r.ok, labelId, !on); recount(out.ok, !on); note(!on); return out; },
    redo: async () => { const out = await api.label(r.ok, labelId, on); recount(out.ok, on); note(on); return out; } };
}
// The ids among these that an action of the user's has changed since t (an entry of the undo
// history done since then), which a rule's run then leaves alone.
function touchedSince(ids, t) {
  const want = new Set(ids), out = new Set();
  for (const e of hist.entries) if (e.done && !e.auto && e.at >= t) for (const k of e.touches || []) { const id = k.split(":")[1]; if (k.startsWith("m:") && want.has(id)) out.add(id); }
  return out;
}

// A change the app makes by itself (a rule's run) takes its turn among the user's own: it waits
// while one of those runs, where a key pressed meanwhile would be dropped.
// arrival: the change is a rule's on new mail, whose filing moves what is new with the mail.
async function inTurn(change, { arrival = false } = {}) {
  for (let tries = 0; tries < 600; tries++) {
    if (busy) { await pause(100); continue; }
    let ran = false, out, failed = null;
    await run(async () => {
      ran = true;
      const before = arrival ? unreadNow() : null;
      try { out = await change(); } catch (e) { failed = e; }
      if (before) grew(before, true);
    });
    if (!ran) continue;
    if (failed) throw failed;
    return out;
  }
  throw new Error("The mail tab is busy. Try again in a moment.");
}

// The rows for ids an action is given: the list's, the open message's, and a stub for any other.
const rowsFor = ids => { const rows = rowsOrOpen(ids), have = new Set(rows.map(m => m.id)); return rows.concat(ids.filter(id => !have.has(id)).map(id => ({ id }))); };

async function doSetRead(ids, read) {
  if (!ids.length) return;
  try {
    const c = await setFlagRows(rowsFor(ids), "read", read);
    status(`marked ${plural(c.ok.length, "message")} ${read ? "read" : "unread"}`, { ms: c.ms }); partial(c, "mark");
    pushUndo({ label: c.about("mark", read ? " read" : " unread"), count: c.ok.length, touches: c.touches, undo: c.undo, redo: c.redo });
  } catch (e) { handleError(e, "mark"); }
}

async function doSetStarred(ids, flagged) {
  if (!ids.length) return;
  try {
    const c = await setFlagRows(rowsFor(ids), "flagged", flagged);
    status(`${flagged ? "starred" : "unstarred"} ${plural(c.ok.length, "message")}`, { ms: c.ms }); partial(c, "star");
    pushUndo({ label: c.about(flagged ? "star" : "unstar"), count: c.ok.length, touches: c.touches, undo: c.undo, redo: c.redo });
  } catch (e) { handleError(e, "star"); }
}

// The history's words and the status line's for each kind of move.
const MOVE_WORDS = where => ({ move: ["move", ` to ${where}`], archive: ["archive"], delete: ["delete"], spam: ["mark", " as spam"], notspam: ["mark", " not spam"], undelete: ["restore", ` to ${where}`] });
const MOVE_SAID = (n, where) => ({ move: `moved ${n} to ${where}`, archive: `archived ${n}`, delete: `deleted ${n}`, spam: `marked ${n} as spam`, notspam: `marked ${n} not spam, moved to Inbox`, undelete: `restored ${n} to ${where}` });

async function doMove(ids, folderId, verb = "move") {
  if (!ids.length) return;
  const dest = state.byId.get(String(folderId)); if (!dest) { status("unknown destination folder", { blink: true }); return; }
  try {
    const c = await moveRows(rowsOrOpen(ids), dest);
    if (!c) { status(`already in ${folderName(dest)}`, { blink: true }); return; }
    const where = folderName(dest).split("/").pop();
    status(MOVE_SAID(plural(c.moved, "message"), where)[verb], { ms: c.ms }); partial(c, verb);
    pushUndo({ label: c.about(...MOVE_WORDS(where)[verb]), reopen: c.reopen, count: c.moved, touches: c.touches, undo: c.undo, redo: c.redo });
  } catch (e) { handleError(e, verb); }
}

// ---------- contacts mirror the mail that is kept ----------
// Mail in Trash and Spam is not mail with a person (a person's search leaves both out). When
// messages go there, each address in them that the book knows is looked up, a little after and one
// at a time, and forgotten if no mail with it is left (the ones the user pinned or hid, and the
// ones mail was copied to, stay: contacts.forget). When messages come back out, their addresses
// are learned again as a scan would have learned them. Undo and redo of such a move do the same,
// so a delete undone leaves the book as it was.
const outOfMail = f => ["TRASH", "BULK"].includes(folderType(f));
const CHECK_MAX = 200, CHECK_GAP = 300, CHECK_AFTER = 1500;
const toCheck = new Set();
let checking = false;
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const addressesOf = msgs => [...new Set(msgs.flatMap(m => [...(m.headers?.from || []), ...(m.headers?.to || []), ...(m.headers?.cc || [])]).map(a => (a.email || "").toLowerCase()).filter(Boolean))];
function mailLeft(msgs) {
  for (const e of addressesOf(msgs)) if (toCheck.size < CHECK_MAX) toCheck.add(e);
  if (!checking && toCheck.size) checkContacts();
}
async function mailBack(msgs) {
  for (const e of addressesOf(msgs)) toCheck.delete(e);
  try { await contacts.learn(msgs); } catch (e) { console.error("contacts", e); }
  if (people.isShown()) people.reload();
}
async function checkContacts() {
  checking = true;
  let forgot = 0;
  try {
    await pause(CHECK_AFTER);               // the move has reached the provider's search by then
    while (toCheck.size) {
      const email = toCheck.values().next().value;
      toCheck.delete(email);
      const known = await contacts.lookup(email);
      if (!known || known.copied || known.given || known.added) continue;     // not in the book, or kept whatever a search says: nothing to ask
      let left;
      try { left = (await api.search(api.queries.person(email), 1)).messages?.length > 0; } catch { continue; }   // not known: it stays
      if (!left && !toCheck.has(email)) forgot += (await contacts.forget([email])).length;
      await pause(CHECK_GAP);
    }
  } catch (e) { console.error("contacts", e); }
  finally { checking = false; }
  if (forgot && people.isShown()) people.reload();
}

// Spam is a move to the spam folder (the provider's filter learns from the move); Not spam moves to Inbox.
const inSpamView = () => state.view.kind === "folder" && folderType(state.byId.get(state.view.folderId)) === "BULK";
async function doSpam(ids) {
  const msgs = byIds(ids);
  const allSpam = msgs.length && msgs.every(m => folderType(state.byId.get(m.folder?.id)) === "BULK");
  if (inSpamView() || allSpam) { await doMove(ids, inboxId(), "notspam"); return; }
  const bulk = folderByType("BULK"); if (!bulk) { status("no Spam folder", { blink: true }); return; }
  await doMove(ids, bulk.id, "spam");
}

async function doArchive(ids) {
  const f = folderByType("ARCHIVE"); if (!f) { status("no Archive folder", { blink: true }); return; }
  await doMove(ids, f.id, "archive");
}

// Undelete moves the reader's message from Trash to Inbox: Trash keeps no record of where a
// message came from, and Inbox is where it is found again.
const rowInTrash = m => folderType(state.byId.get(m?.folder?.id)) === "TRASH";
// The types of the folders a row is in: its own, else the one listed, and in Gmail every label it
// carries (rows name every folder they are in: labelIds).
const rowTypes = m => [state.byId.get(m?.folder?.id) || state.byId.get(state.view.folderId), ...(m?.labelIds || []).map(id => state.byId.get(id))].map(folderType);
// A draft is one wherever it is listed: in Drafts, a search, Starred or a conversation, and under
// a label it carries beside Drafts. One in Trash or Spam is mail that was deleted, not a message
// being written.
const rowIsDraft = m => {
  const types = rowTypes(m);
  return types.includes("DRAFT") && !types.includes("TRASH") && !types.includes("BULK");
};
// Archive, Move and Spam are for mail that was sent or received: a draft is edited or deleted.
// Why act is not done to the messages ids, when a draft is among them, else "". The menu of such
// messages leaves the three out, the toolbar greys them out, and a key or a drop says why.
const NOT_DRAFTS = { archive: "archived", move: "moved", spam: "marked as spam" };
function draftWhy(ids, act) {
  const done = NOT_DRAFTS[act], n = ids.length, k = done ? byIds(ids).filter(rowIsDraft).length : 0;
  return !k ? "" : n === 1 ? `a draft is not ${done}` : k === n ? `drafts are not ${done}` : `drafts are not ${done}; ${k} of the ${n} selected ${k === 1 ? "is a draft" : "are drafts"}`;
}
// u marks the messages read while one of them is unread, and unread once all are read; s stars and
// unstars the same way. The toolbar's buttons name what the key would do.
const readWay = rows => !rows.length || rows.some(m => !m.flags?.read);
const starWay = rows => !rows.length || rows.some(m => !m.flags?.flagged);
// The messages of rows a switch changes: those whose flag (read, flagged) is not on yet, or not off.
const toSwitch = (rows, flag, on) => rows.filter(m => !!m.flags?.[flag] !== on).map(m => m.id);
const doUndelete = id => doMove([id], inboxId(), "undelete");

// Delete moves to Trash. It deletes for good, after a question, only while Trash itself is on
// screen: its folder, or a search in it whose messages asked for are all in Trash.
function deletesForGood(ids) {
  const trash = folderByType("TRASH"), v = state.view;
  return !!trash && (v.kind === "folder" ? v.folderId === trash.id : !!v.scope?.ids?.includes(trash.id) && byIds(ids).every(m => m.folder?.id === trash.id));
}
async function doDelete(ids) {
  if (!ids.length) return;
  const trash = folderByType("TRASH"); if (!trash) { status("no Trash folder", { blink: true }); return; }
  if (!deletesForGood(ids)) { await doMove(ids, trash.id, "delete"); return; }
  ids = byIds(ids).filter(m => m.folder?.id === trash.id).map(m => m.id);
  if (!ids.length) { status("nothing in Trash selected", { blink: true }); return; }
  if (!confirm(`Permanently delete ${plural(ids.length, "message")} from Trash? This cannot be undone.`)) return;
  try {
    const r = await api.deleteForever(ids);
    for (const m of byIds(r.ok)) bumpFolder(trash.id, -1, m.flags?.read ? 0 : -1);
    removeLocal(r.ok); updateFolderCounts();
    status(`permanently deleted ${plural(r.ok.length, "message")}`, { ms: r.ms }); partial(r, "delete");
  } catch (e) { handleError(e, "delete"); }
}

function runAction(act) {
  const ids = targetIds(), rows = byIds(ids), why = draftWhy(ids, act);
  if (why) { status(why, { blink: true }); return; }
  switch (act) {
    case "archive": return run(() => doArchive(ids));
    case "delete": return run(() => doDelete(ids));
    case "move": return openMovePicker(ids);
    case "read": { const on = readWay(rows); return run(() => doSetRead(rows.length ? toSwitch(rows, "read", on) : ids, on)); }
    case "star": { const on = starWay(rows); return run(() => doSetStarred(rows.length ? toSwitch(rows, "flagged", on) : ids, on)); }
    case "spam": return run(() => doSpam(ids));
    case "undo": if (pendingSends.length) return cancelSend(); return run(undo);
    case "redo": return run(redo);
  }
}

// ---------- context menu ----------
// The message menu's grey() while it is open: the toolbar's actions in it are greyed out while
// one runs, as on the toolbar, and come back when it is done.
let msgMenu = null;
function greyBusy() { for (const act of [...[...$("toolbar").querySelectorAll("button[data-act]")].map(b => b.dataset.act), "unread", "unstar", "undelete"]) msgMenu?.(act, busy ? "Waiting for the action under way to finish" : ""); }
// The menu holds what is for the messages it opens on. What a message is comes from the folder it
// lies in, not from the view, which in a search, Starred and a conversation lists messages of
// several folders. With several selected, an item acts on all of them, its label counting them, so
// it is there when it is for every one of them; one that is for a single message (its conversation,
// a draft's editing) or for one person (when theirs differ) is not in it. An item that is for them
// but cannot be done now is greyed out, with the reason.
function showContextMenu(x, y) {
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
    ...(who ? [["find", outgoing ? "Find all to" : "Find all from", "", whoTitle], ["about", outgoing ? "About recipient..." : "About sender...", "", whoTitle]] : [])];
  const rule = several ? [`Create rule from messages${n}...`, `A rule for ${rulePeople(rows).outgoing ? "your mail to any of their recipients" : "mail from any of their senders"}`]
    : ["Create rule from message...", "A rule for mail like this: from its mailing list, or its sender"];
  const more = [...near, ...(drafts ? [] : [...(near.length ? [null] : []), ["rule", rule[0], "", rule[1]], ["rules", `Run rules${n}...`, "", "Run the rules that are on over these messages; they say what they would do first"]])];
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
  msgMenu = openMenu(x, y, items, act => {
    if (act === "edit") { const i = state.messages.findIndex(m => m.id === first.id); if (i < 0) status("that draft is no longer listed", { blink: true }); else editDraft(i); }
    else if (act === "print") printMessages(ids);
    else if (act === "undelete") run(() => doMove(ids, inboxId(), "undelete"));
    else if (act === "read" || act === "unread") run(() => doSetRead(flip[act], act === "read"));
    else if (act === "star" || act === "unstar") run(() => doSetStarred(flip[act], act === "star"));
    else if (act === "about") openCard({ getBoundingClientRect: () => ({ left: x, top: y, bottom: y }) }, who.email, who.name || "");
    else if (act === "find") findFrom(who.email, outgoing ? "to" : "from");
    else if (act === "conversation") showConversation(state.messages[state.selected]);
    else if (act === "rule" && several) createRuleFromMany(rows);
    else if (act === "rule") createRuleFrom(state.messages[state.selected] || first);
    else if (act === "rules") runRules({ rows, where: ids.length > 1 ? `the ${ids.length} messages selected` : "this message" });
    else if ((act === "reply" || act === "replyAll" || act === "forward") && several) composeMany(act, ids);
    else if (act === "reply" || act === "replyAll" || act === "forward") answerRow(state.selected, act);
    else runAction(act);
  });
  greyBusy();
  greyIdleRules(msgMenu);
}
// Run rules... greyed out in a menu just opened (grey: its openMenu's answer) when no rule would
// run, with the reason.
function greyIdleRules(grey) { rulerun.idleWhy().then(why => { if (why) grey("rules", why); }).catch(() => {}); }
// A context menu at (x, y). items: [action, label, shortcut, tooltip, disabled], or null for a
// separator. A disabled item is greyed out, and a click on it leaves the menu open. Answers
// grey(action, why): the item greyed out in place, with why as its tooltip, or with why "" no
// longer greyed and with the tooltip it was given, if it was not given greyed, for what is learned
// while the menu is open; nothing once the menu has closed or another has opened.
let menuToken = 0;
// items: [act, label, key, title, off (greyed out), checked (true or false: an item that is checked
// or not, which a check mark shows)] or null for a line between them.
function openMenu(x, y, items, onPick) {
  const ctx = $("ctx"), token = ++menuToken;
  const cls = it => [it[4] ? "off" : "", it[5] ? "on" : ""].filter(Boolean).join(" ");
  ctx.innerHTML = items.map(it => it ? `<div data-act="${it[0]}"${cls(it) ? ` class="${cls(it)}"` : ""}${it[4] ? ' aria-disabled="true"' : ""}${typeof it[5] === "boolean" ? ` role="menuitemcheckbox" aria-checked="${it[5]}"` : ""}${it[3] ? ` title="${esc(it[3])}"` : ""}><span>${esc(it[1])}</span>${it[2] ? `<kbd>${esc(it[2])}</kbd>` : ""}</div>` : "<hr>").join("");
  ctx.classList.toggle("checks", items.some(it => typeof it?.[5] === "boolean"));
  ctx.classList.remove("hidden");
  ctx.style.left = Math.min(x, innerWidth - ctx.offsetWidth - 4) + "px";
  ctx.style.top = Math.min(y, innerHeight - ctx.offsetHeight - 4) + "px";
  ctx.onclick = e => { const a = e.target.closest("[data-act]"); if (a?.classList.contains("off")) return; hideContextMenu(); if (a) onPick(a.dataset.act); };
  return (act, why) => {
    const el = token === menuToken && !ctx.classList.contains("hidden") && ctx.querySelector(`[data-act="${act}"]`);
    if (!el) return;
    el.classList.toggle("off", !!why);
    const it = items.find(it => it?.[0] === act), own = (it && !it[4] && it[3]) || "";
    if (why) { el.setAttribute("aria-disabled", "true"); el.title = why; } else { el.removeAttribute("aria-disabled"); if (own) el.title = own; else el.removeAttribute("title"); }
  };
}
function hideContextMenu() { $("ctx").classList.add("hidden"); }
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
const TOP_LEVEL = { id: "", name: "Folders" };
function openMovePicker(ids, folder = null) {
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
    moveTargets = state.folders.filter(f => !isHidden(f)).filter(f => !filter || folderName(f).toLowerCase().includes(filter)).sort(byName);
  } else {
    const cur = state.view.kind === "folder" ? state.view.folderId : null;
    moveTargets = state.folders.filter(f => !isHidden(f) && f.id !== cur && takesMove(f))
      .filter(f => !filter || folderName(f).toLowerCase().includes(filter)).sort(byName);
  }
  moveKb = 0;
  $("move-list").innerHTML = moveTargets.map((f, i) => `<div data-i="${i}" class="${i === moveKb ? "kb" : ""}">${esc(f === TOP_LEVEL ? f.name : folderName(f))}</div>`).join("");
}
function closeMovePicker() { $("movebox").classList.add("hidden"); if (movePick) { movePick = null; $("rule").querySelector("[data-k], button")?.focus(); } else $("list").focus(); }
function pickMove(t) {
  const ids = moveIds, folder = moveFolderOf, pick = movePick; movePick = null; closeMovePicker();
  if (pick) pick(t); else if (folder) moveFolder(folder, t); else run(() => doMove(ids, t.id));
}
// The picker for a folder a rule names (placeholder: what it is for), which hands it to onPick.
function pickFolder(placeholder, onPick) {
  moveIds = []; moveFolderOf = null; movePick = onPick;
  $("movebox").classList.remove("hidden");
  $("move-filter").value = "";
  $("move-filter").placeholder = placeholder;
  renderMoveList();
  $("move-filter").focus();
}
function wireMovePicker() {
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

// ---------- navigation ----------
// Each folder (and Starred) remembers, for this session, the highlighted message, the selection,
// the message open in the reader and the list's scroll position; returning to it restores them.
// A folder not visited yet opens with nothing selected and an empty reader. A search or a
// conversation keeps them on itself, for the way back to it (openBack); a search made again is a
// new one.
const viewMemory = new Map();
const viewKey = v => v.kind === "folder" ? `f:${v.folderId}` : v.starred ? "starred" : null;
function leaveView() {
  if (state.view.kind === "files") showFilesPane(false);   // Files remembers its own selection
  if (state.view.kind === "contacts") showPeoplePane(false);   // and so does Contacts
  if (state.view.kind === "rules") showRulesPane(false);        // and Rules
  const key = viewKey(state.view);
  if (!key && state.view.kind !== "search" && state.view.kind !== "conversation") return;
  const mem = { cursorId: state.messages[state.selected]?.id ?? null, marked: [...state.marked], openId: state.openId, scrollTop: $("rows").scrollTop };
  if (key) viewMemory.set(key, mem); else state.view.memory = mem;
}
function restoreView() {
  const key = viewKey(state.view), mem = key ? viewMemory.get(key) : state.view.memory;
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

async function openFolder(id) {
  const from = focusWhere();
  leaveView();
  state.prevView = state.view;
  state.view = { kind: "folder", folderId: id, term: "" };
  $("search").value = "";
  scopeOff = false; updateScopeChip();
  showNew();
  renderFolders();
  const v = state.view;
  await loadList("fresh");
  if (state.view === v) restoreView();
  focusListIfStill(from);
}

// Attachments of a folder (its menu: Show attachments): their own list in the message list's
// place (files.js), with the folder highlighted in the tree, until another view is opened (Esc:
// the folder's messages). The message list is emptied, so message actions find nothing to act
// on; the reader shows a selected attachment's message.
function showFilesPane(on) {
  $("app").classList.toggle("files-view", on);
  if (on) files.resume(); else files.hide();
}
// id: a folder's, or STARRED for the starred mail of every folder.
async function openFiles(id) {
  if (id !== STARRED && !state.byId.has(id)) return;
  const from = focusWhere();
  leaveView();
  state.prevView = state.view;
  state.view = { kind: "files", folderId: null, of: id, term: "" };
  nextList();               // a message list still loading is not wanted now
  Object.assign(state, { messages: [], selected: -1, anchor: -1, more: false, elseN: 0, loading: false });
  state.marked.clear();
  $("search").value = "";
  scopeOff = false; updateScopeChip();
  renderFolders(); renderList(); clearReader();
  $("app").classList.add("files-view");
  const v = state.view;
  await files.show(id);
  if (state.view === v) focusListIfStill(from);
}
// The Files hooks: the provider's search in the folder (and its subfolders), and the app's reader,
// menus, dates and errors.
function filesScope(id, withSubs) {
  if (id === STARRED) return { name: "Starred", full: "Starred", ids: [], include: { starred: true }, subs: 0 };
  const f = state.byId.get(id); if (!f) return null;
  const subs = subfolders(f).filter(x => !isHidden(x)), ids = [f.id, ...(withSubs ? subs.map(x => x.id) : [])];
  return { name: folderName(f).split("/").pop(), full: folderName(f), ids, include: { ids }, subs: subs.length };
}
// The subfolder a file's message is in, named only when the message is not in the folder itself.
// A row names the folder it is shown in (folder); where a message can be in several folders at
// once, the row names them all (labelIds), and its folder may be one outside the list, such as Inbox.
function filesWhere(m, id) {
  // starred mail is of every folder: each file names its message's
  if (id === STARRED) { const own = state.byId.get(m.folder?.id); return own ? folderName(own).split("/").pop() : ""; }
  const f = state.byId.get(id); if (!f) return "";
  const at = [m.folder?.id, ...(m.labelIds || [])].map(x => state.byId.get(x)).filter(x => x && sameAcct(x, f));
  if (at.some(x => x.id === id)) return "";
  const sub = at.find(x => x.name.startsWith(f.name + "/"));
  return sub ? folderName(sub).split("/").pop() : "";
}
const outgoingRow = m => ["SENT", "DRAFT"].includes(folderType(state.byId.get(m.folder?.id)));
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

// Contacts (the sidebar's Contacts row, g c): the address book in the message list's place and the
// selected person's page in the reader's (people.js), until another view is opened. The message
// list is emptied, so message actions find nothing to act on. Esc leaves for the view it was
// opened from (back); a search begun here comes back here. However it is left, it is shown again
// as it was.
function showPeoplePane(on) {
  if (!on) people.hide();          // while its list is still laid out, so it can note its place
  $("app").classList.toggle("contacts-view", on);
  if (on) people.resume();
}
// opts: { select: an address to show, filter: text for the filter box }
async function openContacts(opts = {}) {
  const cur = state.view;
  if (cur.kind === "contacts") { await people.show(opts); people.focusFilter(); return; }
  let back = cur.kind === "search" && !cur.starred ? cur.back : cur;
  if (back?.kind === "contacts") back = back.back;
  leaveView();
  state.prevView = cur;
  state.view = { kind: "contacts", folderId: null, term: "", back };
  nextList();               // a message list still loading is not wanted now
  Object.assign(state, { messages: [], selected: -1, anchor: -1, more: false, elseN: 0, loading: false });
  state.marked.clear();
  $("search").value = "";
  scopeOff = false; updateScopeChip();
  renderFolders(); renderList(); clearReader();
  $("app").classList.add("contacts-view");
  const v = state.view;
  await people.show(opts);
  if (state.view === v && !compose.isOpen()) { if (opts.filter !== undefined) people.focusFilter(); else people.focus(); }
}
// Rules (the sidebar's Rules row, g r): the rules in the message list's place and the editor of
// the one selected in the reader's (ruleview.js), until another view is opened, as Contacts is.
// Esc leaves for the view it was opened from (back); however it is left, it is shown again as it was.
function showRulesPane(on) {
  if (!on) ruleview.hide();
  $("app").classList.toggle("rules-view", on);
  if (on) ruleview.resume();
}
// opts: { select: a rule's id, make: a rule to make and show (rules.TEMPLATES, fromMessage, fromSearch), tab }
async function openRules(opts = {}) {
  const cur = state.view;
  if (cur.kind === "rules") { await ruleview.show(opts); return; }
  let back = cur.kind === "search" && !cur.starred ? cur.back : cur;
  if (back?.kind === "rules") back = back.back;
  leaveView();
  state.prevView = cur;
  state.view = { kind: "rules", folderId: null, term: "", back };
  nextList();               // a message list still loading is not wanted now
  Object.assign(state, { messages: [], selected: -1, anchor: -1, more: false, elseN: 0, loading: false });
  state.marked.clear();
  $("search").value = "";
  scopeOff = false; updateScopeChip();
  renderFolders(); renderList(); clearReader();
  $("app").classList.add("rules-view");
  const v = state.view;
  await ruleview.show(opts);
  if (state.view === v && !compose.isOpen() && !opts.make) ruleview.focus();
}
const refOf = f => ({ id: f.id, path: f.name, type: rules.typeOf(f) });
// Whether a message is the user's own (in Sent or Drafts), by its folder, else the one viewed.
const ownMail = m => ["SENT", "DRAFT"].includes(folderType(state.byId.get(m.folder?.id) || state.byId.get(state.view.folderId)));
// Whether a message is in Spam, the same way: a rule made from it is for spam (see rules.fromMessage).
const spamMail = m => folderType(state.byId.get(m.folder?.id) || state.byId.get(state.view.folderId)) === "BULK";
// A rule for mail like a message (its menu's Create rule from message): its mailing list, read from
// its headers, or its sender.
async function createRuleFrom(m) {
  if (!m) return;
  const outgoing = ownMail(m);
  let headers = m.headers?.all || null;
  if (!headers && !outgoing) { try { headers = await api.headers(m); } catch { headers = null; } }
  openRules({ make: rules.fromMessage(m, headers, { outgoing, spam: !outgoing && spamMail(m) }) });
}
// Whom a rule made from several messages (rows) names, each once: the senders of those that came
// to the user, or where all are the user's own, the people they went to (outgoing). spam: all
// that came to the user are in Spam.
function rulePeople(rows) {
  const incoming = rows.filter(m => !ownMail(m)), outgoing = !incoming.length, seen = new Set();
  const people = (outgoing ? rows.map(m => m.headers?.to?.[0]) : incoming.map(m => m.headers?.from?.[0]))
    .filter(p => p?.email && !seen.has(p.email.toLowerCase()) && seen.add(p.email.toLowerCase()));
  return { people, outgoing, spam: !outgoing && incoming.every(spamMail) };
}
// A rule for mail from any of the senders of messages (their menu's Create rule from messages).
function createRuleFromMany(rows) {
  const { people, outgoing, spam } = rulePeople(rows);
  openRules({ make: rules.fromPeople(people, { outgoing, spam }) });
}
// The rules that are on, run over a folder's newest mail (refs) or over messages (rows), once the
// user has seen what they would do. where: what they run over, in words.
async function runRules({ refs = null, rows = null, where }) {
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
// The user's own addresses (the account's and the ones it sends as), which rules read: mail addressed
// to the user, the user's own mail, which they never answer.
let ownAddresses = new Set();
async function refreshOwn() {
  const own = [$("account").textContent];
  try { own.push(...(await api.accounts()).accounts.map(a => a.email)); } catch { /* the account's own is enough */ }
  ownAddresses = new Set(own.filter(Boolean).map(e => e.toLowerCase()));
}

// The view a search, Contacts or a conversation was opened from, shown again. A folder's
// attachments give way to the folder's messages.
function openBack(b) {
  if (b?.kind === "contacts") openContacts();
  else if (b?.kind === "rules") openRules();
  else if (b?.starred) openStarred();
  else if (b?.kind === "search" || b?.kind === "conversation") reopen(b);
  else if (b?.kind === "files" && b.of === STARRED) openStarred();
  else openFolder((b?.kind === "files" ? b.of : b?.folderId) || inboxId());
}
// A search or a conversation shown again as it was left: loaded afresh, with the highlighted
// message, the selection, the open message and the place in the list it had.
async function reopen(v) {
  const from = focusWhere();
  leaveView();
  state.prevView = state.view;
  state.view = v;
  $("search").value = v.kind === "search" ? v.term : "";
  scopeOff = v.kind === "search" && !v.scope; updateScopeChip();
  renderFolders();
  await loadList("fresh");
  if (state.view === v) restoreView();
  focusListIfStill(from);
}
const peopleHooks = {
  write: list => writeTo(list),
  mailWith: (email, openId) => searchPerson(email, openId),
  find: (emails, field) => findFrom(emails, field),
  recent: (email, count) => api.search(api.queries.person(email), count),
  draft: m => folderType(state.byId.get(String(m.folder?.id))) === "DRAFT",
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
// What Contacts says above its list while the book's first build is under way; "" once it is built.
// A provider that paces the build (api.LIMITS.scanAfter) takes a long while over it.
async function contactsNote() {
  if (await contacts.isBuilt()) return "";
  const sofar = buildProgress("");
  return `Contacts is still being built from your message headers${api.LIMITS.scanAfter ? ", a little at a time while you are not using the app" : ""}.${sofar ? ` ${sofar[0].toUpperCase()}${sofar.slice(1)}.` : ""} The addresses learned so far are listed and can be used; come back later for the complete list.`;
}
// How far the first build has come, for the status line and Contacts' notice: the message headers
// read of those there are to read (only headers are read, and the count says so: what, unless the
// sentence before it has said it) and, for a build that runs on without waiting for the user to be
// away, how long is left at the pace it has kept since it started here. "" before its first step.
let building = null;             // { read, total, from: read when the build started here, at: when that was (ms) }
function buildProgress(what = " message headers") {
  if (!building) return "";
  const { read, total, from, at } = building, secs = (Date.now() - at) / 1000;
  if (!total) return `${read.toLocaleString()}${what} read`;
  const counts = `${read.toLocaleString()} of ${total.toLocaleString()}${what} read`;
  if (api.LIMITS.scanAfter || secs < 5 || read <= from || read >= total) return counts;
  const left = (total - read) / ((read - from) / secs);
  return `${counts}, ${left < 50 ? "less than a minute" : `about ${Math.max(1, Math.round(left / 60))} min`} left`;
}

const STARRED = "starred";
const STARRED_Q = api.queries.starred();
const STARRED_MAX = 500;

// A search reports no total, so the count is the length of the starred list itself.
let starredCounting = null;
function refreshStarredCount() {
  if (starredCounting) { starredCounting.again = true; return; }
  starredCounting = { again: false };
  // a provider that keeps the count itself (Gmail) answers it exactly; otherwise it is a search, capped
  const counted = api.starredCount ? api.starredCount().then(n => ({ n, exact: true })) : api.search(STARRED_Q, STARRED_MAX).then(r => ({ n: r.messages.length, exact: false }));
  counted
    .then(r => { state.starredCount = r.n; state.starredExact = r.exact; updateFolderCounts(); })
    .catch(() => {})
    .finally(() => { const again = starredCounting.again; starredCounting = null; if (again) refreshStarredCount(); });
}
async function openStarred() {
  const from = focusWhere();
  leaveView();
  state.prevView = state.view;
  state.view = { kind: "search", folderId: null, term: "Starred", raw: STARRED_Q, starred: true };
  $("search").value = "";
  scopeOff = false; updateScopeChip();
  renderFolders();
  const v = state.view;
  await loadList("fresh");
  if (state.view === v) restoreView();
  focusListIfStill(from);
}

// ---------- conversation ----------
// A message's conversation (its menu: Show conversation, or w) in place of the list: its messages
// in every folder but Spam and Trash, as the provider counts them (conversation()), each row with
// its folder, in tree order (thread.js) and with no days between. The message it was shown for stays
// highlighted and open. A poll that sees a change refreshes it (actOnChanges), and Esc goes back to
// the view it was shown from (openBack).
async function showConversation(m) {
  if (!m) return;
  const from = focusWhere();
  const cur = state.view;
  leaveView();
  state.prevView = cur;
  state.view = { kind: "conversation", folderId: null, term: "", message: m, back: cur.kind === "conversation" ? cur.back : cur };
  $("search").value = "";
  scopeOff = false; updateScopeChip();
  renderFolders();
  const v = state.view;
  await loadList("fresh");
  if (state.view !== v) return;
  const i = state.messages.findIndex(x => x.id === m.id);
  // the message is open in the reader already, or opens there now, unless a message is being written
  if (i >= 0) { select(i); if (state.openId !== m.id && !compose.isOpen()) open(i, "auto"); }
  focusListIfStill(from);
}
// The rows of a conversation in tree order, each with its depth. The message it was shown for is
// among them, also when the provider leaves it out (it is in Spam or Trash): on the first load,
// and then for as long as the list holds it.
function conversationRows(rows, m, mode) {
  const all = [...rows], anchor = rows.some(x => x.id === m.id) ? null : mode === "fresh" ? m : state.messages.find(x => x.id === m.id);
  if (anchor) { const { depth, ...row } = anchor; all.push(row); }
  return arrange(all, api.refsOf).map(({ row, depth }) => ({ ...row, depth }));
}
// A conversation is named by the subject of its first message, without the Re: and Fwd: of replies.
const conversationName = () => `Conversation: ${plainSubject((state.messages[0] || state.view.message)?.headers?.subject).replace(/^(\s*(re|fwd?|fw)\s*:\s*)+/i, "") || "(no subject)"}`;

// ---------- search scope ----------
// A search covers the folder being viewed and its subfolders (or Starred), shown as a chip in
// the search box. The chip toggles to all mail; Shift+Enter always searches all mail.
const ELSEWHERE_MAX = 50;
let scopeOff = false;

function scopeOfView(v = state.view) {
  if (v.starred || (v.kind === "files" && v.of === STARRED)) return { starred: true, name: "Starred" };
  if (v.kind === "search") return v.scope || (v.back ? scopeOfView(v.back) : null);
  const f = state.byId.get(v.kind === "files" ? v.of : v.folderId);
  if (!f) return null;
  const subs = subfolders(f).filter(x => !isHidden(x));
  return { id: f.id, name: folderName(f).split("/").pop(), full: folderName(f), ids: [f.id, ...subs.map(x => x.id)], subs: subs.length };
}

function updateScopeChip() {
  const chip = $("search-scope"), s = scopeOfView();
  chip.classList.toggle("hidden", !s);
  if (!s) return;
  chip.classList.toggle("off", scopeOff);
  chip.textContent = scopeOff ? "All mail" : `in ${s.name}`;
  chip.title = scopeOff ? `Searching all mail. Click to search only ${s.full || s.name}.`
    : `Searching ${s.full || s.name}${s.subs ? ` and ${s.subs} subfolder${s.subs === 1 ? "" : "s"}` : ""}. Click (or Backspace in an empty box) for all mail; Shift+Enter searches all mail.`;
}

async function doSearch(term, everywhere = false) {
  const from = focusWhere();
  term = term.trim();
  if (!term) return;
  let ast;
  try { ast = parse(term); check(ast, api.dialect); } catch (e) { notify(`Could not search: ${e.message}.`); return; }
  if (!ast) { status("nothing to search for", { blink: true }); return; }
  const scope = everywhere || scopeOff ? null : scopeOfView();
  // a search from a search returns where the first one came from; Starred is a place of its own
  const back = state.view.kind === "search" && !state.view.starred ? state.view.back : state.view;
  leaveView();
  state.prevView = state.view;
  state.view = { kind: "search", folderId: null, term, scope, back };
  $("search").value = term;
  if (everywhere) scopeOff = true;
  renderFolders();
  updateScopeChip();
  await loadList("fresh");
  focusListIfStill(from);
}

// ---------- keyboard ----------
// + - 0 zoom what the reader's place shows: a contact's recent messages in Contacts, else the message.
const zoomPane = dir => state.view.kind === "contacts" && !compose.isOpen() ? zoomContact(dir) : zoomMessage(dir);
let pendingG = false;
const modals = ["help", "settings", "movebox", "promptbox", "printbox"];
// On a Mac, shortcuts shown as Ctrl+X are labelled as the Command key the user presses.
const IS_MAC = /^mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
function macLabels() {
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
function onKey(e) {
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
    else if (e.key === "Backspace" && !$("search").value && scopeOfView() && !scopeOff) { scopeOff = true; updateScopeChip(); }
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
  if (onButton && (e.key === "Enter" || e.key === " ")) return;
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
function answerOpen(mode) {
  if (readerRow && state.openId === readerRow.id && rowIsDraft(readerRow)) status("a draft is edited, not answered", { blink: true });
  else startCompose(mode);
}

// ---------- theme / settings ----------
function toggleTheme() {
  const wasSystem = settings.theme === "system";
  settings.theme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  applySettings(); saveSettings();
  status(`${settings.theme} theme${wasSystem ? "; Follow system is off (Settings turns it back on)" : ""}`);
}

function openSettings(show) {
  $("settings").classList.toggle("hidden", !show);
  if (show) { showAwakeSteps(false); renderAwake(); renderContactsRow(); syncKeepBox(); }
}

function wireSettings() {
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
function wireSplitters() {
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
    if (settings.layout === "horizontal") {
      const top = $("top").getBoundingClientRect().bottom;
      settings.listH = Math.max(15, Math.min(85, Math.round((ev.clientY - top) / app.clientHeight * 100)));
    } else {
      settings.listW = Math.max(200, Math.min(app.clientWidth - settings.folderW - 300, ev.clientX - settings.folderW - 5));
    }
  });
}

// ---------- polling ----------
function startPolling() {
  clearInterval(state.polling);
  if (state.signedIn) state.polling = setInterval(poll, Math.max(5, settings.pollSec) * 1000);
}

// A background tab can be put to sleep (Edge's sleeping tabs) and then checks nothing. When it
// wakes or comes into view, check at once instead of waiting for the next interval. The same when
// the connection comes back: a tab kept awake checks as the computer wakes, before there is one.
let lastPoll = 0, polling = false;
function pollNow() { if (state.signedIn && !polling && Date.now() - lastPoll > 3000) { poll(); startPolling(); } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollNow(); });
document.addEventListener("resume", pollNow);
window.addEventListener("online", pollNow);

// ---------- staying awake ----------
// While signed in, the tab holds the lock that keeps a browser from putting it to sleep
// (ext/awake.js), unless Settings says otherwise. A sleep that happens all the same is recorded
// for Settings to tell; the first long one of a tab that was to stay awake is also told in a
// notice, once, with the way to the browser's own setting, which Settings always offers.
function applyAwake() { if (settings.awake && state.signedIn) awake.hold(); else awake.release(); }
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

async function poll() {
  if (busy || polling) return;
  polling = true; lastPoll = Date.now();
  try {
    await loadFolders(true);
    renewed();
    // rules file new mail before the list is refreshed for it, unless they take a while
    await Promise.race([rulerun.arrived(), pause(4000)]);
    await actOnChanges();
  } catch (e) { handleError(e, "poll", { quiet: true }); }
  finally { polling = false; }
  checkUpdate().catch(() => {});  // network at most once a day; otherwise a storage read
}

// The installed version heads Settings. When GitHub has a newer release, a pill left of the gear
// opens its download page, whose notes say how to update; a note right under the version, where a
// small screen shows it without scrolling, says the same and why GitHub is asked.
async function checkUpdate() {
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

// ---------- startup ----------
// The sign-in panel, worded by the provider: what is missing, where to sign in, and its button.
function fillSignIn() {
  const s = api.PROVIDER.signIn;
  $("signin-title").textContent = APP;
  $("signin-text").textContent = s.text;
  const link = $("signin-link");
  link.classList.toggle("hidden", !s.link);
  if (s.link) { link.href = s.link.href; link.textContent = s.link.label; }
  $("signin-then").textContent = s.link ? ", then " : "";
  $("retry").textContent = s.button;
  $("signin-end").textContent = s.link ? "." : "";
}

// e: the NotSignedIn that brought the panel, which a provider with a setup guide may explain.
function showSignIn(e) {
  state.signedIn = false;
  startPolling();
  clearTimeout(startRetry);
  $("signin-none").classList.remove("hidden"); $("signin-fail").classList.add("hidden");
  $("signin").classList.remove("hidden");
  $("app").classList.add("hidden");
  if (renewing) { renewing = false; clearNotice("renew"); }
  if (api.setup) drawSignIn({ error: e }).catch(err => console.error("sign-in page", err));
  else $("signin-text").textContent = e?.code === "renew" ? api.PROVIDER.signIn.renew.text : api.PROVIDER.signIn.text;
}
// The sign-in button of a provider without a setup guide: it says it is waiting while the
// provider's window is open (api.signIn), a press meanwhile brings the window to the front, and a
// window closed before the sign-in leaves the panel as it was.
async function signInHere() {
  const wait = $("signin-wait");
  wait.textContent = api.PROVIDER.signIn.waiting || "";
  wait.classList.toggle("hidden", !wait.textContent);
  let failed = null;
  try { await api.signIn(); } catch (e) { failed = e; }
  wait.classList.add("hidden");
  if (!(failed instanceof api.NotSignedIn)) start();
}

// The sign-in page of a provider with a setup guide (api.setup): the guide while there is no
// Client ID or a new one is being set up, its last step holding the sign-in button; otherwise the
// button alone, with what Google will ask and help at hand. The same view is not drawn twice, so
// calls that arrive together (several requests failing at once) keep what is typed and where the
// focus is; a failure to explain is shown either way.
let signInView = null, signInDrawn = "";
async function drawSignIn({ error = null, force = false, focus = false } = {}) {
  const view = await api.setup.view();
  const advice = error ? await api.setup.explain(error) : null;
  const key = JSON.stringify([view.kind, view.route, view.step, view.clientId, view.account]);
  if (key === signInDrawn && !force && !advice) return;
  signInView = view; signInDrawn = key;
  $("signin").classList.add("rich");
  $("signin-none").append($("signin-ready"));      // home again before the guide is drawn anew
  $("signin-text").replaceChildren(rich(view.text));
  const guide = view.kind === "guide", step = guide ? view.steps.find(s => s.id === view.step) : null;
  $("signin-guide").classList.toggle("hidden", !guide);
  if (guide) {
    drawGuide($("signin-guide"), view, {
      step: id => moveGuide(view.route, id),
      route: route => moveGuide(route, null),
      check: api.setup.check,
      paste: async text => {
        const r = await api.setup.paste(text, view.route);
        if (r.id) { await drawSignIn({ force: true, focus: true }); if (r.warn) showAdvice({ text: r.warn, note: true }); }
        return r;
      },
    });
    if (step?.signIn) $("signin-guide").querySelector(".g-slot")?.append($("signin-ready"));
  }
  $("signin-ready").classList.toggle("hidden", guide && !step?.signIn);
  $("signin-notes").classList.toggle("hidden", guide);
  $("signin-notes").replaceChildren(...view.notes.map(t => holding("li", rich(t))));
  $("signin-trouble").textContent = view.trouble;
  $("signin-reset").textContent = view.reset;
  $("signin-reset").classList.toggle("hidden", guide);
  $("signin-more").classList.remove("hidden");
  $("signin-help").classList.add("hidden");
  showAdvice(advice);
  if (focus) focusStep($("signin-guide"));
}
async function moveGuide(route, step) {
  await api.setup.at(route, step);
  await drawSignIn({ force: true, focus: true });
}
// A failed sign-in in words (null clears it): the sentence and its page to open, the list of
// what Google's window may have said, and the button's label for a press that needs no window.
const holding = (tag, ...kids) => { const n = document.createElement(tag); n.append(...kids); return n; };
function showAdvice(a) {
  const box = $("signin-alert");
  box.classList.toggle("hidden", !a);
  box.classList.toggle("note", !!a?.note);
  box.replaceChildren(...(a ? [holding("p", rich(a.text))] : []), ...(a?.open ? [holding("p", pageLink(a.open))] : []));
  $("retry").textContent = a?.held ? a.button : api.PROVIDER.signIn.button;
  if (a?.help && signInView) { drawHelp($("signin-help"), signInView.help, { pick: a.pick }); $("signin-help").classList.remove("hidden"); }
}
// The sign-in button of a provider with a setup guide: it says it is waiting while Google's window
// is open, and a sign-in that fails stays on the page with its reason; only one that succeeds goes
// on to load the mailbox.
async function pressSignIn() {
  const b = $("retry"), wait = $("signin-wait");
  if (b.disabled) return;
  b.disabled = true;
  showAdvice(null);
  wait.textContent = api.PROVIDER.signIn.waiting || "";
  wait.classList.toggle("hidden", !wait.textContent);
  let failed = null;
  try { await api.signIn(); } catch (e) { failed = e; }
  b.disabled = false;
  wait.classList.add("hidden");
  if (!failed) { start(); return; }
  if (!(failed instanceof api.NotSignedIn)) { showStartError(failed); return; }
  console.warn("sign-in", failed.code, failed.message);
  if (failed.code === "setup") { await drawSignIn({ force: true, focus: true }); return; }
  showAdvice(await api.setup.explain(failed));
}

// The mailbox could not be loaded (offline, the service down): the reason is shown on a page of
// its own, since the app and its notice bar are hidden, and loading is tried again by itself:
// every 30 seconds, or with no connection every RETRY_EVERY, counted down, and at once when the
// browser says the network is back. No connection is the network's doing, so it has no report.
let startRetry = null, startReport = "", starting = false, startOffline = false;
const FAIL_NOTE = "Trying again by itself every 30 seconds and when the connection returns.";
function showStartError(e) {
  startOffline = e instanceof api.Offline;
  if (startOffline) console.info("start", e); else console.error("start", e);
  state.signedIn = false;
  startPolling();
  const tech = Object.assign(document.createElement("span"), { className: "tech", textContent: cause(e) });
  $("fail-text").replaceChildren(FAILED.start, " ", tech);
  startReport = startOffline ? "" : errorReport("start", e);
  $("fail-copy").classList.toggle("hidden", startOffline);
  $("signin-none").classList.add("hidden"); $("signin-fail").classList.remove("hidden");
  $("signin").classList.remove("hidden");
  $("app").classList.add("hidden");
  clearTimeout(startRetry);
  startRetry = setTimeout(start, startOffline ? RETRY_EVERY : 30000);
  if (startOffline) countTries(Date.now() + RETRY_EVERY); else $("fail-note").textContent = FAIL_NOTE;
}
const startFailed = () => !$("signin-fail").classList.contains("hidden") && !$("signin").classList.contains("hidden");
window.addEventListener("online", () => { if (startFailed()) start(); });

async function start() {
  if (starting) return;
  starting = true;
  clearTimeout(startRetry);
  // the mailbox started may be another account's (see renewed): the bodies kept are the last one's
  bodyCache.clear();
  if (startOffline) countTries(0);
  try { await startUp(); } finally { starting = false; }
}
async function startUp() {
  // A new-mail dot left on the toolbar button by an earlier load of this page (a reload, or the
  // browser discarding the tab) goes; and the browser is asked not to discard this tab, which
  // would stop the mail checks.
  try { chrome.action.setIcon({ path: PLAIN_ICONS }).catch(() => {}); } catch { /* no toolbar button */ }
  try { chrome.tabs.getCurrent().then(t => t && chrome.tabs.update(t.id, { autoDiscardable: false })).catch(() => {}); } catch { /* not in a tab */ }
  await loadSettings();
  applyLayout(); syncSettingsForm();
  // a failure page of an earlier try stays up while this one waits, until it succeeds
  const again = startFailed();
  if (!again) $("signin").classList.add("hidden");
  // nothing is on screen yet to tell a wait for the connection in: no request waits for it
  api.link.waits = false;
  try {
    const s = await api.bootstrap();
    if (!again) $("signin").classList.add("hidden");
    $("account").textContent = s.email;
    $("ru-server").href = api.PROVIDER.filters(s.email);
    $("app-provider").href = api.PROVIDER.settings(s.email);
    // the address book belongs to one account; another one signed in starts it afresh
    if (s.email) await contacts.useAccount(s.email).catch(() => {});
    // the Keep in mailbox switch, as the menu, Settings and the Drafts count show it from the first
    await keeper.load().catch(() => {});
    if (!again) $("app").classList.remove("hidden");
    await loadFolders();
    $("signin").classList.add("hidden"); $("app").classList.remove("hidden");
    startOffline = false;
    if (!lostAt) { clearInterval(tryTicker); tryTicker = 0; }
    api.link.waits = true;
    state.signedIn = true;
    startPolling();
    applyAwake();
    await openFolder(inboxId());
    syncContacts();
    refreshOwn().then(() => rulerun.start()).then(() => keeper.start()).catch(e => console.error("rules", e));
  } catch (e) { if (e instanceof api.NotSignedIn) showSignIn(e); else showStartError(e); }
  checkUpdate().catch(() => {});
}

// Address book: built on first run from all the mail outside Spam and Trash, then refreshed on
// each poll that sees Inbox or Sent change.
// A provider whose requests cost quota (Gmail: api.LIMITS.scanAfter) builds it out of the way:
// not before scanAfter has passed since the mailbox was first opened, when the user is likely
// trying the app, and then a step at a time, each once the user has left the app alone for
// api.LIMITS.scanIdle (no click, key or wheel, here or in a message) or the tab is hidden. The time
// the build may start is kept, so a reload does not start the wait again; Sign out forgets it.
const CONTACTS_AFTER = "contactsAfter";
let lastInput = Date.now();
const markActive = () => { lastInput = Date.now(); };
const ACTIVITY = ["pointerdown", "keydown", "wheel"];
for (const t of ACTIVITY) document.addEventListener(t, markActive, { capture: true, passive: true });
// Stop wakes the wait at once (wakeContacts).
let wakeContacts = () => {};
async function untilIdle() {
  for (;;) {
    if (contactsStopping) return;
    const after = (await chrome.storage.local.get(CONTACTS_AFTER))[CONTACTS_AFTER] || 0;
    if (contactsStopping) return;     // a Stop made during the read woke nothing yet
    const wait = contacts.paceWait({ now: Date.now(), after, lastInput, idle: api.LIMITS.scanIdle, hidden: document.hidden });
    if (!wait) return;
    await new Promise(ok => { const t = setTimeout(ok, Math.min(wait, 30e3) + 50); wakeContacts = () => { clearTimeout(t); ok(); }; });
  }
}
// What the build has to read, for its progress and for saying beforehand how long it takes: Sent,
// Inbox, and the mail in neither (nor in Drafts).
function buildTotals() {
  const sent = folderByType("SENT"), inbox = state.byId.get(inboxId()), drafts = folderByType("DRAFT");
  return { sent: sent?.total || 0, inbox: inbox?.total || 0, rest: api.countAll(state.folders, [sent?.id, inbox?.id, drafts?.id].filter(Boolean)) };
}
// The sync under way: one at a time, and a rebuild waits for it. One asked for meanwhile (a poll
// that saw new mail during the first build) runs once it ends, so that mail is learned while it is
// still in Inbox or Sent.
let contactsRun = null, contactsAgain = false, contactsAbort = null;
function syncContacts() {
  if (contactsRun) { contactsAgain = true; return contactsRun; }
  return contactsRun = runContactsSync().finally(() => { contactsRun = null; if (contactsAgain) { contactsAgain = false; syncContacts(); } });
}
async function runContactsSync() {
  if (contactsStopping) return;
  try {
    const own = [$("account").textContent];
    try { own.push(...(await api.accounts()).accounts.map(a => a.email)); } catch {}
    contacts.setOwnAddresses(own);
    const first = !(await contacts.isBuilt());
    const slow = first && !!api.LIMITS.scanAfter;
    if (slow && !(await chrome.storage.local.get(CONTACTS_AFTER))[CONTACTS_AFTER]) await chrome.storage.local.set({ [CONTACTS_AFTER]: Date.now() + api.LIMITS.scanAfter });
    let shownAt = 0;
    contactsAbort = new AbortController();
    const n = await contacts.sync({ inbox: inboxId(), sent: folderByType("SENT")?.id, drafts: folderByType("DRAFT")?.id, totals: buildTotals(), pace: slow ? untilIdle : null, stopped: () => contactsStopping, signal: contactsAbort.signal,
      progress: first ? ({ read, total }) => {
        building = { read, total, from: building?.from ?? read, at: building?.at ?? Date.now() };
        statusQuietly(`building Contacts: ${buildProgress()}`);
        // Contacts and Settings, when open, say what has been learned so far, every few seconds
        if (Date.now() - shownAt > 3000) { shownAt = Date.now(); if (people.isShown()) people.refresh(); renderContactsRow(); }
      } : null });
    building = null;
    // The routine learn after a poll says nothing: a status would cover one the user is reading,
    // such as the confirmation of a send.
    if (first && !contactsStopping) status(`Contacts: ${(await contacts.count()).toLocaleString()} addresses${n ? ` (${n.toLocaleString()} message headers read)` : ""}`);
    if ((n || first) && people.isShown()) people.reload();
  } catch (e) { status(`Contacts: ${e.message}`); }
  finally { building = null; renderContactsRow(); }
}

// ---------- Settings › Contacts ----------
// How many contacts there are, or how far their build has come, and one button: Stop while the
// build runs or waits to start, Rebuild otherwise. Stop ends the build for good: the contacts
// learned so far stay, and from then on only new mail adds to them (contacts.stopBuild), so a list
// imported from a file can take the build's place. Rebuild reads the headers of all the mail again:
// minutes of requests, so it asks first and says how long. Of what the user chose it keeps the pins
// and the names they gave (contacts.rebuild), and it lets the first build's own path do the rest,
// so a rebuild cut short carries on the next time.
const STEP_MS = 400;             // what a step of the build takes at the provider, besides its pause
const STOP_TITLE = "Stop building Contacts: the contacts learned so far stay, and from now on new mail adds to them; Rebuild reads all your mail later";
const REBUILD_TITLE = "Read the headers of all your mail again and build Contacts anew, keeping only your pins and the names you gave";
let contactsBuilt = true, contactsStopping = false;
async function renderContactsRow() {
  if ($("settings").classList.contains("hidden")) return;
  const [built, stopped, n] = await Promise.all([contacts.isBuilt().catch(() => true), contacts.isStopped().catch(() => false), contacts.count().catch(() => 0)]);
  const count = `${n.toLocaleString()} contact${n === 1 ? "" : "s"}`;
  $("ct-count").textContent = !built ? `Being built: ${buildProgress() || "about to start"}. ${count} so far.`
    : stopped ? `${count}, learned from part of your message headers: the build was stopped.` : `${count}, learned from your message headers.`;
  contactsBuilt = built;
  Object.assign($("ct-rebuild"), { textContent: contactsStopping ? "Stopping..." : built ? "Rebuild..." : "Stop", title: built ? REBUILD_TITLE : STOP_TITLE, disabled: contactsStopping });
}
// Stop: the build under way gives up its step at once (its wait for the user to be away woken, its
// requests not yet made aborted), none asked for meanwhile follows it, and the book is kept as it is.
async function stopContacts() {
  contactsStopping = true;
  wakeContacts(); contactsAbort?.abort();
  renderContactsRow();
  try {
    do { contactsAgain = false; await contactsRun?.catch(() => {}); } while (contactsRun);
    await contacts.stopBuild({ inbox: inboxId(), sent: folderByType("SENT")?.id });
    status(`Contacts: the build was stopped; ${(await contacts.count()).toLocaleString()} contacts kept, and new mail adds to them`);
  } catch (e) { handleError(e, "stop the build"); }
  finally { contactsStopping = false; building = null; }
  renderContactsRow();
  if (people.isShown()) people.reload();
}
function rebuildTakes() {
  if (api.LIMITS.scanAfter) return ", a little at a time while you are not using the app";
  const page = api.LIMITS.scanPage || 100, t = buildTotals();
  const secs = [t.sent, t.inbox, t.rest].reduce((s, n) => s + Math.ceil(n / page), 0) * (STEP_MS + (api.LIMITS.scanGap || 0)) / 1000;
  return `, which takes ${secs < 90 ? "about a minute" : `about ${Math.round(secs / 60)} minutes`}`;
}
async function rebuildContacts() {
  if (!confirm(`Rebuild Contacts? The headers of all your mail are read again${rebuildTakes()}. Until that is done the list is incomplete. Only your pins and the names you gave are kept.`)) return;
  $("ct-rebuild").disabled = true;
  try {
    // a sync under way ends first, and none asked for meanwhile follows it: the rebuild reads all
    do { contactsAgain = false; await contactsRun?.catch(() => {}); } while (contactsRun);
    await contacts.rebuild();
  } catch (e) { handleError(e, "rebuild"); }
  renderContactsRow();
  syncContacts();
}

// ---------- Contacts to a file and from one ----------
// The sidebar's Contacts row has a menu of its own: Export writes every contact to a text file
// (contactsfile.js), and the two imports read one back. Import and merge takes what the file says
// and leaves the rest; Import and replace makes the list what the file says, taking out every
// contact that is not in it, so it asks first and refuses a file with a line it cannot read, which
// would take that line's contact out. Both can be undone as one step.
const IMPORT_MAX = 8 * 1048576;
async function exportContacts() {
  try {
    const rows = await contacts.all(), day = new Date();
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`, name = `baltazar-contacts-${date}.txt`;
    const text = contactsFile.format(rows, { account: $("account").textContent, date, eol: /win/i.test(navigator.platform) ? "\r\n" : "\n" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" })), download: name });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    const n = contactsFile.parse(text).entries.length, out = rows.length - n;
    status(`exported ${n.toLocaleString()} contact${n === 1 ? "" : "s"} to ${name}${out > 0 ? `; ${out.toLocaleString()} could not be written` : ""}`);
  } catch (e) { handleError(e, "export"); }
}
function importContacts(replace) {
  const pick = Object.assign(document.createElement("input"), { type: "file", accept: ".txt,text/plain" });
  pick.onchange = async () => {
    const file = pick.files[0]; if (!file) return;
    const named = noBidi(file.name);
    try {
      if (file.size > IMPORT_MAX) { notify(`${named} is too large to be a list of contacts.`, { info: true }); return; }
      const { entries, errors, fatal } = contactsFile.parse(await file.text());
      if (fatal) { notify(`${named} was not imported: ${fatal}.`, { info: true }); return; }
      const unread = errors.length ? `${plural(errors.length, "line")} could not be read: ${errors.slice(0, 3).map(x => `line ${x.line}, ${x.why}`).join("; ")}${errors.length > 3 ? `; and ${errors.length - 3} more` : ""}.` : "";
      if (!entries.length) { notify(`No contacts were found in ${named}. ${unread}`.trim(), { info: true }); return; }
      if (replace && errors.length) { notify(`Contacts were not replaced, since a line that cannot be read would take its contact out: in ${named}, ${unread}`, { info: true }); return; }
      // a build under way would put back, one by one, what a replacement has just taken out
      if (replace && !(await contacts.isBuilt())) { notify("Contacts are still being built from your mail; replace them once that is done, or stop the build in Settings › Contacts.", { info: true }); return; }
      if (replace && !confirm(`Replace Contacts with the ${plural(entries.length, "contact")} in ${named}? Every contact that is not in the file is removed; the mail brings one back when it names it again. Undo (z) puts the list back as it is now.`)) return;
      const opts = { replace };
      let done = await contacts.importList(entries, opts);
      const c = done.counts, said = [[c.removed, "removed"], [c.added, "added"], [c.renamed, "renamed"], [c.pinned, "pinned"], [c.unpinned, "unpinned"], [c.hidden, "hidden"], [c.shown, "unhidden"], [c.restored, "restored"]].filter(x => x[0]).map(x => `${x[0].toLocaleString()} ${x[1]}`).join(", ");
      // the import touches every contact it changed; done again, the ones it changes then
      const touched = d => [...d.undo.before.map(e => e.email), ...d.undo.created].map(e => `c:${e}`);
      const entry = { label: `${replace ? "replace Contacts with" : "merge"} ${named}`, count: done.changed, touches: touched(done),
        undo: () => contacts.undoImport(done.undo), redo: async () => { done = await contacts.importList(entries, opts); entry.touches = touched(done); } };
      if (done.changed) pushUndo(entry);
      const what = `${replace ? "replaced Contacts with" : "merged"} ${named}: ${said || "nothing to change, Contacts already say what it says"}`;
      if (errors.length) notify(`${what[0].toUpperCase()}${what.slice(1)}. ${unread}`, { info: true }); else status(what);
      if (people.isShown()) people.reload();
      renderContactsRow();
    } catch (e) { handleError(e, "import"); }
  };
  pick.click();
}
// ---------- Rules to a file and from one ----------
// The sidebar's Rules row has the same menu: Export writes the rules to a JSON file (rules.js), a
// backup the user is not expected to read; Import and merge takes the file's rules in place of
// those with the same id and adds the rest; Import and replace makes the list the file's, so it asks
// first. Each can be undone as one step. A rule whose folders are not found comes in off. The
// rules selected in Rules can be exported on their own (ids).
async function exportRules(ids = null) {
  try {
    const text = await rulerun.exportText(ids), day = new Date();
    const name = `baltazar-rules-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}.json`;
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" })), download: name });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    const n = ids ? ids.length : (await rulerun.list()).length;
    status(`exported ${plural(n, "rule")} to ${name}`);
  } catch (e) { handleError(e, "export"); }
}
function importRules(replace) {
  const pick = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
  pick.onchange = async () => {
    const file = pick.files[0]; if (!file) return;
    const named = noBidi(file.name);
    try {
      if (file.size > IMPORT_MAX) { notify(`${named} is too large to be a rules file.`, { info: true }); return; }
      const text = await file.text(), read = rules.parseFile(text);
      if (read.fatal) { notify(`${named} was not imported: ${read.fatal}.`, { info: true }); return; }
      if (replace && !confirm(`Replace your ${plural((await rulerun.list()).length, "rule")} with the ${plural(read.rules.length, "rule")} in ${named}? Rules that are not in the file are removed. Undo (z) puts the list back as it is now.`)) return;
      const r = await rulerun.importText(text, { replace, name: named });
      if (r.fatal) { notify(`${named} was not imported: ${r.fatal}.`, { info: true }); return; }
      if (r.entry) pushUndo(r.entry);
      const c = r.counts, said = [[c.added, "added"], [c.changed, "changed"], [c.removed, "removed"]].filter(x => x[0]).map(x => `${x[0].toLocaleString()} ${x[1]}`).join(", ");
      const what = `${replace ? "replaced the rules with" : "merged"} ${named}: ${said || "nothing to change, the rules already say what it says"}`;
      const extra = [r.off ? `${plural(r.off, "rule")} came in switched off: ${r.off === 1 ? "it needs" : "they need"} something fixed first (as a folder not here), which the ! on ${r.off === 1 ? "its row" : "each row"} says; then switch ${r.off === 1 ? "it" : "them"} on.` : "",
        r.sends ? `${plural(r.sends, "rule")} that ${r.sends === 1 ? "forwards or replies came" : "forward or reply came"} in switched off: switch ${r.sends === 1 ? "it" : "them"} on in Rules once ${r.sends === 1 ? "it says" : "they say"} what you want.` : "",
        r.errors.length ? `${plural(r.errors.length, "entry")} could not be read.` : ""].filter(Boolean).join(" ");
      if (extra) notify(`${what[0].toUpperCase()}${what.slice(1)}. ${extra}`, { info: true }); else status(what);
      if (ruleview.isShown()) ruleview.reload();
    } catch (e) { handleError(e, "import"); }
  };
  pick.click();
}
// Keep in mailbox, for the rules: the Rules menu's check and Settings' box are the same switch.
const KEEP_TITLE = "Keep the rules in Draft folder in your mailbox, in a draft that Baltazar Mail does not show, so your other computers with this checked take them up. Checking it takes the rules the draft holds, if there is one, in place of this computer's. Unchecked, this computer no longer keeps or takes them, and the draft stays for your other computers.";
function syncKeepBox() { $("keep-rules").checked = keeper.isOn("rules"); }
// What a click on the switch did is said in the notice bar, as what the rules taken from the
// mailbox are (kept.js); a take says so itself.
async function keepInMailbox(on) {
  const say = text => notify(text, { info: true, key: "kept" });
  if (on && !folderByType("DRAFT")) { say(`Keep in mailbox needs a Drafts folder, and ${api.PROVIDER.name} shows none here.`); syncKeepBox(); return; }
  if (on) status("keeping rules in the mailbox...");
  try {
    const here = await keeper.setOn("rules", on);
    if (on) status("");
    if (here !== "took") say(!on ? "Keep in mailbox is off on this computer; the draft stays for your other computers." : here ? "Keep in mailbox is on." : "Keep in mailbox is on: the mail tab that runs the rules keeps them.");
  } catch (e) { handleError(e, "keep in mailbox"); }
  syncKeepBox();
}
$("rules-link").oncontextmenu = e => {
  e.preventDefault();
  openMenu(e.clientX, e.clientY, [["export", "Export...", "", "Write every rule to a file, to keep as a backup"], null,
    ["merge", "Import and merge...", "", "Take a file's rules in place of the same ones here, and add its others"],
    ["replace", "Import and replace...", "", "Make the rules what a file says: rules that are not in it are removed"], null,
    ["keep", "Keep in mailbox", "", KEEP_TITLE, false, keeper.isOn("rules")]],
  a => a === "export" ? exportRules() : a === "keep" ? keepInMailbox(!keeper.isOn("rules")) : importRules(a === "replace"));
};
$("contacts-link").oncontextmenu = e => {
  e.preventDefault();
  openMenu(e.clientX, e.clientY, [["export", "Export...", "", "Write every contact to a text file, a contact a line"], null,
    ["merge", "Import and merge...", "", "Take the names, pins and hides a file says, and add its new addresses"],
    ["replace", "Import and replace...", "", "Make the list what a file says: contacts that are not in it are removed"]],
  a => a === "export" ? exportContacts() : importContacts(a === "replace"));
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
window.addEventListener("resize", () => applyLayout());
wireMovePicker();
wireContactCards();
viewer.init({ thumb: api.thumbnail, bytes: api.partBytes, docPages: api.docPages, extractText: api.extractText, originalUrl: api.originalUrl, listed: api.isListed, attachedHtml, status,
  notify: text => notify(text), menu: openMenu, limits: api.LIMITS, providerName: api.PROVIDER.name });
files.init(filesHooks);
people.init(peopleHooks);
$("contacts-link").onclick = () => openContacts();
rulerun.init({
  account: () => $("account").textContent, signedIn: () => state.signedIn, folders: () => state.folders, me: () => ownAddresses,
  setFlagRows, moveRows, labelRows, inTurn, undoable: pushUndo, status, statusQuietly, notify,
  about: m => aboutMessages([m], 1, "").trim(), touchedSince,
  quotable: body => inlineImages(cleanHtml(body.html, body), body), images: (m, body) => autoImages({ message: m, html: body.html }), scheduleSend, failed: (e, what) => handleError(e, what, { quiet: true }),
});
// Keep in mailbox (kept.js): the rules kept in a draft of the mailbox, for the user's other
// computers, by the tab that runs the rules, once the folders are known.
const KEPT = "kept";
const keeper = kept.create({
  storage: {
    get: async () => (await chrome.storage.local.get(KEPT))[KEPT] ?? null,
    set: v => chrome.storage.local.set({ [KEPT]: v }),
    watch: fn => chrome.storage.onChanged?.addListener((c, area) => { if (area === "local" && c[KEPT]) fn(c[KEPT].newValue ?? null); }),
  },
  box: keptbox.create({ drafts: () => folderByType("DRAFT")?.id ?? null }),
  sections: [kept.rulesSection(rulerun)],
  account: () => $("account").textContent,
  who: async () => (await api.bootstrap()).email,
  ready: () => state.signedIn && state.folders.length > 0 && rulerun.holds() && !!folderByType("DRAFT"),
  undoable: pushUndo,
  said: (text, { notice = false } = {}) => notice ? notify(text.replace(/^./, c => c.toUpperCase()), { info: true, key: "kept" }) : statusQuietly(text),
  failed: e => handleError(e, "keep in mailbox", { quiet: true }),
  changed: () => syncKeepBox(),
});
ruleview.init({
  menu: openMenu, pickFolder, status, leave: () => openBack(state.view.back), goTo: m => goToMessage(m, m.headers?.from?.[0]?.email || null),
  date: fmtDate, trash: TRASH_ICON, folderName, undoable: pushUndo, confirm: text => confirm(text),
  grammar: (anchor, pick) => langHelp("rules", anchor, pick),
  mine: ref => rules.resolve(ref, state.folders), labels: !!api.label,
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
$("person").addEventListener("wheel", e => { if (e.ctrlKey && e.target.closest?.(".p-recent")) { e.preventDefault(); zoomContact(e.deltaY < 0 ? 1 : -1); } }, { passive: false });
$("toolbar").onclick = e => { const b = e.target.closest("button[data-act]"); if (b && !b.disabled) runAction(b.dataset.act); };
$("r-images").onclick = loadImages;
$("r-print").onclick = () => printMessages();
$("r-delete").onclick = () => { const id = state.openId; if (id) run(() => rowInTrash(rowsOrOpen([id])[0]) ? doUndelete(id) : doDelete([id])); };
$("r-dark").onclick = toggleReaderColours;
$("compose-btn").onclick = () => startCompose("new");
for (const b of document.querySelectorAll("[data-reply]")) b.onclick = () => answerOpen(b.dataset.reply);
compose.init({
  status, notify, clearNotice, folderByType, settings: () => settings, zoom: messageScale, zoomMessage,
  saveSetting: (k, v) => { settings[k] = v; saveSettings(); },
  onClose: () => { hideReaderForCompose(false); $("list").focus(); if (folderType(state.byId.get(state.view.folderId)) === "DRAFT") loadList("refresh"); },
  // a discarded draft's rows go at once; the refresh on close ran before the delete
  onDiscarded: ids => { removeLocal(ids); if (folderType(state.byId.get(state.view.folderId)) === "DRAFT") loadList("refresh"); },
  // Drafts' count follows a draft saved or discarded at once, as a move's counts do; the next poll confirms it
  draftsChanged: n => { bumpFolder(folderByType("DRAFT")?.id, n, 0); updateFolderCounts(); },
  scheduleSend,
});
$("more-btn").onclick = () => loadList("more");
$("search-scope").onclick = () => { scopeOff = !scopeOff; updateScopeChip(); $("search").focus(); };

// ---------- people in the search box ----------
// A name typed in the search box offers the people it could mean in a list under the box (the
// addresses suggested while writing, so none that is hidden). Nothing is highlighted until an
// arrow key moves there, so Enter still searches for what was typed. A pick puts the address in
// the word's place, after from: or to: where the word had one; a word that was all the box held
// shows all mail with the person at once. The last line opens Contacts filtered by the word.
const SUGGEST_MAX = 6;
let sgItems = [], sgSel = -1, sgSeq = 0, sgWord = null;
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
const searchSuggestOpen = () => !$("search-suggest").classList.contains("hidden");
function hideSearchSuggest() { ++sgSeq; sgItems = []; sgSel = -1; $("search-suggest").classList.add("hidden"); }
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
function moveSearchSuggest(d) {
  const n = sgItems.length + 1;
  sgSel = sgSel < 0 ? (d > 0 ? 0 : n - 1) : sgSel + d;
  if (sgSel >= n) sgSel = -1;
  $("search-suggest").querySelectorAll("div").forEach((el, i) => el.classList.toggle("kb", i === sgSel));
  if (sgSel >= 0) $("search").setAttribute("aria-activedescendant", `sg-${sgSel}`); else $("search").removeAttribute("aria-activedescendant");
}
function pickSearchSuggest(i) {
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
const langHelpOpen = () => !$("lang-help").classList.contains("hidden");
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
function langHelp(where = null, anchor = null, pick = null) {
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
$("help").onclick = e => { if (e.target.id === "help") $("help").classList.add("hidden"); };
start();
