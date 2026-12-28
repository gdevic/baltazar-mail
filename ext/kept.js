// Keep in mailbox: what the user chooses follows the mailbox to their other computers. It is kept
// in one draft in the mailbox's Drafts, whose subject (KEPT_SUBJECT, adapter.js) tells a person
// who meets it in another mail program to leave it, and which no list the adapters answer shows, on
// any computer, whether it keeps anything or not. The draft holds one JSON file of sections. A
// section is something the app keeps on each computer (the rules), with a switch of its own on each
// computer, off at first, and what this module needs of it: how to read it here, when it last
// changed here by its own record (stamp), how to tell whether a copy is one (valid), how to tell two
// copies apart (print), and how to take another computer's copy in place of this one's (take).
// The principle: switched on, a computer takes the draft's copy in place of its own, or puts its
// own there when the draft has none; after that, each copy carries when it last changed, and the
// newer one wins: a computer takes the draft's copy when that is newer than its own, and writes the
// draft when its own is newer. A change here is as new as the section's own stamp says, which is
// when the user made it, so a change synced late is still as old as it is; a change the user did
// not make (a folder's new name in a rule) leaves the stamp as it was. Switched off, a computer no
// longer keeps or takes the section, and the draft stays for the other computers.
// One tab does the work, the one that runs the rules (hooks.ready). The mailbox comes in as
// hooks.box (keptbox.js) and the record this computer keeps as hooks.storage, so two computers can
// share one mailbox in a test (tools/kept-test.mjs).
import { mailsOut, MAX, VERSION as RULES_VERSION } from "./rules.js";

export const FORMAT = "baltazar-mail-kept";
export const VERSION = 1;
const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const TEXT_MAX = 8 * 1024 * 1024;   // a draft's file longer than this is not read
const AHEAD = 86400e3;              // a copy may say it changed up to a day ahead of this computer's clock, and counts as dated now past that

// A value's JSON with every object's keys in order, so that two copies of a thing compare equal
// whatever order their keys were written in.
export const stable = x => Array.isArray(x) ? `[${x.map(stable).join(",")}]`
  : x && typeof x === "object" ? `{${Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable(x[k])}`).join(",")}}`
  : JSON.stringify(x ?? null);
// A text's fingerprint, 53 bits as hex (cyrb53): what the record keeps of a copy, to tell a change.
export function hash(s) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

// The rules: the list as stored, in its order. Two copies are the same when they differ only in
// when each rule was made or changed, or in the switch of a rule that forwards or replies, which is
// each computer's own (rulerun.takeKept). run: rulerun.js.
export const rulesSection = run => ({
  name: "rules", v: RULES_VERSION, label: "rules",
  read: () => run.stored(),
  stamp: () => run.stamp(),
  valid: list => Array.isArray(list) && list.length <= MAX.rules && list.every(r => r && typeof r === "object" && !Array.isArray(r) && (r.then == null || Array.isArray(r.then))),
  // why a list here is not valid: the one way it can be (rulerun keeps any number of rules)
  why: list => list.length > MAX.rules ? `it keeps at most ${MAX.rules} rules, and there are ${list.length} here` : "",
  print: list => hash(stable(list.map(r => { const { made, changed, v, ...rest } = r; if (mailsOut(r)) delete rest.on; return rest; }))),
  take: (list, at) => run.takeKept(list, at),
  watch: fn => run.watch(fn),
});

// A draft's document: { version, sections: { name: { v, at, data } } }, or null for a file that is
// not one (replaced at the next write).
export function parse(text) {
  let d;
  if (typeof text !== "string" || text.length > TEXT_MAX) return null;
  try { d = JSON.parse(text); } catch { return null; }
  if (!d || typeof d !== "object" || d.format !== FORMAT || !Number.isInteger(d.version) || !d.sections || typeof d.sections !== "object" || Array.isArray(d.sections)) return null;
  const sections = {};
  for (const [name, s] of Object.entries(d.sections)) if (NAME.test(name) && s && typeof s === "object" && Number.isInteger(s.v) && Number.isSafeInteger(s.at) && s.at >= 0) sections[name] = { v: s.v, at: s.at, data: s.data };
  return { version: d.version, sections };
}
// The newest copy of each section among documents; of two of the same time, the one whose data
// reads first, so that every computer picks the same.
export function newest(docs) {
  const out = {};
  for (const d of docs) for (const [name, s] of Object.entries(d.sections)) {
    const o = out[name];
    if (!o || s.at > o.at || (s.at === o.at && stable(s.data) < stable(o.data))) out[name] = s;
  }
  return out;
}
const and = xs => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

// hooks: { storage: { get(), set(record), watch(fn(record)) }, box: { find() (the kept drafts,
//   newest first), read(row) (a draft's file as text, null when it has none), save(text, row, note)
//   ({ id, csid }; row: the draft saved again, or null for a new one), remove(rows) }, sections,
//   account(), ready() (this tab does the work: signed in, folders known, the tab that runs the
//   rules), now(), undoable(entry), said(text, { notice }) (what a step did: notice, a change made
//   here), failed(e), changed() (the record changed: the switch shown follows), who() (the
//   address of the mailbox the provider works in now; optional) }
// The record: { account (the one the switches are for), present (kept drafts last found, while
// something is kept here), sections: { name: { at, print, stamp } } (a section is kept here while
// it has an entry; at, print and stamp come with the first step: when its copy here last changed,
// that copy's print, and the section's own stamp as that step saw it), draft: { id, csid } (the
// draft this computer last wrote) }.
export function create(h) {
  const now = () => h.now ? h.now() : Date.now();
  const blank = () => ({ account: "", present: 0, sections: {} });
  const docs = new Map();     // draft id -> its document, as read or written here (null: not one)
  const seen = new Map();     // section name -> its print when this tab last looked
  const stuck = new Set();    // drafts that would not be deleted, which no longer make a step write
  const warned = new Set();   // what a notice has said once in this session
  let rec = blank(), chain = Promise.resolve(), timer = 0, started = false;
  let misses = 0;             // steps in a row that found no draft, though this computer wrote one
  const account = () => String(h.account() || "").toLowerCase();
  const keeping = r => Object.keys(r.sections).length > 0;
  const named = list => and(list.map(x => x.label));
  const once = (key, text) => { if (!warned.has(key)) { warned.add(key); h.said?.(text, { notice: true }); } };

  async function load() { const r = await h.storage.get(); rec = r && typeof r === "object" ? { ...blank(), ...r } : blank(); return rec; }
  async function store(next) { rec = next; await h.storage.set(next); h.changed?.(); }
  // One step or switch at a time in this tab. A step of its own that fails says so (failed) and is
  // tried again at the next change.
  const serial = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  const quietly = () => serial(step).catch(e => h.failed?.(e));
  function soon(ms = 2000) { clearTimeout(timer); timer = setTimeout(quietly, ms); }

  // A draft's document as this build can use it: a section it knows but whose copy is not one (not
  // valid, or one its print cannot read) is left out, and the draft is marked bad, to be replaced. A
  // copy dated more than a day ahead of this computer's clock (a clock set wrong, here or where it
  // was written) counts as dated now: it neither wins every comparison nor is replaced as a bad one
  // (which the computer that wrote it would write again). A newer version's section stays as it
  // is, to be carried on.
  function usable(d) {
    if (!d) return null;
    for (const s of h.sections) {
      const c = d.sections[s.name];
      if (!c || c.v > s.v) continue;
      if (c.at > now() + AHEAD) c.at = now();
      let ok;
      try { ok = s.valid(c.data) && typeof s.print(c.data) === "string"; } catch { ok = false; }
      if (!ok) { delete d.sections[s.name]; d.bad = true; }
    }
    return d;
  }

  // The record a step leaves, over whatever the switches became meanwhile (in another tab too).
  async function commit(r) {
    const cur = await load();
    if (cur.account !== r.account || !keeping(cur)) return;
    const sections = Object.fromEntries(Object.keys(cur.sections).map(n => [n, r.sections[n] || cur.sections[n]]));
    await store({ ...cur, present: r.present, sections, draft: r.draft ?? cur.draft });
  }

  async function step() {
    if (!h.ready()) return false;
    // a computer that keeps nothing asks the mailbox nothing
    const r0 = await load();
    if (!keeping(r0)) return true;
    if (r0.account !== account()) { await store(blank()); return false; }
    // the mailbox the provider works in now: a session it renewed by itself may be another account
    // the browser has signed in to since, whose drafts are not this record's
    const who = String((await h.who?.().catch(() => "")) || "").toLowerCase();
    if (who && who !== r0.account) return true;
    const rows = await h.box.find(), live = rows.filter(x => !stuck.has(x.id));
    // the draft this computer wrote is not found: it is written again once, in its place, and then
    // no more until a draft shows, so that a search that cannot see it never fills Drafts
    if (rows.length) misses = 0;
    else if (r0.draft && ++misses > 1) {
      if (misses === 2) h.said?.("Keep in mailbox cannot find its draft in Drafts, so it writes it no more until the draft shows there", { notice: true });
      return true;
    }
    const r = { ...r0, present: rows.length, sections: structuredClone(r0.sections) };
    for (const row of rows) if (!docs.has(row.id)) docs.set(row.id, usable(parse(await h.box.read(row))));
    const read = rows.map(row => docs.get(row.id)).filter(Boolean);
    if (read.some(d => d.version > VERSION)) { once("version", `A newer Baltazar Mail keeps ${named(h.sections.filter(s => r.sections[s.name]))} in the mailbox: update this one to keep them in step`); return true; }
    const theirs = newest(read), out = { ...theirs }, took = [], kept = [];
    // a draft to write: none yet, more than one (but those that would not be deleted), or one that
    // holds no document or a copy that is not one
    const first = live.length === 1 ? docs.get(live[0].id) : null;
    let write = !first || !!first.bad;
    for (const s of h.sections) {
      const mine = r.sections[s.name], t = theirs[s.name];
      if (!mine) continue;      // not kept here: the draft's copy stays as it is
      if (t && t.v > s.v) { once(`v:${s.name}`, `A newer Baltazar Mail keeps ${named([s])} in the mailbox: update this one to keep them in step`); continue; }
      const local = await s.read(), lp = s.print(local), first = mine.print === undefined, stamp = await s.stamp();
      // when the copy here changed: by its own stamp the first time; after that, a change the user
      // made since the last step (its stamp moved past the one that step saw) is newer than any copy
      // this computer has recorded, whatever its clock says, and a change not stamped (not the
      // user's) leaves the time as it was
      const edited = lp !== mine.print && stamp > (mine.stamp ?? mine.at);
      const at = first ? stamp : edited ? Math.max(stamp, mine.at + 1) : mine.at;
      seen.set(s.name, lp);
      if (t && s.print(t.data) === lp) r.sections[s.name] = { at: t.at, print: lp, stamp };
      // just switched on, the draft's copy is taken whatever its time
      else if (t && (first || t.at > at)) {
        const entry = await s.take(t.data, t.at);
        if (entry) h.undoable?.({ ...entry, auto: true });
        const p = s.print(await s.read());
        seen.set(s.name, p);
        r.sections[s.name] = { at: t.at, print: p, stamp: await s.stamp() };
        took.push(s);
      } else if (!t || at > t.at) {
        r.sections[s.name] = { at, print: lp, stamp };
        // a copy no computer could read (more rules than a copy holds) is not written: it would be
        // taken for a bad one, here and on the others, and written again at every step
        if (!s.valid(local)) { once(`invalid:${s.name}`, `Keep in mailbox does not keep the ${s.label} here: ${s.why?.(local) || `it cannot keep them as they are`}`); continue; }
        out[s.name] = { v: s.v, at, data: local };
        write = true; kept.push(s);
      } else r.sections[s.name] = { at, print: lp, stamp };    // as new as the draft's, not the same: left until one changes
    }
    const text = write ? JSON.stringify({ format: FORMAT, version: VERSION, saved: new Date(now()).toISOString(), sections: out }, null, 2) + "\n" : "";
    // a draft too long to be read back is not written, for the same reason
    if (text.length > TEXT_MAX) { once("long", `Keep in mailbox does not keep ${named(kept)} here: they are too long for its draft`); write = false; kept.length = 0; }
    // no draft and nothing to put in one: none is made
    if (!live.length && !Object.keys(out).length) write = false;
    if (write) {
      const labels = h.sections.filter(s => out[s.name]).map(s => s.label);
      const saved = await h.box.save(text, live[0] || r0.draft || null, `Baltazar Mail keeps ${and(labels) || "settings"} in this draft, so that Baltazar Mail on your other computers uses them too. Please do not send it or delete it. To stop keeping them, uncheck Keep in mailbox in Baltazar Mail on each computer, and then delete this draft.`);
      docs.set(saved.id, usable(parse(text)));
      // the others it was made from; one saved again in place (the same csid) is the new one
      const extra = live.filter(x => x.id !== saved.id && !(saved.csid && x.csid === saved.csid));
      let removed = 0;
      if (extra.length) { try { await h.box.remove(extra); removed = extra.length; } catch { for (const x of extra) stuck.add(x.id); } }
      const inPlace = rows.some(x => x.id === saved.id || (saved.csid && x.csid === saved.csid));
      r.present = rows.length - removed + (inPlace ? 0 : 1);
      r.draft = saved;
    }
    await commit(r);
    if (took.length) h.said?.(`${named(took)} taken from the mailbox, as another computer kept them (undo takes them back here and on the others)`, { notice: true });
    else if (kept.length) h.said?.(`${named(kept)} kept in the mailbox`);
    return took.length ? "took" : true;
  }

  // A section switched on or off here. On: the next step takes the draft's copy, or writes this
  // one's; for another account than the one the record is for, the record starts afresh. Off: it is
  // no longer kept or taken here, and the draft stays for the other computers. Answers whether this
  // tab did the work ("took" when it took the draft's copy, which a notice has said), false when
  // another tab that runs the rules does it.
  function setOn(name, on) {
    return serial(async () => {
      const r = await load(), base = r.account === account() ? r : blank(), sections = { ...base.sections };
      if (on) sections[name] = {}; else delete sections[name];
      misses = 0;
      await store(Object.keys(sections).length ? { ...base, account: account(), sections } : blank());
      return on ? step() : true;
    });
  }

  // From the start of the session: a step now, again when a section changes here, when the switches
  // change (in another tab too) and when the mailbox's Drafts change (mailboxChanged).
  function start() {
    if (started) return quietly();
    started = true;
    for (const s of h.sections) s.watch?.(async () => {
      if (!rec.sections[s.name] || !h.ready()) return;
      const p = s.print(await s.read());
      if (p !== seen.get(s.name)) { seen.set(s.name, p); soon(); }
    });
    h.storage.watch?.(next => { if (stable(next ?? blank()) !== stable(rec)) { rec = next ? { ...blank(), ...next } : blank(); h.changed?.(); soon(500); } });
    return load().then(quietly);
  }
  return {
    load, start, setOn,
    // a step now, as a change would bring one (tools/kept-test.mjs steps each computer by hand)
    sync: () => serial(step),
    mailboxChanged: () => { if (keeping(rec)) soon(3000); },
    isOn: name => !!rec.sections[name],
    isKeeping: () => keeping(rec),
    // the kept drafts last found in the mailbox, while something is kept here
    present: () => rec.present || 0,
    // signing out: the switches go, the draft stays for the other computers
    forget: () => serial(() => store(blank())),
  };
}
