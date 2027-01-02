// The reader: opening a message and keeping its body, its frame and document, its pictures, its
// zoom, the contact cards, and printing.
import * as api from "./api.js";
import { remember, rememberUntil } from "./cache.js";
import * as compose from "./compose.js";
import * as contacts from "./contacts.js";
import * as viewer from "./viewer.js";
import * as people from "./people.js";
import * as rulerun from "./rulerun.js";
import { darkenHtml, PAGE as DARK } from "./darken.js";
import { attr, esc, noBidi, plural } from "./text.js";
import * as symbols from "./symbols.js";
import { $, fmtDate, folderType, plainSubject, saveSettings, settings, state,
  toDate } from "./state.js";
import { handleError, noConnection, notify, status } from "./notices.js";
import { ruleNotes } from "./folders.js";
import { loadList, targetIds } from "./list.js";
import { findFrom, forgetKept, goToMessage, openContacts, searchPerson, writeTo } from "./views.js";
import { cleanHtml, inlineImages } from "./clean.js";
import { editDraft } from "./writing.js";
import { act, byIds, outOfMail, removeLocal, rowInTrash, rowIsDraft, rowTypes,
  setFlagRows } from "./actions.js";
import { onKey } from "./keys.js";
import { applyLayout } from "./settingsbox.js";
import { ACTIVITY, markActive } from "./checks.js";

// ---------- reader ----------
export let currentBody = null;
// The row of the message in the reader, which a search that does not find it leaves there.
export let readerRow = null;
let markReadTimer = null;

// ---------- contact cards ----------
// Hover an address in the reader header or a sender in the list to see what the address book
// knows about the person and the last messages exchanged with them.
const addrHtml = l => (l || []).map(a => `<span class="who" data-email="${attr(a.email || "")}" data-name="${attr(a.name || "")}">${esc(a.name ? `${a.name} <${a.email}>` : a.email || "")}</span>`).join(", ");

let cardTimer = null, cardHideTimer = null, cardFor = null;
export function wireContactCards() {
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

export function closeCard() { $("card").classList.add("hidden"); cardFor = null; }

let cardSeq = 0;
export async function openCard(anchor, email, name) {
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

// look: "light" (as written), "dark" (declared colours darkened, see darken.js) or "dim" (as
// written, at 90% brightness so a white message does not glare in a dark app).
// Images come only from where the provider allows (api.IMAGE_SRC) and data: URLs, and are asked
// for without a referrer. The document says so itself, since the frame's own referrerpolicy
// attribute covers only the loading of the frame, not what the document in it then asks for.
export function bodyDoc(html, images, look = "light") {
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
export let bodyImages = false;
export const darkApp = () => document.documentElement.dataset.theme === "dark";
export function showBody(images = bodyImages) {
  bodyImages = images;
  const look = !darkApp() ? "light" : settings.readerOriginal ? "dim" : "dark";
  setFrame(bodyDoc(look === "dark" ? darkenHtml(currentBody.html) : currentBody.html, images, look), look === "dark" ? DARK.bg : "#fff");
  if (images) watchImages($("r-body"), currentBody);
}

// The pictures of the open message that could not load (gone at the sender, refused, a part of the
// message that could not be had, or with no address), each handed to noteFailedProxy (the diagnostic
// below) and then to mendImage. A picture has no address when its sender's was one that means
// nothing outside their own device (iPhone Mail can write blob:applewebdata:...), which the mail
// service or cleanHtml takes out. The frame's load event waits for every picture, so those of the
// message as first shown have failed before it, and a listener added then hears only those that
// fail later; the others are found when it fires, as the pictures that finished loading with no
// width, which one with no address counts as. One still loading is left alone, and an SVG with no
// size of its own has a width all the same.
// Only while the message's pictures are on: with them off the reader hides every picture, which
// the frame's policy refuses.
function watchImages(frame, body) {
  const failed = img => { noteFailedProxy(img, body); mendImage(img); };
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    if (!doc) return;
    for (const img of [...doc.images]) if (img.complete && !img.naturalWidth) failed(img);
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
export function syncDarkButton() {
  const b = $("r-dark");
  b.classList.toggle("hidden", !darkApp());
  b.textContent = settings.readerOriginal ? "☾" : "☀";
  b.title = settings.readerOriginal ? "Darken messages" : "Show messages in their original colours";
}
export function toggleReaderColours() {
  settings.readerOriginal = !settings.readerOriginal;
  saveSettings(); syncDarkButton();
  if (currentBody && state.openId) showBody();
}
// An HTML attachment is shown as a message is: cleaned, and in a dark theme darkened, unless
// messages are shown in their original colours.
export function attachedHtml(source) {
  const html = cleanHtml(source), dark = darkApp() && !settings.readerOriginal;
  return { html: dark ? darkenHtml(html) : html, page: dark ? DARK : null };
}

// The message zoom, on top of the text size setting, is one choice for every message read or
// written: steps of 10% between 50% and 300%, 0 back to normal. The open frame, or the editor, is
// scaled in place, so the message keeps its scroll position; the next message gets it from bodyDoc
// or from the composer as it opens. A badge over the pane shows the level for a moment.
export const messageScale = () => settings.textPct * settings.messageZoom / 10000;
export function zoomMessage(dir) {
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
export function zoomContact(dir) {
  settings.contactZoom = dir === 0 ? 100 : Math.min(300, Math.max(50, settings.contactZoom + dir * 10));
  saveSettings();
  applyLayout();
  showZoomBadge($("person").querySelector(".p-recent") || $("person"), settings.contactZoom);
}
// Ctrl+wheel takes the same steps, through zoom(dir). A wheel notch comes as one event with a
// delta of about 100, and a pinch on a touch screen or touchpad as many Ctrl+wheel events with
// small deltas (Chromium gives a pinch 100 × ln(scale) in all). The deltas add up, and a step is
// taken each time they reach WHEEL_STEP, never more than one for an event: a notch is one step,
// and a pinch takes a step each time the distance between the fingers changes by about a sixth.
// A turn the other way starts the count again.
const WHEEL_STEP = 15;
let wheelSum = 0;
export function wheelZoom(e, zoom) {
  e.preventDefault();
  if (e.deltaY * wheelSum < 0) wheelSum = 0;
  wheelSum += e.deltaMode ? Math.sign(e.deltaY) * WHEEL_STEP : e.deltaY;
  if (Math.abs(wheelSum) < WHEEL_STEP) return;
  zoom(wheelSum < 0 ? 1 : -1);
  wheelSum = 0;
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
export const keptUnread = new Set();
// A row opened by the user (a click, Enter) opens as what it is: a draft in the composer, to go
// on writing it, any other message in the reader.
export const openOrEdit = i => rowIsDraft(state.messages[i]) ? editDraft(i) : open(i);
export async function open(i, how = "user") {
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
export const bodyCache = new Map();
const BODIES = { max: 300, maxBytes: 32 << 20, sizeOf: r => 2 * ((r.html?.length || 0) + (r.text?.length || 0)) };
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
export async function openMessage(m, how = "user") {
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

// A message removed elsewhere (another device, or a draft already discarded) leaves the list and
// the rows other views keep quietly; the list is refreshed in case more changed.
export function messageGone(id) {
  if (state.openId === id) clearReader();
  removeLocal([id]); forgetKept([id]);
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
export let keyedAt = 0;
const byMouse = () => { keyedAt = 0; };
export const folderKeys = () => $("folder-list").classList.contains("kb");
document.addEventListener("keydown", e => { if (e.key === "Tab") keyedAt = Date.now(); }, true);
document.addEventListener("mousedown", byMouse, true);
// ← and → move the keyboard between the panes, as they lie: the folders, the list, the message (its
// frame, where the arrows then scroll it, its buttons and its files). Whether there was a pane that way.
export function movePane(dir) {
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
// Where the message in a frame is being read: the path of child indexes from its body down to the
// deepest element at the top of the view, where that element starts against the top of the view,
// and how far the message is scrolled sideways. None at the top of the message, or while the frame
// is not shown. A redraw changes attributes only (picture addresses, colours), so the new message
// has the same elements; the same scroll distance would not do, since pictures that appear above
// the place take room.
function readingPlace(frame) {
  const doc = frame.contentDocument, win = frame.contentWindow;
  if (!doc?.body || !win || (!win.scrollY && !win.scrollX) || !frame.getClientRects().length) return null;
  const path = [];
  for (let el = doc.body; ;) {
    const i = [...el.children].findIndex(c => c.getBoundingClientRect().bottom > 0);
    if (i < 0) break;
    path.push(i); el = el.children[i];
  }
  return { path, top: atPath(doc, path).getBoundingClientRect().top, x: win.scrollX };
}
// The element at a path of child indexes from the body, or as far along it as the message goes.
function atPath(doc, path) {
  let el = doc.body;
  for (const i of path) { const c = el.children[i]; if (!c) break; el = c; }
  return el;
}
// The message drawn again at that place, unless it was scrolled meanwhile. Pictures that load after
// this and take room above the place leave it where it is: the browser keeps in view what was.
function goToPlace(doc, place) {
  const win = doc.defaultView;
  if (win.scrollY || win.scrollX) return;
  win.scrollTo(place.x, atPath(doc, place.path).getBoundingClientRect().top - place.top);
}
// A frame's message once it is parsed, well before its load event, which waits for every picture.
function whenParsed(f, then, until = Date.now() + 3000) {
  if ($("r-body") !== f || Date.now() > until) return;
  const doc = f.contentDocument;
  if (doc?.URL === "about:srcdoc" && doc.readyState !== "loading") then(doc);
  else requestAnimationFrame(() => whenParsed(f, then, until));
}
// The same message drawn again (its pictures loaded, the theme switched, a setting changed) keeps
// the keyboard it had and the place it was read at: the frame it was in leaves the page, which
// would give the keys to the message list, and the new one starts at the top.
let framedId = null;   // the message the frame shows
function setFrame(doc, bg = "#fff") {
  const old = $("r-body");
  const again = framedId === state.openId;
  const keep = again && document.activeElement === old, place = again ? readingPlace(old) : null;
  framedId = state.openId;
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
    if (document.activeElement !== f) f.classList.remove("kb");   // left while its pictures loaded
    // An in-message anchor (#section) would resolve against the app's URL and load it into the
    // frame; the app scrolls to the target instead.
    doc?.addEventListener("click", e => {
      const a = e.target.closest?.('a[href^="#"]'); if (!a) return;
      e.preventDefault();
      let id = a.getAttribute("href").slice(1); try { id = decodeURIComponent(id); } catch { /* as written */ }
      (id && (doc.getElementById(id) || doc.getElementsByName(id)[0]))?.scrollIntoView();
    });
    // Ctrl+wheel over the message zooms the message, not the tab.
    doc?.addEventListener("wheel", e => { if (e.ctrlKey) wheelZoom(e, zoomMessage); }, { passive: false });
  });
  f.srcdoc = doc;
  old.replaceWith(f);
  if (keep) { f.classList.toggle("kb", old.classList.contains("kb")); f.contentWindow?.focus(); }
  if (place) whenParsed(f, d => goToPlace(d, place));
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
    // has its folder counted here (setFlagRows).
    const fire = () => {
      const row = () => state.messages.find(x => x.id === m.id);
      if (state.openId !== m.id || (row() || m).flags?.read) return;
      if (document.hidden) { document.addEventListener("visibilitychange", function again() { if (document.hidden) return; document.removeEventListener("visibilitychange", again); if (state.openId === m.id) arm(); }); return; }
      act(async send => {
        try { await setFlagRows([row() || m], "read", true, send); }
        catch (e) { handleError(e, "mark read"); }
      }, { entry: false });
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

export async function loadImages() {
  if (!currentBody) return;
  const id = state.openId;
  currentBody.html = await inlineImages(currentBody.html, currentBody);
  if (state.openId === id) { showBody(true); $("r-images").classList.add("hidden"); }
}

// A change to the links setting redraws the open message at once, so a link that cleaning broke
// can be had as the sender wrote it without opening the message again.
export async function relinkBody() {
  const body = currentBody;
  if (!body || !state.openId) return;
  let html = cleanHtml(body.source, body);
  if (bodyImages) html = await inlineImages(html, body);
  if (currentBody !== body) return;
  body.html = html;
  showBody();
}

const READER_EMPTY = "Select a message to read it. Press ? for keyboard shortcuts.";
export function clearReader() {
  state.openId = null; currentBody = null; readerRow = null;
  $("reader-empty").textContent = READER_EMPTY;
  $("r-attach").classList.add("hidden");
  clearTimeout(markReadTimer);
  $("reader-empty").classList.remove("hidden");
  $("reader-head").classList.add("hidden");
  $("r-body").classList.add("hidden");
}

// ---------- print ----------
// Opens print.html in a new tab with the messages' sanitised HTML; several selected messages print as one document.
// Whether the remote images of a message (r: its body, api.body) load by the setting: always, never,
// or except in Spam and Trash and in a draft or sent copy that holds pictures the composer held
// (compose.heldIn: a reply or forward of mail whose images were not loaded).
export function autoImages(r) {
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
export async function printMessages(ids = state.marked.size ? targetIds() : (currentBody ? [currentBody.message.id] : [])) {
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
