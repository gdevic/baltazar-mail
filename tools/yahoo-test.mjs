// Session values and folder records as Yahoo may send them. node tools/yahoo-test.mjs
import { createRequire } from "node:module";
// The adapter imports the shared modules beside it, so it is tested as built.
createRequire(import.meta.url)("./build.js").build("yahoo");
const { parseBootstrap, normalizeFolders, isMessageId, isInlineRef, isListed, saveRequest, TIMEOUTS, Timeout, folders, send, rawMessage, bootstrap, signIn, NotSignedIn, link, conversation, refsOf, headers, list, query, KEPT_SUBJECT, listed } = await import("../dist/baltazar-mail-yahoo/api.js");

let fail = 0;
const ok = (cond, what) => { if (!cond) { fail++; console.log("FAIL", what); } };
const page = obj => `<html><script>window.foo={"appId":"Wrong"};window.AppBootstrapData = ${JSON.stringify(obj)};</script></html>`;

// The top-level keys win over same-named keys nested earlier or inside primaryMailbox.
const s = parseBootstrap(page({ config: { appId: "YMailNorrin" }, appId: "YMailCLDNovation", mailWssid: "w1",
  primaryMailbox: { owner: { id: "OWNER", email: "owner@x" }, id: "MB1", email: "me@yahoo.com" } }));
ok(s?.appId === "YMailCLDNovation" && s.wssid === "w1" && s.mailboxId === "MB1" && s.email === "me@yahoo.com", "nested keys do not win: " + JSON.stringify(s));
// Strings containing braces and quotes do not end the object early.
const t = parseBootstrap(page({ note: 'a } b " { c', appId: "A", mailWssid: "W", primaryMailbox: { id: "M" } }));
ok(t?.appId === "A" && t.mailboxId === "M" && t.email === "", "braces inside strings: " + JSON.stringify(t));
// Not JSON (a script object literal): the plain key search still finds the values.
const u = parseBootstrap(`<script>window.AppBootstrapData={appIdLabel:undefined,"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}};</script>`);
ok(u?.appId === "A" && u.wssid === "W" && u.mailboxId === "M" && u.email === "e@x", "fallback for non-JSON: " + JSON.stringify(u));
// Signed out: Yahoo's landing page.
ok(parseBootstrap("<html><title>Yahoo Mail</title></html>") === null, "signed-out page");
ok(parseBootstrap(page({ appId: "A", primaryMailbox: { id: "M" } })) === null, "missing wssid");

const f = normalizeFolders([{ id: 1, name: "Inbox", types: ["INBOX"] }, { id: "88" }, null, { name: "no id" }, { id: "9", name: "", types: "USER" }]);
ok(f.length === 3, "records without an id dropped: " + f.length);
ok(f[0].id === "1" && f[0].types[0] === "INBOX", "ids are strings");
ok(f[1].name === "Folder 88" && Array.isArray(f[1].types) && !f[1].types.length, "missing name and types filled in");
ok(f[2].name === "Folder 9" && f[2].types.length === 0, "bad types and empty name");
ok(normalizeFolders(undefined).length === 0, "no list at all");

// Message ids go into Yahoo queries; a save refuses any that is not in Yahoo's id alphabet.
ok(isMessageId("AJk9_x-1") && !isMessageId("X) OR id:(Y") && !isMessageId("") && !isMessageId(undefined) && !isMessageId("a".repeat(65)), "message id alphabet");

// An inline reference is a part thumbnail of the message itself, by its id or its immutable id.
{
  const part = msg => `https://cloud-apis.mail.yahoo.com/ws/v3/mailboxes/@.id==MB1/messages/@.id==${msg}/content/parts/@.id==2/thumbnail&appid=x`;
  const body = { message: { id: "M1", immutableid: "IMM1" } };
  ok(isInlineRef(part("M1"), body) && isInlineRef(part("IMM1"), body) && !isInlineRef(part("M2"), body) && !isInlineRef(part("M1"), null) && !isInlineRef("https://evil.example/x.png", body), "inline references are the message's own parts");
}
// The strip lists the attachments Yahoo gives an https download link.
ok(isListed({ downloadUrl: "https://cloud-apis.mail.yahoo.com/dl/pdf" }) && !isListed({ downloadUrl: "" }) && !isListed({ downloadUrl: "http://x.example/y" }) && !isListed({}), "attachments without a download link are not listed");
const base = { csid: "1", subject: "s", from: { email: "me@x" }, draftFolderId: "3" };
ok(saveRequest({ ...base, inReplyTo: { id: "AJk9", replied: true }, refs: [{ messageId: "B1", partId: "2" }] }).payloadParts[0].payload.message.inReplyTo.messageReference.id === "AJk9", "good ids pass");
const throws = d => { try { saveRequest(d); return false; } catch { return true; } };
ok(throws({ ...base, inReplyTo: { id: "X) OR id:(Y", replied: true } }), "bad reply id refused");
ok(throws({ ...base, refs: [{ messageId: "a/b", partId: "2" }] }), "bad attachment message id refused");

// A stalled connection ends in an error within the deadline; a stalled send says it may have gone.
{
  const store = {};
  globalThis.chrome = { storage: { session: { get: async k => ({ [k]: store[k] }), set: async o => Object.assign(store, o), remove: async k => { delete store[k]; } } }, runtime: { sendMessage: async () => {} } };
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  // the page answers at once; every other request stalls until it is aborted
  globalThis.fetch = (url, init) => String(url) === "https://mail.yahoo.com/" ? Promise.resolve(new Response(boot)) :
    new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal.reason)));
  Object.assign(TIMEOUTS, { page: 200, batch: 200, perMB: 100, raw: 200 });
  const alive = setInterval(() => {}, 100);   // Node's timeout signals do not hold the process open
  const outcome = async p => { const t0 = Date.now(); try { await p; return { ok: true }; } catch (e) { return { e, ms: Date.now() - t0 }; } };
  const a = await outcome(folders());
  ok(a.e instanceof Timeout && a.ms < 1500 && /did not answer within/.test(a.e.message), "a stalled request times out: " + (a.e?.message || "resolved"));
  const b = await outcome(rawMessage("M1"));
  ok(b.e instanceof Timeout, "a stalled message source times out: " + (b.e?.message || "resolved"));
  const c = await outcome(send({ ...base, to: [{ email: "x@y.z" }] }, "2"));
  ok(c.e instanceof Timeout && /may still have been sent/.test(c.e.message), "a stalled send says it may have been sent: " + (c.e?.message || "resolved"));
  // a file's size buys time: 3 MB at 100 ms per MB on top of 200 ms
  const big = new File([new Uint8Array(3 * 1048576)], "big.bin");
  const d = await outcome(send({ ...base, to: [{ email: "x@y.z" }], files: [big] }, "2"));
  ok(d.e instanceof Timeout && d.ms >= 450, "uploads get time per megabyte: " + d.ms + " ms");
  clearInterval(alive);
}

// A send answered with a server error, or with what is not Yahoo's JSON, may have gone; one whose
// request Yahoo refused did not.
{
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  let answer;
  globalThis.fetch = url => Promise.resolve(String(url) === "https://mail.yahoo.com/" ? new Response(boot) : answer());
  const sent = async (body, status) => { answer = () => new Response(body, { status }); try { await send({ ...base, to: [{ email: "x@y.z" }] }, "2"); return null; } catch (e) { return e; } };
  const gateway = await sent("<html>Bad gateway</html>", 502);
  const failed = await sent(JSON.stringify({ error: { code: "EC-5000", message: "internal" } }), 500);
  const cut = await sent('{"result":{"respon', 200);
  const refused = await sent(JSON.stringify({ error: { code: "EC-4001", message: "bad request" } }), 400);
  const tooLarge = await sent("<html>Request too large</html>", 413);
  ok(gateway?.mayHaveSent && /may still have been sent/.test(gateway.message), "a send answered by a gateway's page may have gone: " + gateway?.message);
  ok(failed?.mayHaveSent && cut?.mayHaveSent, "and so may one answered with a server error, or cut short: " + JSON.stringify({ failed: failed?.message, cut: cut?.message }));
  ok(refused && !refused.mayHaveSent && tooLarge && !tooLarge.mayHaveSent, "one whose request Yahoo refused did not: " + JSON.stringify({ refused: refused?.message, tooLarge: tooLarge?.message }));
}

// A forward is saved alone first, and not sent when Yahoo could not copy all of the original's
// attachments (HTTP 206): the error names those left out and the copy saved in Drafts. A part the
// send's own save dropped is a warning on the answer, since the message went.
{
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  const asked = [];
  let saveCode = 206, sendSaveCode = 200;
  globalThis.fetch = async url => {
    if (String(url) === "https://mail.yahoo.com/") return new Response(boot);
    const name = new URL(String(url)).searchParams.get("name");
    asked.push(name);
    const message = { id: "DRAFT1", immutableid: "IMM1", csid: "1", attachments: [{ partId: "2", filename: "kept.pdf", disposition: "attachment" }] };
    const responses = [{ id: "SaveMessage", httpCode: name === "messages.saveV3" ? saveCode : sendSaveCode, response: { result: { message } } }];
    if (name === "messages.saveAndSend") responses.push({ id: "GetSimpleBody", httpCode: 200, response: { result: {} } }, { id: "SendMessage", httpCode: 200, response: { result: {} } });
    return new Response(JSON.stringify({ result: { responses, status: {} }, error: null }));
  };
  const attempt = async d => { try { return { value: await send(d, "2") }; } catch (e) { return { e }; } };
  const fwd = { ...base, to: [{ email: "x@y.z" }], inReplyTo: { id: "AJk9", forwarded: true },
    refs: [{ messageId: "AJk9", partId: "2", filename: "kept.pdf" }, { messageId: "AJk9", partId: "3", filename: "lost.zip" }] };
  const held = await attempt(fwd);
  ok(held.e && held.e.message === "Yahoo could not copy lost.zip from the original message." && held.e.savedId === "DRAFT1" && !held.e.mayHaveSent && asked.join() === "messages.saveV3",
    "a forward Yahoo saved without some attachments is not sent: " + JSON.stringify({ e: held.e?.message, savedId: held.e?.savedId, asked }));
  asked.length = 0; saveCode = 200;
  const whole = await attempt(fwd);
  ok(whole.value && !whole.value.warning && asked.join() === "messages.saveV3,messages.saveAndSend", "a whole save is then sent: " + JSON.stringify({ e: whole.e?.message, asked }));
  asked.length = 0; sendSaveCode = 206;
  const late = await attempt(fwd);
  ok(late.value?.warning === "The message was sent without lost.zip: Yahoo could not copy it from the original message.", "a part dropped by the send's own save is said: " + JSON.stringify({ e: late.e?.message, warning: late.value?.warning }));
  asked.length = 0; sendSaveCode = 200;
  const plainSend = await attempt({ ...base, to: [{ email: "x@y.z" }] });
  ok(plainSend.value && asked.join() === "messages.saveAndSend", "a message that forwards nothing is saved and sent in one request: " + JSON.stringify(asked));
}

// A message's headers come from the start of its source: what follows the empty line that ends them
// is never read, and the download is stopped. The headers are kept for the next rule that asks.
{
  const store = {};
  globalThis.chrome = { storage: { session: { get: async k => ({ [k]: store[k] }), set: async o => Object.assign(store, o), remove: async k => { delete store[k]; } } }, runtime: { sendMessage: async () => {} } };
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  const enc = new TextEncoder(), parts = ["Subject: hi\r\nList-Id: <dev.exa", "mple.org>\r\nPrecedence: bulk\r\n\r\nbody that", " must not be read"];
  let sources = 0, pulled = 0, cancelled = false, asked = "";
  globalThis.fetch = async url => {
    if (String(url) === "https://mail.yahoo.com/") return new Response(boot);
    sources++; asked = String(url);
    return new Response(new ReadableStream({
      pull(c) { if (pulled >= 2) throw new Error("read past the headers"); c.enqueue(enc.encode(parts[pulled++])); },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 }));
  };
  const h = await headers({ id: "M77" }), again = await headers({ id: "M77" });
  ok(h["list-id"] === "<dev.example.org>" && h.precedence === "bulk" && !("body that" in h) && Object.keys(h).length === 3, "headers from the start of the source: " + JSON.stringify(h));
  ok(pulled === 2 && cancelled, "the rest of the source is not read: " + JSON.stringify({ pulled, cancelled }));
  ok(again === h && sources === 1 && asked.includes("/messages/@.id==M77/content/rawplaintext"), "kept for the next ask: " + sources);
}

// parallel sign-ins share one page fetch; a session Yahoo calls stale (EC-4008) gets one fresh sign-in
{
  Object.assign(TIMEOUTS, { page: 30000, batch: 30000, perMB: 1000, raw: 30000 });
  const store = {};
  globalThis.chrome = { storage: { session: { get: async k => ({ [k]: store[k] }), set: async o => Object.assign(store, o), remove: async k => { delete store[k]; } } }, runtime: { sendMessage: async () => {} } };
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  let pages = 0, stale = 1;
  const ok200 = JSON.stringify({ result: { responses: [{ id: "GetFolders", httpCode: 200, response: { result: { folders: [], accounts: [] } } }] }, error: null });
  globalThis.fetch = async url => {
    if (String(url) === "https://mail.yahoo.com/") { pages++; await new Promise(r => setTimeout(r, 20)); return new Response(boot); }
    if (stale-- > 0) return new Response(JSON.stringify({ error: { code: "EC-4008" } }));
    return new Response(ok200);
  };
  await Promise.all([bootstrap(true), bootstrap(true), bootstrap(true)]);
  ok(pages === 1, "parallel sign-ins fetch the page once: " + pages);
  pages = 0;
  const r = await folders().then(() => "ok", e => e.name);
  ok(r === "ok" && pages === 1, "EC-4008 gets one fresh sign-in, then succeeds: " + JSON.stringify({ r, pages }));
  stale = 5;
  const r2 = await folders().then(() => "ok", e => e instanceof NotSignedIn ? "signin" : e.message);
  ok(r2 === "signin", "a second EC-4008 means signed out: " + r2);
  // an expired wssid (EC-4003, HTTP 400) gets the same fresh sign-in; a second one is reported as it is
  const expired = () => new Response(JSON.stringify({ error: { code: "EC-4003", details: { wssid: "W2" } } }), { status: 400 });
  const plain = globalThis.fetch;
  let old = 0;
  globalThis.fetch = async url => String(url) !== "https://mail.yahoo.com/" && old-- > 0 ? expired() : plain(url);
  stale = 0;
  await bootstrap(true);
  pages = 0; old = 1;
  const r3 = await folders().then(() => "ok", e => e.name);
  ok(r3 === "ok" && pages === 1, "EC-4003 gets one fresh sign-in, then succeeds: " + JSON.stringify({ r3, pages }));
  old = 5;
  const r4 = await folders().then(() => "ok", e => e.name === "ApiError" ? e.detail?.code : e.name);
  ok(r4 === "EC-4003", "a second EC-4003 is reported, not a sign-out: " + r4);
}

// A conversation is one search by Yahoo's conversation id, outside Spam, Trash and the hidden
// folders; an id that is not Yahoo's digits never reaches a query, and a message without one
// names no conversation.
{
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  const sent = [];
  globalThis.fetch = async (url, init) => {
    if (String(url) === "https://mail.yahoo.com/") return new Response(boot);
    sent.push(JSON.parse(init.body.get("batchJson")));
    const messages = [{ id: "M3", conversationId: "123" }, { id: "M1", conversationId: "123" }];
    return new Response(JSON.stringify({ result: { responses: [{ id: "GetMessageGroupList", httpCode: 200, response: { result: { messages } } }] }, error: null }));
  };
  const c = await conversation({ id: "M1", conversationId: "123" });
  const query = decodeURIComponent(sent[0]?.requests[0].uri.split("q=")[1] || "");
  ok(c.complete && c.messages.map(m => m.id).join() === "M3,M1" && sent.length === 1 && /(^| )conversationId:123( |$)/.test(query) && /(^| )count:300( |$)/.test(query)
    && query.includes("-folderType:(TRASH)-folderType:(BULK)") && query.includes("-folderType:(SYNC)-folderType:(INVISIBLE)"), "one search by conversation id, outside Spam, Trash and hidden folders: " + JSON.stringify({ query, ids: c.messages.map(m => m.id) }));
  const refused = await conversation({ id: "M1", conversationId: "123) OR (x" }).then(() => "answered", e => e.name);
  const none = await conversation({ id: "M1" });
  ok(refused === "ApiError" && none.complete && !none.messages.length && sent.length === 1, "a malformed id is refused and a missing one names nothing, neither asking Yahoo: " + JSON.stringify({ refused, none, asked: sent.length }));
}
// Keep in mailbox's draft is in no list or search, and counts as listed; a message of the same
// subject that is not a draft is shown
{
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  const draft = { id: "K1", csid: "kept-1", headers: { subject: KEPT_SUBJECT }, folder: { id: "3", types: ["DRAFT"] } };
  const other = { id: "K2", headers: { subject: KEPT_SUBJECT }, folder: { id: "1", types: ["INBOX"] } };
  globalThis.fetch = async url => String(url) === "https://mail.yahoo.com/" ? new Response(boot)
    : new Response(JSON.stringify({ result: { responses: [{ id: "GetMessageGroupList", httpCode: 200, response: { result: { messages: [{ id: "D1", headers: { subject: "A draft" }, folder: { id: "3", types: ["DRAFT"] } }, draft, other] } } }] }, error: null }));
  const l = await list("3", 3, 0), s = await query("folderId:3", 3, 0);
  ok(l.messages.map(m => m.id).join() === "D1,K2" && l.hidden.map(m => m.id).join() === "K1" && listed(l) === 3 && s.hidden?.[0]?.csid === "kept-1",
    "the kept draft is hidden from a list and a search: " + JSON.stringify({ shown: l.messages.map(m => m.id), hidden: l.hidden?.map(m => m.id), listed: listed(l) }));
  // a search marks the words it matched in a subject (seen live 2026-12-06: the kept draft went unrecognised in a search by its subject)
  const marked = KEPT_SUBJECT.split("-").map(w => `^_${w}^_`).join("-");
  globalThis.fetch = async url => String(url) === "https://mail.yahoo.com/" ? new Response(boot)
    : new Response(JSON.stringify({ result: { responses: [{ id: "GetMessageGroupList", httpCode: 200, response: { result: { messages: [{ ...draft, headers: { subject: marked } }] } } }] }, error: null }));
  const found = await query(`folderId:3 subject:"${KEPT_SUBJECT}"`, 3, 0);
  ok(found.hidden?.map(m => m.id).join() === "K1" && !found.messages.length, "the kept draft is recognised in a search, its subject's hit marks aside: " + JSON.stringify({ shown: found.messages.map(m => m.id), hidden: found.hidden?.map(m => m.id) }));
}
// What a row names of its conversation: Message-ID, In-Reply-To and References, as Yahoo gives
// them in a list or as one header's text, with or without their brackets
{
  const r = JSON.stringify(refsOf({ headers: { messageIdRfc822: "<c@x.com>", inReplyTo: "<b@x.com>", referenceList: ["<a@x.com>", "<b@x.com>"] } }));
  ok(r === JSON.stringify({ id: "c@x.com", parent: "b@x.com", refs: ["a@x.com", "b@x.com"] }), "a row's ids: " + r);
  const s = JSON.stringify(refsOf({ headers: { messageIdRfc822: " c@x.com ", inReplyTo: "<b@x.com> (Bob's message of Monday)", referenceList: "<a@x.com>\r\n <b@x.com>" } }));
  ok(s === JSON.stringify({ id: "c@x.com", parent: "b@x.com", refs: ["a@x.com", "b@x.com"] }), "a bare id, a comment, a folded header: " + s);
  const t = JSON.stringify([refsOf({ headers: {} }), refsOf({}), refsOf({ headers: { messageIdRfc822: "not an id", inReplyTo: "", referenceList: [] } })]);
  ok(t === JSON.stringify(Array(3).fill({ id: "", parent: "", refs: [] })), "nothing named: " + t);
}

// Yahoo asking to confirm the sign-in sends requests on to its sign-in site, which the browser
// stops, so fetch fails as though the network were down. A batch follows no redirect, so one sent
// there fails at once as NotSignedIn("renew"). Any other request that fails so is asked again, the
// same address as a GET that follows no redirect: a redirect is the same sign-in to confirm, and
// with no answer to either the network is down.
{
  const boot = '<script>window.AppBootstrapData={"appId":"A","mailWssid":"W","primaryMailbox":{"id":"M","email":"e@x"}}</script>';
  const redirected = { type: "opaqueredirect", status: 0, body: null, text: async () => "" };
  const isBatch = url => String(url).startsWith("https://mail.yahoo.com/c/ws/v3/batch");
  const okFolders = () => new Response(JSON.stringify({ result: { responses: [{ id: "GetFolders", httpCode: 200, response: { result: { folders: [], accounts: [] } } }] }, error: null }));
  let asks = [];
  link.waits = false;
  globalThis.fetch = async (url, init = {}) => { asks.push([isBatch(url) ? "batch" : String(url), init.method || "GET", init.redirect || "follow"]); return isBatch(url) ? redirected : new Response(boot); };
  await bootstrap(true);
  asks = [];
  const r0 = await folders().then(() => "ok", e => e instanceof NotSignedIn ? e.code : e.name);
  ok(r0 === "renew" && JSON.stringify(asks) === '[["batch","POST","manual"]]', "a batch sent on to the sign-in site is a sign-in to confirm, at once: " + JSON.stringify({ r0, asks }));
  asks = [];
  globalThis.fetch = async (url, init = {}) => { asks.push([String(url), init.method || "GET", init.redirect || "follow"]); if (init.redirect === "manual") return redirected; throw new TypeError("Failed to fetch"); };
  const r = await bootstrap(true).then(() => "ok", e => e instanceof NotSignedIn ? e.code : e.name);
  ok(r === "renew" && JSON.stringify(asks) === '[["https://mail.yahoo.com/","GET","follow"],["https://mail.yahoo.com/","GET","manual"]]', "a session page sent elsewhere is asked again and found a sign-in to confirm: " + JSON.stringify({ r, asks }));
  asks = [];
  globalThis.fetch = async (url, init = {}) => { asks.push(init.redirect || "follow"); throw new TypeError("Failed to fetch"); };
  const r2 = await bootstrap(true).then(() => "ok", e => e.name);
  ok(r2 === "Offline" && asks.join() === "follow,manual", "with no answer at all it is the network: " + JSON.stringify({ r2, asks }));
  // the sign-in button: Yahoo's page in a small window of its own, the session tried each time a
  // page of mail.yahoo.com finishes loading, and the window closed once the mail API takes it, not
  // merely once the page reads; closing it first ends the sign-in unfinished
  const on = () => { const fns = new Set(); return { fns, addListener: f => fns.add(f), removeListener: f => fns.delete(f) }; };
  const made = [], removed = [], updated = on(), gone = on();
  Object.assign(globalThis.chrome, {
    windows: { create: async o => { made.push(o); return { id: 7, tabs: [{ id: 70 }] }; }, remove: async id => { removed.push(id); }, update: async () => {}, onRemoved: gone },
    tabs: { onUpdated: updated },
  });
  let renewed = false;
  globalThis.fetch = async url => { if (String(url) === "https://mail.yahoo.com/") return new Response(boot); if (isBatch(url)) return renewed ? okFolders() : redirected; throw new Error("unexpected " + url); };
  const tick = () => new Promise(r => setTimeout(r, 30));
  const loaded = url => { for (const f of [...updated.fns]) f(70, { status: "complete" }, { url }); };
  const p = signIn();
  await tick();
  const opened = { made: made.length, type: made[0]?.type, url: made[0]?.url };
  loaded("https://mail.yahoo.com/");
  await tick();
  const still = removed.length;
  renewed = true;
  loaded("https://login.yahoo.com/account/challenge");
  await tick();
  const notMail = removed.length;
  loaded("https://mail.yahoo.com/c/n/?reason=n8_cloud");
  const s = await p;
  ok(opened.made === 1 && opened.type === "popup" && opened.url === "https://mail.yahoo.com/", "Yahoo's page opens in a window of its own: " + JSON.stringify(opened));
  ok(still === 0 && notMail === 0 && s.mailboxId === "M" && removed.join() === "7" && !updated.fns.size && !gone.fns.size,
    "it stays while the page reads but the mail API is sent on, and closes itself once the API takes the session: " + JSON.stringify({ still, notMail, s, removed, listening: [updated.fns.size, gone.fns.size] }));
  renewed = false;
  const p2 = signIn();
  await tick();
  const again = signIn();
  await tick();
  for (const f of [...gone.fns]) f(7);
  const r3 = await Promise.all([p2, again].map(q => q.then(() => "ok", e => e.code)));
  ok(made.length === 2 && r3.join() === "closed,closed", "a second press waits for the same window, and closing it ends the sign-in: " + JSON.stringify({ windows: made.length, r3 }));
  link.waits = true;
}
console.log(fail ? `${fail} FAIL` : "PASS");
process.exit(fail ? 1 : 0);
