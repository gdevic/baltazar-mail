// What the mail tab tells the user: the status line, what the mail service is waited for in the
// status bar, the notice bar, and the errors it reports (handleError).
import * as api from "./api.js";
import { copyText } from "./guide.js";
import { $, APP, state } from "./state.js";
import { offline, renew, showSignIn } from "./signin.js";

// ---------- the status line ----------
let saidAt = 0;                  // when the status line last said something (ms)
// The status line says msg. The caller knows what kind of thing it is saying, and says so. blink:
// what the user asked for cannot be done, which is easily missed down there, so the words blink
// three times in inverse, as #st-wait does, and then read as anything else said. ms: the time the
// request behind msg took, shown at the line's end.
export const status = (msg, { blink = false, ms = null } = {}) => {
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
export const statusQuietly = msg => { if (Date.now() - saidAt >= SAID_FOR) $("st-msg").textContent = msg; };
// What the mail service is waited for. The adapter tells what holds its requests up (api.activity:
// a sign-in being renewed, the service's limit on requests, an answer that is late), and the
// status bar says it beside the status line for as long as it lasts, with the seconds left where
// the end is known and the seconds passed where not. A wait too short to read (under WAIT_SAID,
// with less than that left) is not said.
const WAIT_SAID = 1000;
function waitNote() {
  const w = api.activity?.waiting(), now = Date.now();
  if (!w || (now - w.since < WAIT_SAID && w.until - now < WAIT_SAID)) return "";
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

// What the user must not miss (something failed or did not happen) appears in a notice above the
// status bar until dismissed; routine progress stays in the status line. A notice given a key is
// also cleared by clearNotice(key) once its cause is resolved. Errors offer a copyable report; an
// action ({ label, run }) is a link after the text, or with button set a button.
export let noticeKey = null;
let noticeReport = "";
export function notify(text, { info = false, key = null, err = null, what = "", detail = "", action = null } = {}) {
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
export function clearNotice(key) { if (key === noticeKey) $("notice").classList.add("hidden"); }
export function errorReport(what, e) {
  const detail = e.detail === undefined ? "" : (typeof e.detail === "string" ? e.detail : JSON.stringify(e.detail)).slice(0, 1500);
  return [`${APP} ${chrome.runtime.getManifest().version}`, navigator.userAgent, `${what}: ${e.name}: ${e.message}`,
    detail, (e.stack || "").split("\n").slice(1, 6).join("\n")].filter(Boolean).join("\n");
}
$("notice-close").onclick = () => $("notice").classList.add("hidden");
export async function copyReport(report, button) {
  let text = report;
  try { const how = (await chrome.management.getSelf()).installType; text = text.replace(/^[^\n]*/, m => `${m} (${how})`); } catch { /* version alone */ }
  try { await copyText(text, button); } catch { status("could not copy to the clipboard", { blink: true }); }
}
$("notice-copy").onclick = () => copyReport(noticeReport, $("notice-copy"));

// What failed, in words, for each action that reports errors; the technical cause follows it.
export const FAILED = {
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
export const noConnection = e => e.offline ? "No connection: this computer is offline." : `No connection to ${api.PROVIDER.name}: the network or ${api.PROVIDER.name} is not answering.`;
export const cause = e => e instanceof api.Offline ? noConnection(e) : e instanceof TypeError && /fetch/i.test(e.message) ? `The request could not be made (${e.message}).` : e.message;

// Errors that mean "no session" show the sign-in panel, or while the mailbox is on screen and the
// provider asks only to confirm the sign-in, a notice of their own (see renew); a lost connection
// its own notice (see offline). Both take again, to load once that is over what could not be
// loaded. A send that lost its connection may still have gone (mayHaveSent), and says so in a
// notice of its own rather than the lost connection's. Others show a notice, or with quiet (a
// background check that simply runs again) only the status line. A quiet one, and a lost
// connection, go to the console as information: the browser's extension page lists console errors
// and warnings as the extension's own, and a dropped connection or a computer waking from sleep is
// neither.
export function handleError(e, what, { quiet = false, again = null } = {}) {
  if (e instanceof api.NotSignedIn) { if (e.code === "renew" && state.signedIn) renew(what, again); else showSignIn(e); return; }
  if (e instanceof api.Offline && !e.mayHaveSent) { console.info(what, e); offline(e, what, again); return; }
  if (quiet) { console.info(what, e); status(`${what}: ${cause(e)}`); }
  else { console.error(what, e); notify(FAILED[what] || `Something went wrong (${what}).`, { detail: cause(e), err: e, what }); }
}
