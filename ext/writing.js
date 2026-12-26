// Writing mail: the composer opened to reply, forward or write, a draft edited again, and the sends
// that wait to be undone (scheduleSend).
import * as api from "./api.js";
import * as compose from "./compose.js";
import { plural } from "./text.js";
import { $, acctOf, ofPrimary, plainSubject, settings, state } from "./state.js";
import { clearNotice, handleError, notify, status } from "./notices.js";
import { loadFolders } from "./folders.js";
import { imagesLeft, inlineImages } from "./clean.js";
import { isMessageFile, readMessage, withPictures } from "./mime.js";
import { bodyImages, currentBody, messageGone } from "./reader.js";
import { busy, byIds } from "./actions.js";
import { showUndo } from "./undo.js";
import { actOnChanges } from "./checks.js";

// ---------- compose integration ----------
export function hideReaderForCompose(hide) {
  $("reader").classList.toggle("hidden", hide);
}

// The linked account a new message starts in: the one whose folder the folder list shows as open
// (the folder itself, or its attachments), so that a message written while reading a linked
// account's mail goes from that account's address, as a reply to that mail does. No account in the
// primary account's folders, and in a view that is not of one folder (a search, Starred, a
// conversation, Contacts, Rules), which may hold every account's mail.
const viewAcct = () => { const v = state.view, f = state.byId.get(v.kind === "folder" ? v.folderId : v.kind === "files" ? v.of : null); return f && !ofPrimary(f) ? acctOf(f) : null; };

// Reply, reply all and forward answer the message in the reader, wherever the cursor is. The body
// is taken once, so opening another message meanwhile cannot change what is answered. A failure
// brings the reader back. Answers whether it opened a composer.
let composeSeq = 0;
export async function startCompose(mode) {
  const seq = ++composeSeq;
  if (!(await compose.close(true))) return;
  const me = $("account").textContent;
  const body = currentBody, images = bodyImages;
  if (mode !== "new" && (!body || !state.openId || body.message.id !== state.openId)) { status("open a message first", { blink: true }); return; }
  hideReaderForCompose(true);
  try {
    // the reader stays hidden only if a composer is open once the opening is over
    if (mode === "new") { const opened = await compose.open({ mode, myEmail: me, acct: viewAcct() }); hideReaderForCompose(compose.isOpen()); return opened; }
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
export async function composeMany(mode, ids) {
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

// A saved draft's body (api.body) as the composer takes it when the draft is opened again. A draft
// that carries a message (an attached .eml) comes with that message's text after its own, as the
// reader shows it; its own text is read from its source instead, with its pictures in place, so
// that a save does not put the attached message's text into the draft as the user's. No part of
// the attached message is listed as a file of the draft (Yahoo's are left out by ownFiles), so
// none is sent twice.
export async function draftBody(id) {
  const r = await api.body(id);
  if (!r.attachments.some(isMessageFile)) return r;
  const own = readMessage(await api.rawMessage(id));
  return { ...r, html: own.html != null ? withPictures(own.html, own.images) : "", text: own.text, hasHtml: own.html != null };
}

export async function editDraft(i, { anyway = false } = {}) {
  const m = state.messages[i]; if (!m) return;
  const seq = ++composeSeq;              // a later click on another draft wins
  if (!(await compose.close(true))) return;
  status("loading draft...");
  let r;
  try { r = await draftBody(m.id); } catch (e) { if (api.isGone(e)) messageGone(m.id); else handleError(e, "draft"); return; }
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
export const pendingSends = [];
let sendTicker = null;
// job: { label, run(), restore() (the message back where it came from, after a send that failed or
// was cancelled) }, and for a message a rule sends: hold (seconds it waits at least), what (the
// words of its failure), cancelText and cancel() (what a cancel says and does instead of restore).
export function scheduleSend(job) {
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

export async function cancelSend(entry = pendingSends[pendingSends.length - 1]) {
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

// Closing or reloading the tab would drop messages still waiting to be sent, composer changes not
// yet in Drafts, and changes to messages under way (busy: an action, an undo or a rule's run, which
// may not have reached the mail service yet); the browser asks first.
window.addEventListener("beforeunload", e => {
  if (pendingSends.length || compose.hasUnsaved() || busy) { e.preventDefault(); e.returnValue = ""; }
});
