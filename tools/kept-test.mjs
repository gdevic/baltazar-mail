// Golden values for Keep in mailbox (ext/kept.js): two computers, each with its own record and a
// clock of its own (one ten minutes slow), over one mailbox held in memory. The rules follow from
// the draft for a computer just switched on, and after that from the computer whose copy changed
// last, by when the change was made, not when it was synced; after they agree, more steps write and
// take nothing; a rule that
// forwards keeps each computer's switch; a draft deleted elsewhere is written again; several drafts
// become one; a draft that does not read, or holds a copy that is not one, is replaced and taken
// from nothing; a newer version's draft or section is left alone, said once; a section this build
// does not know is carried through; a draft its own search cannot find is written again in its
// place once, then no more; a step that fails midway leaves nothing behind that the next one does
// not mend; a duplicate that cannot be deleted makes no more saves; switching off leaves the draft;
// another account switches it off, and switching on for it starts afresh; an edit on a computer
// whose clock is behind is kept all the same, and a change not stamped is not; a draft dated far
// ahead counts as dated now, taken and not replaced; more rules than a copy holds are not written,
// said once; a session of another account than the record's is left alone.
// node tools/kept-test.mjs
import { create, rulesSection, parse, FORMAT } from "../ext/kept.js";
import { mailsOut, does } from "../ext/rules.js";

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};

const DAY = 86400e3, MIN = 60e3;
let T = 1_800_000_000_000;
const tick = (ms = MIN) => { T += ms; };

// The mailbox's drafts as the adapters' rows give them, newest first; saving a draft again with
// its csid replaces it under a new id, as both providers do.
function mailbox() {
  const drafts = [], calls = { find: 0, read: 0, save: 0, remove: 0 }, box = { blind: false, failSave: 0, failRead: 0, failRemove: false };
  let n = 0;
  const boxFor = clock => ({
    async find() { calls.find++; if (box.blind) return []; return drafts.slice().sort((a, b) => b.date - a.date).map(d => ({ id: d.id, csid: d.csid, headers: { date: String(Math.floor(d.date / 1000)) } })); },
    async read(row) { calls.read++; if (box.failRead && box.failRead--) throw new Error("offline"); return drafts.find(d => d.id === row.id).text; },
    async save(text, row) {
      calls.save++;
      if (box.failSave && box.failSave--) throw new Error("offline");
      const id = `m${++n}`, i = row?.csid ? drafts.findIndex(d => d.csid === row.csid) : -1, d = { id, csid: i >= 0 ? row.csid : `c${n}`, date: clock(), text };
      if (i >= 0) drafts[i] = d; else drafts.push(d);
      return { id, csid: d.csid };
    },
    async remove(rows) { calls.remove++; if (box.failRemove) throw new Error("refused"); for (const r of rows) { const i = drafts.findIndex(d => d.id === r.id); if (i >= 0) drafts.splice(i, 1); } },
  });
  return Object.assign(box, { drafts, calls, boxFor });
}

// A computer: its rules as rulerun keeps them (the list, and at: when the user last changed it,
// which an edit stamps unless it is a forward's switch; takeKept as it takes the mailbox's copy)
// and its record.
function computer(box, { skew = 0, account = "me@y.com" } = {}) {
  const pc = { list: [], at: 0, record: null, entries: [], said: [], account, ready: true };
  const clock = () => T + skew;
  const run = {
    stored: async () => structuredClone(pc.list),
    stamp: async () => pc.at || Math.max(0, ...pc.list.map(r => r.changed || 0)),
    takeKept: async (list, at) => {
      const before = JSON.stringify(pc.list);
      pc.list = list.map(r => mailsOut(r) ? { ...r, on: !!pc.list.find(x => x.id === r.id && x.on && does(x) === does(r)) } : r);
      pc.at = at;
      return JSON.stringify(pc.list) === before ? null : { label: "take" };
    },
    watch: () => {},
  };
  pc.hooks = {
    storage: { get: async () => structuredClone(pc.record), set: async v => { pc.record = structuredClone(v); } },
    box: box.boxFor(clock), sections: [rulesSection(run)], account: () => pc.account, ready: () => pc.ready, now: clock,
    undoable: e => pc.entries.push(e), said: text => pc.said.push(text), failed: e => { throw e; },
  };
  pc.k = create(pc.hooks);
  pc.edit = (fn, { stamp = true } = {}) => { pc.list = fn(structuredClone(pc.list)); if (stamp) pc.at = Math.max(clock(), pc.at + 1); };
  return pc;
}
const rule = (id, name, { on = true, changed = T, then = [{ do: "star", value: true }] } = {}) =>
  ({ v: 1, id, name, on, when: { arrive: [{ id: "1", path: "Inbox", type: "INBOX" }] }, if: { g: "all", kids: [{ f: "from", op: "is", v: "boss@y.com" }] }, unless: null, then, stop: false, made: changed, changed });
const FWD = [{ do: "forward", to: ["me@else.com"], files: true }];
const names = pc => pc.list.map(r => `${r.name}${r.on ? "" : " (off)"}`);
const doc = box => parse(box.drafts[0]?.text);
// steps on both until nothing changes, then three more: answers the saves and takes those three made
async function settle(...pcs) {
  for (let i = 0; i < 3; i++) for (const pc of pcs) { tick(); await pc.k.sync(); }
  const saves = box0.calls.save, takes = pcs.map(pc => pc.entries.length);
  for (let i = 0; i < 3; i++) for (const pc of pcs) { tick(); await pc.k.sync(); }
  return [box0.calls.save - saves, pcs.map((pc, i) => pc.entries.length - takes[i])];
}
let box0;

// ---------- the main computer first, then the laptop ----------
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box, { skew: -10 * MIN });
  main.list = [rule("r-aaaa", "Bills", { changed: T - DAY }), rule("r-bbbb", "Forward boss", { then: FWD, changed: T - DAY })];
  laptop.list = [rule("r-cccc", "Old laptop rule", { changed: T - 30 * DAY })];
  await main.k.setOn("rules", true);
  check("switched on with no draft, the computer writes one holding its rules", [box.drafts.length, doc(box).sections.rules.data.map(r => r.name)], [1, ["Bills", "Forward boss"]]);
  check("the draft is the kept format", JSON.parse(box.drafts[0].text).format, FORMAT);
  tick(); await laptop.k.setOn("rules", true);
  check("switched on later, a computer whose rules changed before takes the draft's, a forward coming in off", names(laptop), ["Bills", "Forward boss (off)"]);
  check("the take is the app's own undo entry", laptop.entries.map(e => [e.label, e.auto]), [["take", true]]);
  check("once they agree, more steps write and take nothing", await settle(main, laptop), [0, [0, 0]]);

  laptop.edit(l => l.map(r => r.id === "r-aaaa" ? { ...r, name: "Bills and receipts", changed: T - 10 * MIN } : r));
  tick(); await laptop.k.sync();
  tick(); await main.k.sync();
  check("an edit on the slow laptop is newer than what it took, and the main computer takes it", names(main), ["Bills and receipts", "Forward boss"]);
  check("and the forward stays on where it was on", main.list.find(r => r.id === "r-bbbb").on, true);
  check("then all is still", await settle(main, laptop), [0, [0, 0]]);

  // an edit on the main computer, then one on the laptop a minute later, by a clock ten minutes slow
  main.edit(l => l.map(r => r.id === "r-aaaa" ? { ...r, name: "Bills (main)", changed: T } : r));
  tick(); await main.k.sync(); tick(); await laptop.k.sync();
  laptop.edit(l => l.map(r => r.id === "r-aaaa" ? { ...r, name: "Bills (laptop)", changed: T - 10 * MIN } : r));
  tick(); await laptop.k.sync(); tick(); await main.k.sync();
  check("the later edit wins though its computer's clock is behind", [names(main)[0], names(laptop)[0]], ["Bills (laptop)", "Bills (laptop)"]);

  const saves = box.calls.save;
  laptop.edit(l => l.map(r => r.id === "r-bbbb" ? { ...r, on: true } : r), { stamp: false });
  tick(); await laptop.k.sync();
  check("a forward switched on is no change to keep", box.calls.save - saves, 0);

  main.edit(l => l.filter(r => r.id !== "r-aaaa"));
  tick(); await main.k.sync(); tick(); await laptop.k.sync();
  check("a rule deleted on one is deleted on the other", names(laptop), ["Forward boss"]);
  check("a forward switched on at both stays on at both", [main.list[0].on, laptop.list[0].on], [true, true]);
}

// ---------- the laptop switched on first, with old rules ----------
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box, { skew: -10 * MIN });
  laptop.list = [rule("r-cccc", "Old laptop rule", { changed: T - 30 * DAY })];
  main.list = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  await laptop.k.setOn("rules", true);
  tick(); await main.k.setOn("rules", true);
  check("switched on second, a computer takes the draft's rules, though its own changed later", [names(main), doc(box).sections.rules.data.map(r => r.name), main.entries.length], [["Old laptop rule"], ["Old laptop rule"], 1]);
  check("still after", await settle(main, laptop), [0, [0, 0]]);
}
{
  // the laptop keeps one rule; on the main computer Keep in mailbox is switched off, every rule
  // deleted, and switched on again
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box);
  laptop.list = [rule("r-aaaa", "Spam Andersen", { changed: T - DAY })];
  await laptop.k.setOn("rules", true);
  main.list = [rule("r-xxxx", "Old", { changed: T - 2 * DAY })];
  tick(); await main.k.setOn("rules", true); tick(); await main.k.setOn("rules", false);
  main.edit(() => []);
  tick(); await main.k.setOn("rules", true);
  check("switched on again after deleting every rule, a computer takes the draft's rules", [names(main), doc(box).sections.rules.data.map(r => r.name)], [["Spam Andersen"], ["Spam Andersen"]]);
  tick(); await laptop.k.sync();
  check("and the other computer keeps them", names(laptop), ["Spam Andersen"]);
}

// ---------- drafts as another program leaves them ----------
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box);
  main.list = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  await main.k.setOn("rules", true); tick(); await laptop.k.setOn("rules", true);
  box.drafts.length = 0;
  tick(); await laptop.k.sync();
  check("a draft deleted elsewhere is written again", [box.drafts.length, doc(box).sections.rules.data.map(r => r.name)], [1, ["Bills"]]);
  check("and nothing more follows", await settle(main, laptop), [0, [0, 0]]);

  // a second draft, made from a copy older than the kept one, and a section this build does not know
  const stale = JSON.parse(box.drafts[0].text);
  stale.sections.rules = { v: 1, at: T - 5 * DAY, data: [rule("r-zzzz", "Stale")] };
  stale.sections.later = { v: 1, at: T, data: { x: 1 } };
  box.drafts.push({ id: "x1", csid: "cx", date: T - 5 * DAY, text: JSON.stringify(stale) });
  tick(); await main.k.sync();
  check("two drafts become one, the newer rules in it and the unknown section carried through",
    [box.drafts.length, doc(box).sections.rules.data.map(r => r.name), doc(box).sections.later.data], [1, ["Bills"], { x: 1 }]);

  box.drafts.splice(0, box.drafts.length, { id: "j1", csid: "cj", date: T, text: "not a document" });
  tick(); await main.k.sync();
  check("a draft that does not read is replaced", [box.drafts.length, box.drafts[0].id !== "j1", doc(box)?.sections.rules.data.length], [1, true, 1]);

  const newer = { format: FORMAT, version: 99, sections: { rules: { v: 1, at: T, data: [] } } };
  box.drafts.splice(0, box.drafts.length, { id: "n1", csid: "cn", date: T, text: JSON.stringify(newer) });
  const saves = box.calls.save;
  tick(); await main.k.sync();
  check("a draft of a newer version is neither taken nor written", [box.calls.save - saves, main.list.length, main.said.at(-1).startsWith("A newer Baltazar Mail")], [0, 1, true]);
}

// ---------- a search that does not find the draft ----------
{
  const box = box0 = mailbox();
  const pc = computer(box);
  pc.list = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  await pc.k.setOn("rules", true);
  box.blind = true;
  for (let i = 0; i < 4; i++) { tick(); await pc.k.sync(); }
  check("a draft its own search cannot find is written again once in its place, then no more, saying so once",
    [box.drafts.length, box.calls.save, pc.said.filter(t => t.startsWith("Keep in mailbox cannot find")).length], [1, 2, 1]);
  box.blind = false;
  tick(); await pc.k.sync();
  check("once found, it is kept as before", [box.drafts.length, box.calls.save], [1, 2]);
}

// ---------- switching off, another account ----------
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box);
  main.list = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  await main.k.setOn("rules", true); tick(); await laptop.k.setOn("rules", true);
  const finds = box.calls.find;
  tick(); await laptop.k.setOn("rules", false);
  check("switched off, the draft stays for the other computer, and this one forgets what it kept", [box.drafts.length, laptop.k.isOn("rules"), laptop.record], [1, false, { account: "", present: 0, sections: {} }]);
  main.edit(l => [...l, rule("r-bbbb", "New on main")]);
  tick(); await main.k.sync(); tick(); await laptop.k.sync();
  check("the one switched off takes nothing and asks the mailbox nothing", [names(laptop), box.calls.find - finds], [["Bills"], 1]);
  main.account = "other@y.com";
  tick(); await main.k.sync();
  check("signed in to another account, the switch goes off", main.k.isOn("rules"), false);
  main.ready = false;
  await main.k.setOn("rules", true);
  check("switched on for that account, the record starts afresh", main.record, { account: "other@y.com", present: 0, sections: { rules: {} } });
}

// ---------- when the change was made, not when it was synced ----------
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box);
  main.list = [rule("r-aaaa", "A", { changed: T - DAY }), rule("r-bbbb", "B", { changed: T - DAY })];
  await main.k.setOn("rules", true); tick(); await laptop.k.setOn("rules", true);
  // the laptop's edit at this hour is not synced (offline); the main computer's an hour later is
  laptop.edit(l => l.map(r => r.id === "r-aaaa" ? { ...r, name: "A (laptop)" } : r));
  tick(60 * MIN);
  main.edit(l => l.map(r => r.id === "r-bbbb" ? { ...r, name: "B (main)" } : r));
  tick(); await main.k.sync();
  tick(60 * MIN); await laptop.k.sync();
  check("an edit synced late is as old as it is: the newer edit on the other computer stays", [names(main), names(laptop)], [["A", "B (main)"], ["A", "B (main)"]]);
}
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box);
  // both keep the rules; the laptop switches a forward on, the main computer deletes a rule: only the deletion is a change to keep
  main.list = [rule("r-aaaa", "A", { changed: T - DAY }), rule("r-bbbb", "B", { changed: T - DAY }), rule("r-ffff", "Fwd", { then: FWD, on: false, changed: T - DAY })];
  await main.k.setOn("rules", true); tick(); await laptop.k.setOn("rules", true);
  laptop.edit(l => l.map(r => r.id === "r-ffff" ? { ...r, on: true, changed: T } : r), { stamp: false });
  tick(); await laptop.k.sync();
  main.edit(l => l.filter(r => r.id !== "r-bbbb"));
  tick(); await main.k.sync(); tick(); await laptop.k.sync();
  check("a deletion is kept, a forward's switch is not, and each computer keeps its own switch", [names(main), names(laptop)], [["A", "Fwd (off)"], ["A", "Fwd"]]);
}

// ---------- drafts that are not to be trusted ----------
{
  const box = box0 = mailbox();
  const pc = computer(box);
  pc.list = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  let planted = 0;
  const plant = sections => box.drafts.splice(0, box.drafts.length, { id: `p${++planted}`, csid: `cp${planted}`, date: T, text: JSON.stringify({ format: FORMAT, version: 1, sections }) });
  for (const [what, sections] of [["rules that are not a list", { rules: { v: 1, at: T, data: { x: 1 } } }],
    ["a rule whose actions are not a list", { rules: { v: 1, at: T, data: [{ ...rule("r-zzzz", "Odd"), then: "spam" }] } }],
    ["a time past what a number holds exactly", { rules: { v: 1, at: 2 ** 60, data: [] } }]]) {
    plant(sections);
    pc.record = null; pc.entries.length = 0;
    await pc.k.setOn("rules", true);
    check(`a draft with ${what} is taken from nothing, and replaced`, [names(pc), pc.entries.length, box.drafts.length, doc(box)?.sections.rules.data.map(r => r.name)], [["Bills"], 0, 1, ["Bills"]]);
  }
  plant({ rules: { v: 9, at: T, data: [] } });
  pc.said.length = 0;
  const saves = box.calls.save;
  for (let i = 0; i < 3; i++) { tick(); await pc.k.sync(); }
  check("a newer version's rules are neither taken nor written, said once", [names(pc), box.calls.save - saves, pc.said.filter(t => t.startsWith("A newer Baltazar Mail")).length], [["Bills"], 0, 1]);
}

// ---------- clocks set wrong, more rules than a copy holds, another account's session ----------
{
  // the same rules at both before either keeps them, the laptop's clock half an hour slow: an edit
  // there after both switched on is newer than the copy they agreed on, and the main computer takes it
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box, { skew: -30 * MIN });
  const same = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  main.list = structuredClone(same); main.at = T - 5 * MIN;
  laptop.list = structuredClone(same); laptop.at = T - 2 * DAY;
  await main.k.setOn("rules", true); tick(); await laptop.k.setOn("rules", true);
  let saves = box.calls.save;
  tick(2 * MIN); laptop.edit(l => l.map(r => ({ ...r, name: "Bills paid" })));
  tick(); await laptop.k.sync(); tick(); await main.k.sync();
  check("an edit on a computer whose clock is behind is kept, and taken by the other", [box.calls.save - saves, names(main), names(laptop)], [1, ["Bills paid"], ["Bills paid"]]);
  check("and then all is still", await settle(main, laptop), [0, [0, 0]]);
  // a change not stamped there (a folder's path brought up to date) is not written, though that
  // computer's own stamp is newer than the copy they agreed on
  laptop.edit(l => l.map(r => ({ ...r, when: { arrive: [{ id: "1", path: "Inbox (renamed)", type: "INBOX" }] } })), { stamp: false });
  check("a change not stamped is not written", await settle(main, laptop), [0, [0, 0]]);
}
{
  // a draft dated a week ahead (written by a computer whose clock was wrong) counts as dated now: it
  // is taken, not replaced as a bad one, and nothing is written over and over
  const box = box0 = mailbox();
  const ahead = computer(box, { skew: 7 * DAY }), pc = computer(box);
  const aheadAt = T + 7 * DAY;
  ahead.list = [rule("r-aaaa", "Bills")]; ahead.at = aheadAt;
  await ahead.k.setOn("rules", true);
  pc.list = [rule("r-bbbb", "Old")]; pc.at = T - DAY;
  tick(); await pc.k.setOn("rules", true);
  check("a draft dated a week ahead is taken, and not replaced", [names(pc), box.drafts.length, doc(box)?.sections.rules.at], [["Bills"], 1, aheadAt]);
  check("then the two write nothing more", await settle(ahead, pc), [0, [0, 0]]);
  // its own copy, once its clock is set right, is not replaced either
  const fixed = computer(box);
  fixed.list = structuredClone(ahead.list); fixed.at = ahead.at; fixed.record = structuredClone(ahead.record);
  check("nor by the computer that wrote it, once its clock is right", await settle(fixed, pc), [0, [0, 0]]);
}
{
  // more rules than a copy holds: not written (no computer could take it), said once, and no
  // step writes it again
  const box = box0 = mailbox();
  const pc = computer(box);
  pc.list = Array.from({ length: 501 }, (_, i) => rule(`r-${String(i).padStart(4, "0")}`, `R${i}`));
  pc.at = T;
  await pc.k.setOn("rules", true);
  const said = pc.said.filter(t => /keeps at most 500 rules, and there are 501 here/.test(t)).length;
  check("more rules than a copy holds are not written, and that is said once", [box.calls.save, said, await settle(pc)], [0, 1, [0, [0]]]);
}
{
  // the provider's session is another account's than the record's (it signed in again by itself):
  // a step neither reads nor writes that mailbox's drafts
  const box = box0 = mailbox();
  const pc = computer(box);
  pc.list = [rule("r-aaaa", "Bills")]; pc.at = T;
  let who = "me@y.com";
  pc.k = create({ ...pc.hooks, who: async () => who });
  await pc.k.setOn("rules", true);
  const saves = box.calls.save, finds = box.calls.find;
  who = "other@y.com"; pc.edit(l => l.map(r => ({ ...r, name: "Bills paid" })));
  for (let i = 0; i < 3; i++) { tick(); await pc.k.sync(); }
  check("another account's session is left alone", [box.calls.save - saves, box.calls.find - finds], [0, 0]);
  who = "me@y.com"; tick(); await pc.k.sync();
  check("and its own again carries on", [box.calls.save - saves, doc(box)?.sections.rules.data.map(r => r.name)], [1, ["Bills paid"]]);
}

// ---------- a step that fails midway, a duplicate that cannot be deleted ----------
{
  const box = box0 = mailbox();
  const main = computer(box), laptop = computer(box);
  main.list = [rule("r-aaaa", "Bills", { changed: T - DAY })];
  box.failSave = 1;
  const failed = await main.k.setOn("rules", true).then(() => "", e => e.message);
  tick(); await main.k.sync();
  check("a save that fails is made again at the next step, as one draft", [failed, box.drafts.length], ["offline", 1]);
  box.failRead = 1;
  const before = box.calls.save, unread = await laptop.k.setOn("rules", true).then(() => "", e => e.message);
  check("a draft that could not be read is not written over", [unread, box.drafts.length, box.calls.save - before], ["offline", 1, 0]);
  tick(); await laptop.k.sync();
  check("and is taken at the next step", names(laptop), ["Bills"]);

  box.drafts.push({ id: "d2", csid: "cd2", date: T - DAY, text: box.drafts[0].text });
  box.failRemove = true;
  const saves = box.calls.save;
  for (let i = 0; i < 4; i++) { tick(); await main.k.sync(); }
  check("a duplicate that cannot be deleted makes one save, not one at each step", box.calls.save - saves, 1);
}

console.log(fail ? `${fail} FAIL` : "PASS");
process.exit(fail ? 1 : 0);
