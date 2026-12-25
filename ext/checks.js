// What the mail tab does by itself: polling for changes and acting on them, reading the user's own
// addresses, and building and syncing Contacts, with Settings › Contacts.
import * as api from "./api.js";
import * as contacts from "./contacts.js";
import * as files from "./files.js";
import * as people from "./people.js";
import * as rulerun from "./rulerun.js";
import { $, folderByType, inboxId, ofPrimary, settings, state } from "./state.js";
import { handleError, status, statusQuietly } from "./notices.js";
import { renewed } from "./signin.js";
import { contactsDirty, holdsConversation, listDirty, loadFolders, renderFolders } from "./folders.js";
import { loadList, lookAgain } from "./list.js";
import { busy, pause } from "./actions.js";
import { checkUpdate } from "./settingsbox.js";

export async function actOnChanges() {
  const v = state.view;
  if (v.kind === "folder" && listDirty.has(v.folderId) && !busy) { listDirty.clear(); await loadList("refresh"); }
  else if (v.kind === "files" && !busy && files.scopeIds().some(id => listDirty.has(id))) { listDirty.clear(); await files.reload(); }
  else if (v.kind === "conversation" && !busy && (lookAgain || [...listDirty].some(holdsConversation))) await loadList("refresh");
  if (contactsDirty.has(inboxId()) || contactsDirty.has(folderByType("SENT")?.id)) { contactsDirty.clear(); syncContacts(); }
}
// The user's own addresses (the account's and the ones it sends as), which rules read: mail addressed
// to the user, the user's own mail, which they never answer.
export let ownAddresses = new Set();
export async function refreshOwn() {
  ownAddresses = new Set((await ownEmails()).filter(Boolean).map(e => e.toLowerCase()));
}
// The account's address and the ones it sends as, which Contacts and the rules both read. Callers
// that ask while a read is under way share it, so starting up asks the provider once.
let ownRead = null;
function ownEmails() {
  return ownRead ||= (async () => {
    const own = [$("account").textContent];
    try {
      const list = (await api.accounts()).accounts;
      own.push(...list.map(a => a.email));
      // what the mail service calls each account (the description the user gave it there, or its
      // address), which heads a linked account's folders until the user names its section
      const names = new Map(list.filter(a => a.id != null).map(a => [String(a.id), a.description || a.email || ""]));
      const news = [...names].some(([id, name]) => state.acctNames.get(id) !== name);
      state.acctNames = names;
      if (news && state.folders.some(f => !ofPrimary(f))) renderFolders();
    } catch { /* the account's own is enough */ }
    return own;
  })().finally(() => { ownRead = null; });
}
// What Contacts says above its list while the book's first build is under way; "" once it is built.
// A provider that paces the build (api.LIMITS.scanAfter) takes a long while over it.
export async function contactsNote() {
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

// ---------- polling ----------
export function startPolling() {
  clearInterval(state.polling);
  if (state.signedIn) state.polling = setInterval(poll, Math.max(5, settings.pollSec) * 1000);
}

// A background tab can be put to sleep (Edge's sleeping tabs) and then checks nothing. When it
// wakes or comes into view, check at once instead of waiting for the next interval. The same when
// the connection comes back: a tab kept awake checks as the computer wakes, before there is one.
let lastPoll = 0, polling = false;
export function pollNow() { if (state.signedIn && !polling && Date.now() - lastPoll > 3000) { poll(); startPolling(); } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollNow(); });
document.addEventListener("resume", pollNow);
window.addEventListener("online", pollNow);

export async function poll() {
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

// Address book: built on first run from all the mail outside Spam and Trash, then refreshed on
// each poll that sees Inbox or Sent change.
// A provider whose requests cost quota (Gmail: api.LIMITS.scanAfter) builds it out of the way:
// not before scanAfter has passed since the mailbox was first opened, when the user is likely
// trying the app, and then a step at a time, each once the user has left the app alone for
// api.LIMITS.scanIdle (no click, key or wheel, here or in a message) or the tab is hidden. The time
// the build may start is kept, so a reload does not start the wait again; Sign out forgets it.
export const CONTACTS_AFTER = "contactsAfter";
let lastInput = Date.now();
export const markActive = () => { lastInput = Date.now(); };
export const ACTIVITY = ["pointerdown", "keydown", "wheel"];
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
export function syncContacts() {
  if (contactsRun) { contactsAgain = true; return contactsRun; }
  return contactsRun = runContactsSync().finally(() => { contactsRun = null; if (contactsAgain) { contactsAgain = false; syncContacts(); } });
}
async function runContactsSync() {
  if (contactsStopping) return;
  try {
    contacts.setOwnAddresses(await ownEmails());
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
export let contactsBuilt = true;
let contactsStopping = false;
export async function renderContactsRow() {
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
export async function stopContacts() {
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
export async function rebuildContacts() {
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
