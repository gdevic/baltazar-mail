// Golden values for the rules runner (ext/rulerun.js) over a mailbox held in memory: new mail
// found once and only once (the first bookmark of a folder, mail a run could not check, mail
// filed by hand or by a rule), sender: conditions before Contacts is built, the folders after
// one that failed, rules that cannot run kept off (a folder gone switching them off), rules from
// a file or another account that forward or reply coming in off, a cancelled rule send giving
// its place back, the limits on rule sends (an hour's, a day's, a message answered once) and a
// failed send giving its place back unless it may have gone, Run now and Test on a rule with no
// folder, a rule run only when asked left out of new mail and run on its folders, and who owns a
// run's undo entry (the user or the app). The adapter, Contacts and the composer are stand-ins
// (tools/fixtures/rulerun-stubs.mjs), put in place of the modules rulerun.js imports.
// node tools/rulerun-test.mjs
import * as mod from "node:module";

const STUBS = new URL("./fixtures/rulerun-stubs.mjs", import.meta.url).href;
const stubbed = (spec, parent) => !!parent?.includes("/ext/rulerun.js") && /^\.\/(api|contacts|compose)\.js$/.test(spec);
if (mod.registerHooks) mod.registerHooks({ resolve: (spec, ctx, next) => stubbed(spec, ctx.parentURL) ? { url: STUBS, shortCircuit: true } : next(spec, ctx) });
else mod.register("data:text/javascript," + encodeURIComponent(`const stubbed = ${stubbed};
export async function resolve(spec, ctx, next) { return stubbed(spec, ctx.parentURL) ? { url: ${JSON.stringify(STUBS)}, shortCircuit: true } : next(spec, ctx); }`));
const S = await import(STUBS), box = S.box;

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

// chrome.storage.local, Web Locks and the page, as rulerun.js uses them
let data = {};
const listeners = [];
globalThis.chrome = { storage: { local: {
  async get(k) { return Object.fromEntries([k].flat().filter(x => x in data).map(x => [x, structuredClone(data[x])])); },
  async set(o) { const changes = {}; for (const [k, v] of Object.entries(o)) { changes[k] = { oldValue: data[k], newValue: structuredClone(v) }; data[k] = structuredClone(v); } for (const l of [...listeners]) l(changes, "local"); },
  async remove(ks) { for (const k of [ks].flat()) delete data[k]; },
}, onChanged: { addListener: fn => listeners.push(fn) } } };
const queues = new Map();
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: { request(name, fn) {
  const p = (queues.get(name) || Promise.resolve()).then(() => fn());
  queues.set(name, p.catch(() => {}));
  return p;
} } } });
globalThis.document = { hidden: false };

const now = Date.now(), MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
const msg = (id, ago, from = "x@y.com") => ({ id, headers: { date: String(Math.floor((now - ago) / 1000)), from: [{ email: from }], subject: id }, flags: { read: false } });
const FOLDERS = [{ id: "1", name: "Inbox", types: ["INBOX"] }, { id: "2", name: "Boss", types: [] }, { id: "3", name: "Lists", types: [] }];
const INBOX = { id: "1", path: "Inbox", type: "INBOX" }, BOSS = { id: "2", path: "Boss", type: null };
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 3)); };
const ids = rows => rows.map(m => m.id).sort();

// A runner of its own for each case, over an empty mailbox, holding the rules' lock.
let n = 0;
async function fresh({ account = "me@y.com" } = {}) {
  data = {}; listeners.length = 0; queues.clear(); S.reset();
  const run = await import(`../ext/rulerun.js?case=${++n}`);
  const did = { star: [], moves: [], labels: [], entries: [], sends: [], failed: [], notes: [] };
  const done = (rows, touches = []) => ({ ok: rows.map(m => m.id), failed: [], touches, undo: async () => [], redo: async () => [] });
  const hooks = {
    account: () => account, signedIn: () => true, folders: () => FOLDERS, me: () => new Set(["me@y.com"]),
    setFlagRows: async (rows, flag, value) => { if (flag === "flagged" && value) did.star.push(...rows.map(m => m.id)); return done(rows); },
    moveRows: async (rows, dest) => { did.moves.push(...rows.map(m => [m.id, dest.id])); return done(rows, rows.map(m => `m:${m.id}:folder`)); },
    labelRows: async (rows, label) => { did.labels.push(...rows.map(m => [m.id, label])); return done(rows, rows.map(m => `m:${m.id}:folder`)); },
    inTurn: fn => fn(), undoable: e => did.entries.push(e), status: () => {}, statusQuietly: () => {}, notify: text => did.notes.push(text),
    about: () => "", touchedSince: () => new Set(), quotable: async () => "", images: () => true, scheduleSend: job => did.sends.push(job), failed: e => did.failed.push(e.message),
  };
  run.init(hooks);
  return { run, did, hooks, use: a => { account = a; } };
}
const STAR = { name: "Boss", when: { arrive: [INBOX] }, if: "from:boss@y.com", then: [{ do: "star", value: true }] };
// a condition every message here meets, for a rule meant for all of them
const EVERY = "-from:nobody@none.invalid";

// ---------- new mail ----------
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old1", HOUR), msg("old2", 2 * HOUR)];
  await run.start(); await settle();
  await run.save(STAR); await settle();
  box.folders["1"].push(msg("boss1", MIN, "boss@y.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("the first new mail after a folder's first rule is acted on", did.star, ["boss1"]);
  run.changed("1"); await run.arrived(); await settle();
  check("and only once", did.star, ["boss1"]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = Array.from({ length: 120 }, (_, i) => msg(`m${i}`, MIN * (i + 1), "boss@y.com"));
  await run.save(STAR);
  await run.start(); await settle();
  run.changed("1"); await run.arrived(); await settle();
  check("a folder's first bookmark takes in the whole last day, not only its first page", did.star, []);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old1", HOUR)];
  await run.save({ ...STAR, if: "list:*" });
  await run.start(); await settle();
  box.folders["1"].push(msg("news1", MIN, "news@y.com"));
  box.hdrs.news1 = { "list-id": ["<l.y.com>"] };
  box.lost.add("news1");
  run.changed("1"); await run.arrived(); await settle();
  check("mail whose headers a lost connection kept is not acted on", did.star, []);
  box.lost.clear();
  await run.arrived(); await settle();
  check("and is checked at the next poll, the folder marked again by itself", did.star, ["news1"]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", 3 * HOUR)];
  await run.save({ ...STAR, if: "text:invoice" });
  await run.start(); await settle();
  for (let i = 0; i < 130; i++) box.folders["1"].push(msg(`n${i}`, MIN + i * 1000));
  run.changed("1"); await run.arrived(); await settle();
  const first = box.calls.filter(c => c[0] === "body").length;
  await run.arrived(); await settle();
  const all = new Set(box.calls.filter(c => c[0] === "body").map(c => c[1]));
  check("a run reads at most 100 messages whole, and the next run reads the rest", [first, all.size], [100, 130]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  box.built = false;
  await run.save({ ...STAR, if: "-sender:people", then: [{ do: "move", to: BOSS }] });
  await run.start(); await settle();
  box.folders["1"].push(msg("friend", MIN, "friend@y.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("sender: waits while Contacts is being built", did.moves, []);
  box.built = true; box.people["friend@y.com"] = { pile: "people" };
  run.changed("1"); await run.arrived(); await settle();
  check("and then knows a correspondent", did.moves, []);
  box.folders["1"].push(msg("stranger", MIN / 2, "who@z.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("and a stranger", did.moves, [["stranger", "2"]]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  box.folders["2"] = [msg("oldb", HOUR)];
  await run.save({ ...STAR, if: "from:boss@y.com", then: [{ do: "move", to: BOSS }] });
  await run.save({ name: "Boss mail", when: { arrive: [BOSS] }, if: EVERY, then: [{ do: "star", value: true }] });
  await run.start(); await settle();
  box.folders["1"].push(msg("b1", MIN, "boss@y.com"));
  run.changed("1"); await run.arrived(); await settle();
  box.folders["2"].push({ ...msg("b1", MIN, "boss@y.com") });
  box.folders["2"].push(msg("byhand", MIN / 2));
  await run.noteFiled(["byhand"]);
  run.changed("2"); await run.arrived(); await settle();
  check("mail a rule or the user filed is no new mail where it lands", [did.moves, did.star], [[["b1", "2"]], []]);
  check("a run on new mail is the app's own in the undo history", did.entries.map(e => e.auto), [true]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  box.folders["2"] = [msg("oldb", HOUR)];
  await run.save({ ...STAR, if: "list:*" });
  await run.save({ name: "Boss", when: { arrive: [BOSS] }, if: EVERY, then: [{ do: "star", value: true }] });
  await run.start(); await settle();
  box.folders["1"].push(msg("bad", MIN));
  box.hdrs = new Proxy({}, { get: (t, id) => { if (id === "bad") throw new Error("the service refused it"); return undefined; } });
  box.folders["2"].push(msg("good", MIN));
  run.changed("1"); run.changed("2"); await run.arrived(); await settle();
  check("a folder whose check fails leaves the folders after it checked", did.star, ["good"]);
}

// ---------- what keeps a rule off ----------
{
  const { run, did, hooks } = await fresh();
  const { rule } = await run.save({ ...STAR, on: true, then: [{ do: "move", to: BOSS }] });
  const { rule: bad } = await run.save({ name: "Unfinished", on: true, when: { arrive: [INBOX] }, if: "list:*", then: [{ do: "move", to: null }] });
  check("a rule that cannot run is kept off", [rule.on, bad.on], [true, false]);
  check("and is not switched on", [await run.switchOn([bad.id], true), (await run.list()).map(x => x.rule.on)], [null, [true, false]]);
  hooks.folders = () => FOLDERS.filter(f => f.id !== "2");
  await run.foldersChanged();
  check("a folder gone switches off the rules that name it, and says so", [(await run.list()).map(x => x.rule.on), did.notes],
    [[false, false], ['Rule "Boss" was switched off: the folder "Boss" is gone. Fix it in Rules and switch it on.']]);
}

// ---------- rules that send ----------
{
  const { run } = await fresh();
  const fwd = { id: "r-fwd00001", name: "Forward", on: true, when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "forward", to: ["x@outside.com"], files: true }] };
  const file = JSON.stringify({ format: "baltazar-mail-rules", version: 1, account: "me@y.com", rules: [fwd, { ...fwd, id: "r-fwd00002", name: "Again" }] });
  const r = await run.importText(file);
  check("a rule from a file that forwards comes in off", [r.waits, (await run.list()).map(x => x.rule.on)], [2, [false, false]]);
  await run.switchOn(["r-fwd00001"], true);
  const again = await run.importText(file);
  check("unless the same rule is on here already", [again.waits, (await run.list()).map(x => x.rule.on)], [1, [true, false]]);
}
{
  const { run } = await fresh();
  const file = more => JSON.stringify({ format: "baltazar-mail-rules", version: 1, account: "me@y.com", rules: [{ ...STAR, id: "r-star0001", on: true, ...more }] });
  const state = async r => [r.waits, (await run.list()).map(x => [x.rule.name, x.rule.on])];
  check("a rule from a file that only marks mail comes in off too", await state(await run.importText(file())), [1, [["Boss", false]]]);
  await run.switchOn(["r-star0001"], true);
  check("one on here stays on under a new name", await state(await run.importText(file({ name: "The boss" }))), [0, [["The boss", true]]]);
  check("and is off once the file has it do something else", await state(await run.importText(file({ then: [{ do: "delete" }] }))), [1, [["Boss", false]]]);
}
{
  const { run } = await fresh();
  const file = JSON.stringify({ format: "baltazar-mail-rules", version: 1, account: "other@y.com", rules: [{ id: "r-move0001", name: "To Receipts", when: { arrive: [INBOX] }, if: "from:shop", then: [{ do: "move", to: { id: "2", path: "Receipts" } }] }] });
  await run.importText(file);
  const [x] = await run.list();
  check("a folder id from another account is not kept", [x.rule.then[0].to.id, x.rule.on, x.problems.map(p => p.text)], [null, false, ['The folder "Receipts" is gone: choose another']]);
}
{
  const { run, did, use } = await fresh();
  await run.start(); await settle();
  await run.save({ name: "Forward", when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "forward", to: ["x@outside.com"], files: true }] });
  await run.switchOn([(await run.list())[0].rule.id], true);
  use("other@y.com");
  await run.useAccount("other@y.com");
  check("another account signing in finds the rules that forward switched off", [(await run.list())[0].rule.on, did.notes.length], [false, 1]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  await run.save({ name: "Away", when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "reply", text: "Away.", once: 4 }] });
  await run.switchOn([(await run.list())[0].rule.id], true);
  await run.start(); await settle();
  box.folders["1"].push(msg("q1", MIN, "ana@z.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("a reply is queued to the sender", did.sends.length, 1);
  await did.sends[0].cancel();
  const st = data.ruleState;
  check("a cancelled reply gives its place back", [Object.keys(st.sent), st.sends, st.replied[(await run.list())[0].rule.id]], [[], [], {}]);
  box.folders["1"].push(msg("q2", MIN / 2, "ana@z.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("so the sender's next message is answered", did.sends.length, 2);
  await did.sends[1].run();
  check("to the From address", box.sent.map(d => d.to.map(a => a.email)), [["ana@z.com"]]);
}
// the limits on what rules send: 10 an hour, 50 a day, and a message answered only once
const LIMIT = "not sent: rules send at most 10 messages an hour and 50 a day";
const refusals = () => (data.ruleActivity || []).filter(r => r.why).map(r => r.why);
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  await run.save({ name: "Away", when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "reply", text: "Away.", once: 4 }] });
  await run.switchOn([(await run.list())[0].rule.id], true);
  await run.start(); await settle();
  for (let i = 0; i < 11; i++) box.folders["1"].push(msg(`p${i}`, MIN + i * 1000, `p${i}@z.com`));
  run.changed("1"); await run.arrived(); await settle();
  check("rules send at most 10 messages an hour", [did.sends.length, refusals()], [10, [LIMIT]]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  await run.save({ name: "Forward", when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "forward", to: ["x@outside.com"], files: true }] });
  await run.switchOn([(await run.list())[0].rule.id], true);
  await run.start(); await settle();
  data.ruleState = { v: 1, account: "", watch: {}, rules: {}, sent: {}, replied: {}, ...data.ruleState, sends: Array(50).fill(Date.now() - 2 * HOUR) };
  box.folders["1"].push(msg("d1", MIN, "ana@z.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("and at most 50 a day", [did.sends.length, refusals()], [0, [LIMIT]]);
}
{
  // a forward, since a reply to the same sender is refused first by its once a few days
  const { run, did } = await fresh();
  box.folders["1"] = [msg("f1", HOUR, "ana@z.com")];
  const { rule } = await run.save({ name: "Forward", when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "forward", to: ["x@outside.com"], files: true }] });
  await run.switchOn([rule.id], true);
  await run.runNow({ ids: [rule.id] });
  await run.runNow({ ids: [rule.id] });
  check("a message a rule forwarded is not forwarded again", [did.sends.length, refusals()], [1, ["not sent: it was answered already"]]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old", HOUR)];
  await run.save({ name: "Forward", when: { arrive: [INBOX] }, if: EVERY, then: [{ do: "forward", to: ["x@outside.com"], files: true }] });
  await run.switchOn([(await run.list())[0].rule.id], true);
  await run.start(); await settle();
  box.folders["1"].push(msg("s1", MIN, "ana@z.com"), msg("s2", MIN / 2, "bo@z.com"));
  run.changed("1"); await run.arrived(); await settle();
  box.sendFails = { savedId: "S1" };
  await did.sends[0].run().catch(() => {});
  box.sendFails = { mayHaveSent: true };
  await did.sends[1].run().catch(() => {});
  const st = data.ruleState;
  check("a send that failed gives its place back and its draft goes; one that may have gone keeps both",
    [did.sends.length, st.sends.length, Object.keys(st.sent).length, box.calls.filter(c => c[0] === "deleteForever")], [2, 1, 1, [["deleteForever", "S1"]]]);
}

// ---------- run when asked ----------
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("a", MIN, "boss@y.com"), msg("b", 2 * MIN)];
  const { rule } = await run.save({ name: "By hand", when: { arrive: [] }, if: "from:boss@y.com", then: [{ do: "star", value: true }] });
  check("Run now on a rule that has no folder asks for one", (await run.runNow({ ids: [rule.id] })).problem, `Rule "By hand" has no folder: run it on a folder or on messages.`);
  const t = await run.test(rule);
  check("Test of it looks in Inbox", [t.checked, ids(t.matched)], [2, ["a"]]);
  const r = await run.runNow({ ids: [rule.id], refs: [INBOX], trigger: "assistant", sending: false });
  check("an assistant's run is not the app's own in the undo history", [did.star, r.entry.auto, r.result], [["a"], false, "star"]);
}
{
  const { run, did } = await fresh();
  box.folders["1"] = [msg("old1", HOUR)];
  const { rule } = await run.save({ ...STAR, when: { arrive: [INBOX], manual: true } });
  await run.start(); await settle();
  box.folders["1"].push(msg("boss1", MIN, "boss@y.com"));
  run.changed("1"); await run.arrived(); await settle();
  check("a rule run only when asked leaves the new mail of its folders alone", did.star, []);
  const r = await run.runNow({ ids: [rule.id] });
  check("and Run now runs it on its folders, asking for none", [r.problem, did.star], [undefined, ["boss1"]]);
}

// ---------- the rules another computer kept in the mailbox ----------
{
  const { run } = await fresh();
  const FWD = { name: "Forward the boss", when: { arrive: [INBOX] }, if: "from:boss@y.com", then: [{ do: "forward", to: ["me@else.com"] }] };
  const { rule: fwd } = await run.save(FWD), { rule: star } = await run.save(STAR);
  await run.switchOn([fwd.id, star.id], true);
  check("the stored list is the rules as kept, in their order", (await run.stored()).map(r => [r.name, r.on]), [["Forward the boss", true], ["Boss", true]]);
  // the other computer renamed the forward (its switch there off), switched the star off and made a reply rule that is on there
  const there = (await run.stored()).map(r => r.id === fwd.id ? { ...r, name: "Boss to else", on: false } : { ...r, on: false });
  there.push({ id: "r-reply1", name: "Away", on: true, when: { arrive: [INBOX] }, if: "from:boss@y.com", then: [{ do: "reply", text: "Away", once: 4 }] });
  const entry = await run.takeKept(there);
  check("taken in, a forward keeps its switch here, others take theirs, and a new rule that sends comes in off",
    (await run.stored()).map(r => [r.name, r.on]), [["Boss to else", true], ["Boss", false], ["Away", false]]);
  // what the forward does changed there: off here, until the user reads it and switches it on
  const changed = (await run.stored()).map(r => r.id === fwd.id ? { ...r, then: [{ do: "forward", to: ["other@else.com"] }] } : r);
  await run.takeKept(changed);
  check("a forward that forwards elsewhere comes in off", (await run.stored()).find(r => r.id === fwd.id).on, false);
  check("the same list again changes nothing", await run.takeKept(await run.stored()), null);
  check("the take is one undo entry that touches the rules and their order", [entry.label, entry.touches.includes("r:order")], ["replace rules with the rules kept in the mailbox", true]);
  await entry.undo();
  check("its undo puts the list back as it was", (await run.stored()).map(r => [r.name, r.on]), [["Forward the boss", true], ["Boss", true]]);
}
{
  // when the user last changed the list: an edit stamps it, after any time it holds; a forward's
  // switch, a folder's new name and a take from the mailbox leave it or take the copy's
  const { run } = await fresh();
  const FWD = { name: "Fwd", when: { arrive: [INBOX] }, if: "from:boss@y.com", then: [{ do: "forward", to: ["me@else.com"] }] };
  const { rule: fwd } = await run.save(FWD), { rule: star } = await run.save(STAR);
  const t0 = await run.stamp();
  await run.switchOn([fwd.id], false);
  check("switching a forward off changes no stamp", await run.stamp(), t0);
  await run.switchOn([star.id], false);
  const t1 = await run.stamp();
  check("switching another rule off stamps the list", t1 > t0, true);
  await run.foldersChanged();
  check("a folder list taken up changes no stamp", await run.stamp(), t1);
  const future = t1 + 3600e3;
  await run.takeKept((await run.stored()).map(r => ({ ...r, name: r.name + "!" })), future);
  check("a take gives the list the copy's time", await run.stamp(), future);
  await run.save({ ...(await run.get1(star.id)).rule, name: "Later" });
  check("and an edit after it is later still, whatever the clock", (await run.stamp()) > future, true);
  // a forward with a problem here (its folder gone) comes in off though it is on here
  const gone = (await run.stored()).map(r => r.id === fwd.id ? { ...r, when: { arrive: [{ id: "99", path: "Gone", type: null }] } } : r);
  await run.takeKept(gone, future + 10);
  check("a forward that cannot run here comes in off", (await run.stored()).find(r => r.id === fwd.id).on, false);
  const many = Array.from({ length: 520 }, (_, i) => ({ ...STAR, id: `r-m${String(i).padStart(4, "0")}`, name: `M${i}` }));
  await run.takeKept(many, future + 20);
  check("at most 500 rules are taken from the mailbox, as from a file", (await run.stored()).length, 500);
}
{
  // the engine (kept.js) with the real runner: a computer switched on takes the mailbox's newer
  // rules, an edit here writes them back, and a draft whose rules are not a list wipes nothing
  const { run, did } = await fresh();
  const kept = await import("../ext/kept.js");
  const { rule: mine } = await run.save(STAR);
  const draft = { id: "k1", csid: "c1", text: "" }, saves = [];
  const put = sections => { draft.text = JSON.stringify({ format: kept.FORMAT, version: 1, sections }); draft.id = `k${saves.length + 2}-${Math.random()}`; };
  const fwd = { v: 1, id: "r-fwd1", name: "Fwd there", on: true, when: { arrive: [INBOX] }, if: { g: "all", kids: [{ f: "from", op: "has", v: "x" }] }, unless: null, then: [{ do: "forward", to: ["a@b.com"], files: true }], stop: false, made: 1, changed: 1 };
  put({ rules: { v: 1, at: Date.now() + 1000, data: [{ ...mine, name: "Boss there" }, fwd] } });
  let record = null;
  const k = kept.create({
    storage: { get: async () => structuredClone(record), set: async v => { record = structuredClone(v); } },
    box: { find: async () => draft.text ? [{ id: draft.id, csid: draft.csid, headers: { date: "1" } }] : [], read: async () => draft.text,
      save: async text => { saves.push(text); draft.text = text; draft.id = `s${saves.length}`; return { id: draft.id, csid: draft.csid }; }, remove: async () => {} },
    sections: [kept.rulesSection(run)], account: () => "me@y.com", ready: () => true, undoable: e => did.entries.push(e), said: () => {}, failed: e => { throw e; },
  });
  await k.setOn("rules", true);
  check("switched on, the mailbox's newer rules are taken, a forward new here coming in off", (await run.stored()).map(r => [r.name, r.on]), [["Boss there", true], ["Fwd there", false]]);
  check("as the app's own undo entry", did.entries.map(e => [e.label, e.auto]), [["replace rules with the rules kept in the mailbox", true]]);
  await new Promise(r => setTimeout(r, 5));
  await run.save({ ...(await run.get1(mine.id)).rule, name: "Boss here" });
  await k.sync();
  check("an edit here is written to the draft", saves.length && kept.parse(saves.at(-1)).sections.rules.data.map(r => r.name), ["Boss here", "Fwd there"]);
  put({ rules: { v: 1, at: Date.now() + 5000, data: { not: "a list" } } });
  await k.sync();
  check("a draft whose rules are not a list wipes nothing, and is written over", [(await run.stored()).length, kept.parse(saves.at(-1)).sections.rules.data.length], [2, 2]);
}

console.log(fail ? `${fail} FAIL` : "PASS");
process.exit(fail ? 1 : 0);
