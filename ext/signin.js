// Signing in and starting: the lost connection and its retries, a sign-in to confirm, the sign-in
// page, and the start of the mail tab (start, startUp).
import * as api from "./api.js";
import * as contacts from "./contacts.js";
import * as rulerun from "./rulerun.js";
import { drawGuide, drawHelp, focusStep, rich, pageLink } from "./guide.js";
import { $, APP, inboxId, loadSettings, state } from "./state.js";
import { FAILED, cause, clearNotice, errorReport, handleError, noConnection, noticeKey, notify,
  status } from "./notices.js";
import { PLAIN_ICONS, loadFolders } from "./folders.js";
import { forgetViews, openFolder } from "./views.js";
import { bodyCache } from "./reader.js";
import { applyAwake, applyLayout, checkUpdate, syncSettingsForm } from "./settingsbox.js";
import { poll, pollNow, refreshOwn, startPolling, syncContacts } from "./checks.js";
import { keeper } from "./transfer.js";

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
export function offline(e, what, again) {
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
export function renew(what, again) {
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
export function renewed(s = null) {
  if (!renewing) return;
  renewing = false;
  clearNotice("renew");
  if (s?.email && s.email !== $("account").textContent) { start(); return; }
  status(`signed in to ${api.PROVIDER.name} again`);
  const again = [...reloads.values()]; reloads.clear();
  for (const f of again) f();
  pollNow();
}

// ---------- startup ----------
// The sign-in panel, worded by the provider: what is missing, where to sign in, and its button.
export function fillSignIn() {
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
export function showSignIn(e) {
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
export async function signInHere() {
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
export let signInView = null;
let signInDrawn = "";
export async function drawSignIn({ error = null, force = false, focus = false } = {}) {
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
export const holding = (tag, ...kids) => { const n = document.createElement(tag); n.append(...kids); return n; };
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
export async function pressSignIn() {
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
export let startReport = "";
let startRetry = null, starting = false, startOffline = false;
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

export async function start() {
  if (starting) return;
  starting = true;
  clearTimeout(startRetry);
  // the mailbox started may be another account's (see renewed): the bodies and the rows kept are
  // the last one's
  bodyCache.clear(); forgetViews();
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
