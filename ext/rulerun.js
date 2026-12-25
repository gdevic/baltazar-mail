// Mail rules at work. The rules are kept in chrome.storage.local ("rules"), what they did in
// "ruleActivity" (the Activity tab, the newest ACTIVITY_MAX) and what the runner needs between
// sessions in "ruleState" (a bookmark per watched folder, when each rule last ran, what was sent)
// and "ruleFiled" (the messages filed lately, by hand or by a rule, which are no new mail where
// they land); the messages Notify me caught, until the user closes the bar that lists them, in
// "ruleNotes".
// Here are the edits made to rules, each with what an undo entry needs; the rules file and the
// copy another computer kept in the mailbox (kept.js); and the
// runs: on new mail in the folders of a rule that watches them, and when asked for (Run now, Run
// rules on a folder or on messages, Test). What a rule is and what a run would do with each
// message are rules.js's; this module fetches what a match needs, makes a run's changes through
// the app's own actions (hooks), as one undo entry, and records them.
// Only one tab runs rules by themselves, the one holding the Web Lock "baltazar-mail-rules": the
// others show the rules, follow their changes (chrome.storage.onChanged) and can run them by hand.
// Rules run while a mail tab is open; one that opens later checks the mail that came meanwhile
// (see arrivals).
// The functions that change something answer the undo entry ({ label, count, touches, auto,
// undo(), redo() }) instead of pushing it, so the caller pushes it as its own; the runs a rule
// makes by itself are pushed here, as the app's own (auto).
import * as api from "./api.js";
import * as R from "./rules.js";
import { nativeQuery } from "./query.js";
import * as contacts from "./contacts.js";
import * as compose from "./compose.js";
import { inertHtml, noBidi, plural } from "./text.js";

// What a run may read: the newest messages it looks at (scan), and beyond their rows the messages
// whose headers and whose text it reads; a provider whose requests cost quota names less
// (api.LIMITS.rules). What is left unchecked of new mail is checked at the next poll.
const LIM = { scan: 500, headers: 300, bodies: 100, ...api.LIMITS?.rules };
const PAGE = 100, ARRIVE_PAGE = 50;
const CATCH_UP = 14 * 86400e3;   // how far back new mail is looked for after the tab was closed
const SLACK = 86400e3;           // mail dated up to a day before the newest seen is still new to a rule
const SEEN_MAX = 1000;           // ids a folder's bookmark keeps
const BODY_MAX = 200 * 1024;     // the text of a message a condition reads
const ACTIVITY_MAX = 1000, CHUNK = 100;
const FILED_FOR = 2 * 86400e3;   // a message filed is no new mail where it lands, for so long
const SENT_FOR = 90 * 86400e3, SENT_MAX = 5000, PER_HOUR = 10, PER_DAY = 50, HOLD_SEC = 10;
const REPLIED_FOR = 365 * 86400e3;
const KEY = { rules: "rules", state: "ruleState", activity: "ruleActivity", notes: "ruleNotes", filed: "ruleFiled" };
const NOTES_MAX = 100;           // messages Notify me lists at most, the newest

// hooks: { account(), signedIn(), folders() (the primary account's; linked: the ids of the linked
//   accounts' folders), linked(row) (whether a message is in one of those), me() (the user's
//   addresses, lowercased, a Set),
//   setFlagRows, moveRows, labelRows (actions.js's changes to rows), inTurn(fn, { arrival }) (a
//   change in its turn among the user's; arrival: a run's filing of new mail), undoable(entry),
//   status(msg), statusQuietly(msg), notify(text, opts), about(row) (the history's words for one
//   message), touchedSince(ids, t) (the ids an action of the user's has changed since t, or is
//   changing), quotable(body) (the HTML a forward quotes), images(row, body) (whether the reader
//   would load its remote pictures), scheduleSend(job), failed(e, what) }
let hooks = null;
const watchers = new Set(), noteWatchers = new Set();
let store = { v: 1, account: "", list: [] }, loading = null;

export function init(h) {
  hooks = h;
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes[KEY.notes]) for (const fn of [...noteWatchers]) { try { fn(changes[KEY.notes].newValue || []); } catch { /* a watcher's own trouble */ } }
    if (area !== "local" || !(changes[KEY.rules] || changes[KEY.state] || changes[KEY.activity])) return;
    if (changes[KEY.rules]) { store = changes[KEY.rules].newValue || { v: 1, account: "", list: [] }; if (holder) watchNew().catch(() => {}); }
    for (const fn of [...watchers]) { try { fn(); } catch { /* a watcher's own trouble */ } }
  });
}
// fn() whenever the rules, their state or their activity change, in this tab or another.
export function watch(fn) { watchers.add(fn); return () => watchers.delete(fn); }
// Notify me's messages, newest first ({ at, id, folder, date, email, from, subject, rule, ruleId,
// seen }), as they are now and, through watchNotes(fn(notes)), whenever they change, in this tab
// or another.
export async function notes() { return (await get(KEY.notes, [])) || []; }
export function watchNotes(fn) { noteWatchers.add(fn); return () => noteWatchers.delete(fn); }
// A message Notify me listed is opened; the list is closed.
export const noteSeen = id => update(KEY.notes, [], l => l.map(n => n.id === id ? { ...n, seen: true } : n));
export const closeNotes = () => chrome.storage.local.remove(KEY.notes).catch(() => {});
const addNotes = more => update(KEY.notes, [], l => [...more, ...l.filter(n => !more.some(x => x.id === n.id))].slice(0, NOTES_MAX));

// ---------- storage ----------
const get = async (key, dflt) => { try { return (await chrome.storage.local.get(key))[key] ?? dflt; } catch { return dflt; } };
const locked = (name, fn) => navigator.locks ? navigator.locks.request(name, fn) : fn();
// A stored value changed while no other tab changes it: fn(value) answers the new one.
async function update(key, dflt, fn) {
  return locked(`baltazar-mail-store-${key}`, async () => {
    const next = await fn(structuredClone(await get(key, dflt)));
    await chrome.storage.local.set({ [key]: next });
    return next;
  });
}
const freshState = () => ({ v: 1, account: "", watch: {}, rules: {}, sent: {}, replied: {}, sends: [] });
async function load() {
  loading ||= get(KEY.rules, null).then(s => { if (s?.list) store = s; return store; });
  return loading;
}
// The list changed (fn: the new list from the stored one). at: when the user last changed it, which
// Keep in mailbox compares (kept.js): now by default (and after any time it holds, so a later change
// is newer whatever the clock), kept as it was for a change the user did not make (stamp false), or
// a given one (the copy taken from the mailbox).
async function setList(fn, { stamp = true, at = null } = {}) {
  store = await update(KEY.rules, { v: 1, account: "", list: [] }, s => ({ v: 1, account: hooks.account() || s.account || "",
    at: at ?? (stamp ? Math.max(Date.now(), (s.at || 0) + 1) : s.at || 0), list: fn(s.list || []) }));
  return store.list;
}
const opts = (more = {}) => ({ folders: hooks.folders(), labels: !!api.label, provider: api.PROVIDER?.name || "This mail service", ...more });
// A rule as it stands now, its folders resolved, with what keeps it from running.
export const check = rule => R.normalize(rule, opts());
// A rule on new mail that no new mail can match, as it asks for older mail (a normalized rule).
export const onlyOld = rule => R.onlyOld(rule, CATCH_UP);
const readyRules = () => store.list.filter(r => r.on).map(check).filter(x => !x.problems.length).map(x => x.rule);
export async function list() { await load(); return store.list.map(check); }
// Why running the rules that are on would run none (none is on, or none of them can run yet), or
// "" when one would run.
export async function idleWhy() {
  await load();
  const on = store.list.filter(r => r.on);
  return !on.length ? "No rule is on" : on.some(r => !check(r).problems.length) ? "" : "None of the rules that are on can run yet";
}
// The list as it is stored, in its order (what Keep in mailbox keeps, kept.js), and when the user
// last changed it (a list stored before that was recorded: when its newest rule changed).
export async function stored() { await load(); return structuredClone(store.list); }
export async function stamp() { await load(); return store.at || Math.max(0, ...store.list.map(r => Number(r.changed) || 0)); }
export async function get1(id) { await load(); const r = store.list.find(x => x.id === id); return r ? check(r) : null; }
export const holds = () => holder;

// ---------- edits ----------
// The list with rules put back as they were (rules: id -> the rule, or null for none), each in
// its place in order, the ids as they stood.
function restore(list, rules, order) {
  const out = list.filter(r => !(r.id in rules));
  for (const id of order) {
    const r = rules[id]; if (!r) continue;
    const next = order.slice(order.indexOf(id) + 1).find(x => out.some(y => y.id === x));
    out.splice(next ? out.findIndex(y => y.id === next) : out.length, 0, r);
  }
  for (const [id, r] of Object.entries(rules)) if (r && !out.some(y => y.id === id)) out.push(r);
  return out;
}
const quote = r => `"${noBidi(r.name)}"`;
const moveTo = (list, id, at) => { const i = list.findIndex(r => r.id === id); if (i < 0) return list; const [r] = list.splice(i, 1); list.splice(Math.max(0, Math.min(list.length, at)), 0, r); return list; };
const named = rules => rules.length === 1 ? `rule ${quote(rules[0])}` : plural(rules.length, "rule");
// A rule made or changed (raw: what the editor, a file or an assistant gives). at: its place in
// the list. Answers { rule, problems, entry } (entry null when nothing changed).
export async function save(raw, { at = null, label = "" } = {}) {
  await load();
  const was = raw?.id ? store.list.find(r => r.id === raw.id) || null : null;
  const { rule, problems } = R.normalize({ ...raw, made: was?.made ?? raw?.made, changed: Date.now() }, opts());
  if (R.sameRule(was, rule) && at === null) return { rule: was, problems, entry: null };
  const before = store.list.map(r => r.id);
  await setList(l => { const i = l.findIndex(r => r.id === rule.id); if (i >= 0) l[i] = rule; else l.push(rule); return at === null ? l : moveTo(l, rule.id, at); });
  const after = store.list.map(r => r.id);
  const entry = { label: label || (was ? `change rule ${quote(rule)}` : `make rule ${quote(rule)}`), count: 1, touches: [`r:${rule.id}`, ...(at === null ? [] : ["r:order"])],
    undo: () => setList(l => restore(l, { [rule.id]: was }, before)), redo: () => setList(l => restore(l, { [rule.id]: rule }, after)) };
  return { rule, problems, entry };
}
// Rules deleted (ids: an id, or several). Answers the entry, null when none of them is there.
export async function remove(ids) {
  await load();
  const want = new Set([ids].flat()), was = store.list.filter(r => want.has(r.id));
  if (!was.length) return null;
  const before = store.list.map(r => r.id), gone = l => l.filter(r => !want.has(r.id));
  await setList(gone);
  return { label: `delete ${named(was)}`, count: was.length, touches: was.map(r => `r:${r.id}`),
    undo: () => setList(l => restore(l, Object.fromEntries(was.map(r => [r.id, r])), before)), redo: () => setList(gone) };
}
// Rules switched on or off together; those already so are left as they are, and so is a rule that
// cannot run (only one that can is on). Answers the entry, null when none changed.
export async function switchOn(ids, on) {
  await load();
  const want = new Set(ids), was = store.list.filter(r => want.has(r.id) && r.on !== on && !(on && check(r).problems.length));
  if (!was.length) return null;
  const now = Date.now(), next = Object.fromEntries(was.map(r => [r.id, R.normalize({ ...r, on, changed: now }, opts()).rule]));
  // the switch of a rule that forwards or replies is each computer's own (takeKept): no change to keep
  const put = rules => setList(l => l.map(r => rules[r.id] || r), { stamp: was.some(r => !R.mailsOut(r)) });
  await put(next);
  return { label: `switch ${on ? "on" : "off"} ${named(was)}`, count: was.length, touches: was.map(r => `r:${r.id}`),
    undo: () => put(Object.fromEntries(was.map(r => [r.id, r]))), redo: () => put(next) };
}
// The order of the list (ids) with the rules of ids moved, in their own order: up or down a place,
// past the next rule that is not one of them (so that a run of them moves as one, and one already
// at the end stays); to the top or the bottom; or, for a number, gathered where the rule at that
// place is: after it when it is below the first of them, before it otherwise.
function arranged(order, ids, how) {
  const sel = new Set(ids), out = order.slice();
  if (how === "up") { for (let i = 1; i < out.length; i++) if (sel.has(out[i]) && !sel.has(out[i - 1])) [out[i - 1], out[i]] = [out[i], out[i - 1]]; return out; }
  if (how === "down") { for (let i = out.length - 2; i >= 0; i--) if (sel.has(out[i]) && !sel.has(out[i + 1])) [out[i], out[i + 1]] = [out[i + 1], out[i]]; return out; }
  const block = out.filter(id => sel.has(id)), rest = out.filter(id => !sel.has(id));
  if (how === "top") return [...block, ...rest];
  if (how === "bottom") return [...rest, ...block];
  const at = Math.max(0, Math.min(out.length - 1, Number(how))), first = out.findIndex(id => sel.has(id));
  const k = out.slice(0, at).filter(id => !sel.has(id)).length + ((!sel.has(out[at]) && at > first) ? 1 : 0);
  rest.splice(k, 0, ...block);
  return rest;
}
// Rules moved in the list, which is the order they run in (how: up, down, top, bottom, or the
// place of the rule they are dropped on). Answers the entry, null when the order stays as it is.
export async function arrange(ids, how) {
  await load();
  const before = store.list.map(r => r.id), after = arranged(before, ids, how);
  if (after.every((id, i) => id === before[i])) return null;
  const moved = store.list.filter(r => ids.includes(r.id));
  const put = order => setList(l => restore(l, Object.fromEntries(moved.map(r => [r.id, l.find(x => x.id === r.id) || r])), order));
  await put(after);
  const way = { up: "up", down: "down", top: "to the top", bottom: "to the bottom" }[how] || (after.indexOf(moved[0].id) < before.indexOf(moved[0].id) ? "up" : "down");
  return { label: `move ${named(moved)} ${way}`, count: moved.length, touches: ["r:order"], undo: () => put(before), redo: () => put(after) };
}

// ---------- the rules file, the mailbox's copy ----------
// The rules as a file: all of them, or those of ids.
export async function exportText(ids = null) {
  await load();
  return R.fileText(ids ? store.list.filter(r => ids.includes(r.id)) : store.list, { account: hooks.account(), provider: api.PROVIDER?.id || "" });
}
// A file read in: merged (the file's rules in place of those with their ids, and added) or in place
// of the list (replace, refused when a rule in it does not read). Every rule comes in off, as only
// the user switches one on, unless the same rule is on here and does the same (R.does). Answers
// { counts, errors, off (rules on in the file that cannot run here, as one whose folder is not
// found), waits (the others that came in off though on in the file), entry } or { fatal }.
export async function importText(text, { replace = false, name = "the file" } = {}) {
  const f = R.parseFile(text);
  if (f.fatal) return { fatal: f.fatal };
  if (replace && f.errors.length) return { fatal: `${plural(f.errors.length, "entry")} of it ${f.errors.length === 1 ? "is" : "are"} not a rule, so the list was left as it is` };
  // a file that names no account is taken as another's: its folder ids are not trusted here
  const sameAccount = !!f.account && f.account.toLowerCase() === String(hooks.account() || "").toLowerCase();
  return { ...(await takeIn(f.rules, { replace, name, sameAccount })), errors: f.errors };
}
// The rules another computer kept in the mailbox (Keep in mailbox, kept.js), in place of the list.
// The mailbox is this account's, so its folder ids hold here. A rule that forwards or replies
// keeps the switch it has here, where the same rule does the same (R.does), and comes in off
// otherwise: its switch is each computer's own, as one switched on at two computers would send
// twice. at: when the copy was last changed, which the list takes as its own. At most MAX.rules are
// taken, as from a file. Answers the entry, null when nothing changed.
export async function takeKept(list, at = null) {
  return (await takeIn(list.slice(0, R.MAX.rules), { replace: true, name: "the rules kept in the mailbox", sameAccount: true, keep: true, at })).entry;
}
// Rules read in (raws, each still to be normalized), merged into the list or in place of it (see
// importText; keep: see takeKept). Answers { counts, off, waits, entry }.
async function takeIn(raws, { replace, name, sameAccount, keep = false, at = null }) {
  await load();
  let off = 0, waits = 0;
  const incoming = raws.map(raw => {
    const { rule, problems } = R.normalize(raw, opts({ sameAccount }));
    const here = store.list.find(r => r.id === rule.id), onHere = !!here?.on && R.does(here) === R.does(rule);
    if (raw.on !== false && problems.length) off++;
    else if (keep && R.mailsOut(rule)) rule.on = !problems.length && onHere;
    else if (!keep && rule.on && !onHere) { rule.on = false; waits++; }
    return rule;
  });
  const before = store.list.slice(), m = R.merge(before, incoming, { replace });
  if (!m.touched.length && !m.reordered) return { counts: m.counts, off, waits, entry: null };
  await setList(() => m.list, { at });
  const was = new Map(before.map(r => [r.id, r])), now = new Map(m.list.map(r => [r.id, r]));
  const pick = from => Object.fromEntries(m.touched.map(id => [id, from.get(id) || null]));
  return { counts: m.counts, off, waits, entry: {
    label: replace ? `replace rules with ${name}` : `merge ${name}`, count: m.touched.length, touches: [...m.touched.map(id => `r:${id}`), "r:order"],
    undo: () => setList(l => restore(l, pick(was), before.map(r => r.id))), redo: () => setList(l => restore(l, pick(now), m.list.map(r => r.id))) } };
}

// ---------- the folders, the account ----------
// The names of the rules that name any of these folders (a folder about to be deleted).
export async function using(ids) {
  await load();
  const want = new Set(ids.map(String)), names = [];
  for (const r of store.list) {
    const refs = [...r.when.arrive, ...r.then.filter(a => a.to && !Array.isArray(a.to)).map(a => a.to)];
    const conds = []; const walk = n => { if (!n) return; if (n.g) n.kids.forEach(walk); else if (n.f === "folder") conds.push(n.v); }; walk(r.if); walk(r.unless);
    if ([...refs, ...conds].some(ref => ref && want.has(String(R.resolve(ref, hooks.folders())?.id ?? ref.id)))) names.push(r.name);
  }
  return names;
}
// Folder references follow renames (by id); a folder that is gone switches off the rules that
// name it, which say so. Each rule is brought up to date as it is stored then, so an edit saved
// meanwhile stays.
export async function foldersChanged() {
  await load();
  if (!hooks.folders().length) return;
  const next = store.list.map(r => R.normalize(r, opts()).rule);
  if (JSON.stringify(next) === JSON.stringify(store.list)) {
    // what can run has changed with the folders, also where nothing stored has
    for (const fn of [...watchers]) { try { fn(); } catch { /* a watcher's own trouble */ } }
    return;
  }
  const was = new Set(store.list.filter(r => r.on).map(r => r.id));
  await setList(l => l.map(r => R.normalize(r, opts()).rule), { stamp: false });
  const off = store.list.filter(r => was.has(r.id) && !r.on);
  if (off.length) hooks.notify(`${off.length === 1 ? `Rule ${quote(off[0])} was` : `${plural(off.length, "rule")} were`} switched off: ${(check(off[0]).problems[0]?.text || "a folder is gone").split(": ")[0].replace(/^./, c => c.toLowerCase())}. Fix ${off.length === 1 ? "it" : "them"} in Rules and switch ${off.length === 1 ? "it" : "them"} on.`, { info: true, key: "rules-folders" });
}
// The rules of another account in this browser are this one's now: folders found by type and
// path, what the runner kept of the other account forgotten, and the rules that forward or reply
// switched off, for the user to switch on for this account.
export async function useAccount(email) {
  await load();
  email = String(email || "").toLowerCase();
  if (!email) return;
  const st = await get(KEY.state, null);
  if (st?.account && st.account !== email) await chrome.storage.local.remove([KEY.state, KEY.activity, KEY.notes, KEY.filed]);
  if (!st?.account || st.account !== email) await update(KEY.state, freshState(), s => ({ ...freshState(), ...s, account: email }));
  if (store.account && store.account.toLowerCase() !== email && store.list.length) {
    const sending = store.list.filter(r => r.on && R.mailsOut(r)).length;
    await setList(l => l.map(r => R.normalize(R.mailsOut(r) ? { ...r, on: false } : r, opts({ sameAccount: false })).rule), { stamp: false });
    if (sending) hooks.notify(`${plural(sending, "rule")} that ${sending === 1 ? "forwards or replies was" : "forward or reply were"} switched off for this account; switch ${sending === 1 ? "it" : "them"} on in Rules when ${sending === 1 ? "it says" : "they say"} what you want.`, { info: true, key: "rules-account" });
  }
}
// Signing out: what the runner kept and what the rules did go; the rules stay.
export async function clear() { dirty.clear(); await chrome.storage.local.remove([KEY.state, KEY.activity, KEY.notes, KEY.filed]).catch(() => {}); }
// Messages filed (moved or labelled), by hand or by a rule, in this tab or another: where they
// land they are no new mail, for FILED_FOR.
export function noteFiled(ids) {
  if (!ids.length) return Promise.resolve();
  const now = Date.now();
  return update(KEY.filed, {}, f => { for (const [id, t] of Object.entries(f)) if (now - t > FILED_FOR) delete f[id]; for (const id of ids) f[id] = now; return f; }).catch(() => {});
}

// ---------- what a run reads ----------
const htmlText = html => new DOMParser().parseFromString(inertHtml(html), "text/html").body?.textContent || "";
// A message left unchecked by a run's limit, checked at the next run (again).
const later = text => Object.assign(new Error(`not checked: ${text}`), { again: true });
// What a match may load for a message, once per run whatever rules ask (local: the sender's place
// in Contacts, once Contacts is built; headers; files: what is attached, for a row that does not
// list it; body: its text), within the run's limits. Files and text come from one read of the
// message (whole, which a rule's forward or reply also reads, outside the limit).
function loader() {
  const kept = new Map(), used = { headers: 0, body: 0 };
  const once = (key, fn) => { if (!kept.has(key)) kept.set(key, fn()); return kept.get(key); };
  const whole = m => once(`read:${m.id}`, () => api.body(m.id));
  const read = m => { if (!kept.has(`read:${m.id}`) && ++used.body > LIM.bodies) throw later(`a run reads at most ${LIM.bodies} messages whole`); return whole(m); };
  let built = null;
  return {
    now: Date.now(), me: hooks.me(), whole,
    load: (cost, m) => once(`${cost}:${m.id}`, async () => {
      if (cost === "local") {
        // a sender not in Contacts yet is unknown only once Contacts has read the mail
        built ??= contacts.isBuilt().catch(() => false);
        if (!(await built)) throw later("Contacts is still being built");
        const email = String(m.headers?.from?.[0]?.email || "").toLowerCase(), r = email ? await contacts.lookup(email) : null;
        return { sender: r ? { pile: contacts.pileOf(r), pinned: !!r.pinned } : null };
      }
      if (cost === "headers") {
        if (m.headers?.all) return m.headers.all;
        if (++used.headers > LIM.headers) throw later(`a run reads at most ${LIM.headers} messages' headers`);
        return api.headers(m);
      }
      const b = await read(m);
      if (cost === "files") return b.attachments || [];
      return (b.text || htmlText(b.html)).slice(0, BODY_MAX);
    }),
  };
}
// The folders references name.
function foldersOf(refs) {
  const all = hooks.folders(), out = new Map();
  for (const ref of refs) { const f = R.resolve(ref, all); if (f) out.set(f.id, f); }
  return [...out.values()];
}
// The newest messages of folders, narrowed by the provider's search where one rule is run and its
// own dates and flags can do it (rules.prefilter), else listed. stopped(): the user stopped it.
async function scan(rule, refs, { limit = LIM.scan, stopped = () => false } = {}) {
  const folders = foldersOf(refs), rows = [];
  if (!folders.length) return { rows, truncated: false, folders };
  const narrow = rule ? R.prefilter(rule) : null, q = narrow ? nativeQuery(narrow, api.dialect) : null;
  const say = () => hooks.statusQuietly(`rules: reading ${plural(rows.length, "message")} of ${folders.map(f => f.name).join(", ")}... (Esc stops)`);
  if (q) {
    for (let offset = 0; rows.length < limit && !stopped(); offset += PAGE) {
      const r = await api.searchScoped(q, { include: { ids: folders.map(f => f.id) } }, PAGE, offset);
      rows.push(...r.messages); say();
      if (api.listed(r) < PAGE) break;
    }
  } else {
    for (const f of folders) for (let offset = 0; rows.length < limit && !stopped(); offset += PAGE) {
      const r = await api.list(f.id, PAGE, offset);
      rows.push(...r.messages); say();
      if (api.listed(r) < PAGE) break;
    }
  }
  const seen = new Set(), out = rows.filter(m => !seen.has(m.id) && seen.add(m.id));
  return { rows: out.slice(0, limit), truncated: out.length >= limit, folders };
}

// ---------- runs ----------
let holder = false, started = false, chain = Promise.resolve(), running = null;
const dirty = new Set();
// One run at a time; each waits for the one before it.
const job = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
// A folder changed (a poll saw it): new mail in it is looked for at the next arrival check.
export function changed(folderId) { dirty.add(String(folderId)); }
// A run the user started is under way (Esc stops it).
export const busyRun = () => !!running;
export function stop() { if (running) running.stopped = true; }

// The rules run by themselves from now on, in this tab once it holds the lock (at once, or when
// the tab that held it closes): the mail that came since they last ran is checked first.
export async function start() {
  await load();
  await useAccount(hooks.account());
  if (started || !navigator.locks) return;
  started = true;
  navigator.locks.request("baltazar-mail-rules", () => {
    holder = true;
    for (const r of store.list) if (R.watches(r)) for (const ref of r.when.arrive) { const f = R.resolve(ref, hooks.folders()); if (f) dirty.add(f.id); }
    arrived({ catchUp: true });
    for (const fn of [...watchers]) { try { fn(); } catch { /* a watcher's own trouble */ } }
    return new Promise(() => {});
  });
}

// A request the connection kept from being made (lost as the computer wakes, or timed out).
const lost = e => e instanceof api.Offline || e instanceof api.Timeout;
// The folders the rules that are on watch, by id, whether or not each can run yet.
function watched() {
  const out = new Set();
  for (const r of store.list) if (r.on && R.watches(r)) for (const ref of r.when.arrive) { const f = R.resolve(ref, hooks.folders()); if (f) out.add(f.id); }
  return out;
}
// A folder a rule starts watching takes its bookmark at once, so that mail coming after it is new.
async function watchNew() {
  const st = await get(KEY.state, freshState());
  for (const id of watched()) if (!st.watch?.[id]) dirty.add(id);
  await arrived();
}
// New mail in the folders that changed, for the rules watching them. queued: a check is waiting
// for its turn, which looks at every folder marked by then.
let queued = false;
export function arrived({ catchUp = false } = {}) {
  if (!holder || !hooks.signedIn() || !dirty.size || queued) return Promise.resolve();
  queued = true;
  return job(async () => {
    queued = false;
    try {
      await load();
      const watching = new Map();
      for (const rule of readyRules().filter(R.watches)) for (const ref of rule.when.arrive) { const f = R.resolve(ref, hooks.folders()); if (f) { if (!watching.has(f.id)) watching.set(f.id, []); watching.get(f.id).push(rule); } }
      // a folder no rule that is on watches any more loses its bookmark, so watching it again
      // starts from then; one whose rule cannot run for a moment (an edit not done) keeps it
      const named = watched(), st = await get(KEY.state, freshState());
      if (Object.keys(st.watch || {}).some(id => !named.has(id)))
        await update(KEY.state, freshState(), s => { for (const id of Object.keys(s.watch || {})) if (!named.has(id)) delete s.watch[id]; return s; });
      const todo = [...dirty].filter(id => watching.has(id));
      dirty.clear();
      let checked = 0, capped = false, failed = null;
      for (const [k, id] of todo.entries()) {
        const f = hooks.folders().find(x => x.id === id);
        if (!f) continue;
        // a check the connection kept from being made (lost as the computer wakes, or timed out)
        // is made again at the next poll, for this folder and those after it; one that failed
        // otherwise waits for the folder's next change, so that a lasting error is not met at
        // every poll, and the folders after it are checked. The bookmark, moved only once a
        // folder is done, has it find the same mail.
        try { const r = await arrivals(f, watching.get(id)); checked += r.checked; capped ||= r.capped; }
        catch (e) { if (lost(e)) { for (const left of todo.slice(k)) dirty.add(left); throw e; } failed ||= e; }
      }
      if (catchUp && checked) hooks.status(`rules: checked ${plural(checked, "new message")}`);
      if (capped) hooks.notify(`Rules checked only the newest new mail (${LIM.scan} messages, ${CATCH_UP / 86400e3} days at most); older mail was left as it is.`, { info: true, key: "rules-capped" });
      if (failed) throw failed;
    } catch (e) { hooks.failed(e, "rules"); }
  });
}
// The new mail of one folder: listed newest first down to its bookmark (the newest time seen, a
// day of slack below it for mail dated late, and the ids seen there), at most LIM.scan messages
// and CATCH_UP back. Mail filed here (by hand or by a rule, in any tab), or that the user moved
// since, is no new mail. A folder watched for the first time takes its bookmark: the mail of the
// day before the newest, as seen. Mail a run could not check (a limit, a lost connection) stays
// new, and is checked at the next poll.
async function arrivals(f, rules) {
  const now = Date.now(), st = await get(KEY.state, freshState()), mark = st.watch?.[f.id];
  const markOf = (rows, old, waiting = []) => {
    const times = rows.map(R.arrivedAt).filter(t => t <= now + SLACK);
    // the bookmark stays below mail not checked yet, so it is found again
    const below = waiting.length ? Math.min(...waiting.map(R.arrivedAt)) : Infinity;
    const newest = Math.max(old?.newest || 0, Math.min(Math.max(0, ...times), below));
    const seen = [...new Set([...rows.map(m => m.id), ...(old?.seen || [])])].slice(0, SEEN_MAX);
    return { newest, seen, at: now };
  };
  const saveMark = m => update(KEY.state, freshState(), s => { (s.watch ||= {})[f.id] = m; return s; });
  const pages = async (stop) => {
    const rows = [];
    for (let offset = 0; ; offset += ARRIVE_PAGE) {
      const r = await api.list(f.id, ARRIVE_PAGE, offset);
      for (const m of r.messages) { const why = stop(m, rows); if (why) return { rows, why }; if (!rows.some(x => x.id === m.id)) rows.push(m); }
      if (api.listed(r) < ARRIVE_PAGE) return { rows, why: "" };
    }
  };
  if (!mark) {
    let top = null;
    const { rows } = await pages((m, rows) => { const t = R.arrivedAt(m); top ??= t; return t < top - SLACK || rows.length >= SEEN_MAX ? "done" : ""; });
    await saveMark(markOf(rows, null));
    return { checked: 0, capped: false };
  }
  const seen = new Set(mark.seen || []), oldest = now - CATCH_UP, floor = Math.max(mark.newest - SLACK, oldest);
  const { rows: listed, why } = await pages((m, rows) => {
    const t = R.arrivedAt(m);
    // past the bookmark; or past CATCH_UP, with mail newer than the bookmark left unchecked
    if (t < floor) return floor === oldest && t >= mark.newest - SLACK ? "capped" : "done";
    return rows.filter(x => !seen.has(x.id)).length >= LIM.scan ? "capped" : "";
  });
  const found = listed.filter(m => !seen.has(m.id));
  const filed = await get(KEY.filed, {}), moved = hooks.touchedSince(found.map(m => m.id), mark.at);
  const take = found.filter(m => !filed[m.id] && !moved.has(m.id));
  const r = take.length ? await runOn(rules, take) : { waiting: [], again: false };
  const waiting = new Set(r.waiting.map(m => m.id));
  await saveMark(markOf(found.filter(m => !waiting.has(m.id)), mark, r.waiting));
  if (r.again) dirty.add(f.id);
  return { checked: take.length - waiting.size, capped: why === "capped" };
}
// Rules run on new mail by themselves: what they do is one undo entry of the app's own. Answers
// the messages left to check again at the next poll (waiting: a run's limit, Contacts being built
// or a lost connection kept them); one whose check failed otherwise is not tried again, so that it
// does not hold the folder's bookmark back.
async function runOn(rules, rows) {
  const at = Date.now(), ctx = loader();
  const { items, skipped } = await R.plan(rules, rows, ctx);
  const done = items.length ? await apply(items, ctx, { trigger: "arrive", at }) : { entry: null, retry: [] };
  if (done.entry) hooks.undoable({ ...done.entry, auto: true });
  const retry = new Set(done.retry);
  const waiting = [...skipped.filter(s => s.error?.again || lost(s.error)).map(s => s.m), ...rows.filter(m => retry.has(m.id))];
  return { waiting, again: waiting.length > 0 };
}

// What rules would do with mail, to see before anything changes (Test): the messages of a folder
// (refs; none: the rule's folders, or Inbox) that a rule matches. raw: the rule as the editor
// has it. Answers { checked, matched (rows), truncated, skipped, problems, stopped }.
export async function test(raw, { refs, limit = 300 } = {}) {
  const { rule, problems } = R.normalize(raw, opts());
  const bad = problems.filter(p => p.where === "if" || p.where === "unless");
  if (bad.length) return { problems: bad, checked: 0, matched: [], truncated: false, skipped: [] };
  const where = refs?.length ? refs : rule.when.arrive.length ? rule.when.arrive : [{ type: "INBOX" }];
  return job(async () => {
    running = { stopped: false };
    try {
      const me = running, { rows, truncated } = await scan(rule, where, { limit: Math.min(limit, LIM.scan), stopped: () => me.stopped });
      const { items, skipped } = await R.plan([rule], rows, { ...loader(), stopped: () => me.stopped });
      return { checked: rows.length, matched: items.map(i => i.m), truncated, skipped, problems: [], stopped: me.stopped };
    } finally { running = null; }
  });
}

// Rules run when asked: ids (the rules, in the list's order; none: every rule that is on), over
// refs (folders; none: each rule's own folders, so a rule named that has none is refused) or
// over rows (messages given). confirm(words, items): asked before anything changes, with what
// the run would do. sending: false leaves forwards and replies out (said in Activity).
// Messages the user changes while it runs are left alone. Answers { entry, checked, matched, said
// (what it would do), result (what it did), skipped, truncated, stopped } or { cancelled }; the
// caller pushes the entry.
export async function runNow({ ids = null, refs = null, rows = null, trigger = "manual", sending = true, confirm = null } = {}) {
  await load();
  // a linked account's mail is not the rules' to act on, whoever asks
  if (rows) { rows = rows.filter(m => !hooks.linked?.(m)); if (!rows.length) return { problem: "The rules leave the mail of a mailbox you added to this one alone." }; }
  // the rules named must all be able to run; of every rule, those that can
  const checked = (ids ? ids.map(id => store.list.find(r => r.id === id)).filter(Boolean) : store.list.filter(r => r.on)).map(check);
  const bad = ids && checked.find(x => x.problems.length);
  if (bad) return { problem: `Rule ${quote(bad.rule)} cannot run yet: ${bad.problems[0].text}.` };
  const rules = checked.filter(x => !x.problems.length).map(x => x.rule);
  if (!rules.length) return { problem: "There is no rule that is on to run." };
  const idle = ids && !rows && !refs?.length && rules.find(r => !r.when.arrive.length);
  if (idle) return { problem: `Rule ${quote(idle)} has no folder: run it on a folder or on messages.` };
  return job(async () => {
    running = { stopped: false };
    const me = running, at = Date.now();
    try {
      // scope: for rules run each over its own folders, the rules that looked at each message
      let given = rows, truncated = false, scope = null;
      if (!given) {
        const where = refs?.length ? refs : rules.length === 1 ? rules[0].when.arrive : null;
        if (!where) {
          given = []; scope = new Map();
          for (const r of rules) {
            const s = await scan(r, r.when.arrive, { stopped: () => me.stopped });
            for (const m of s.rows) { if (!scope.has(m.id)) { scope.set(m.id, []); given.push(m); } scope.get(m.id).push(r.id); }
            truncated ||= s.truncated;
          }
        } else ({ rows: given, truncated } = await scan(rules.length === 1 ? rules[0] : null, where, { stopped: () => me.stopped }));
      }
      if (me.stopped) return { stopped: true };
      const ctx = { ...loader(), stopped: () => me.stopped };
      const { items, skipped } = scope ? await planEach(rules, given, scope, ctx) : await R.plan(rules, given, ctx);
      if (me.stopped) return { stopped: true };
      const said = words(items, rules, { sending });
      if (!items.length) return { entry: null, checked: given.length, matched: 0, said: "", skipped, truncated };
      // a run that would change nothing (it is all as the rules have it) is made without asking, for
      // what it left out to be told
      if (said && confirm && !(await confirm(said, items))) return { cancelled: true };
      // past the question there is nothing for Esc to stop
      running = null;
      const done = await apply(items, ctx, { trigger, at, sending });
      return { ...done, checked: given.length, matched: items.length, said, skipped, truncated };
    } finally { running = null; }
  });
}

// A run's plan for messages each checked by only the rules that looked in its folder (scope: the
// message's id -> those rules' ids), in the list's order.
async function planEach(rules, msgs, scope, ctx) {
  const groups = new Map();
  for (const m of msgs) { const key = JSON.stringify(scope.get(m.id)); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(m); }
  const items = [], skipped = [];
  for (const [key, some] of groups) {
    if (ctx.stopped?.()) break;
    const ids = new Set(JSON.parse(key)), p = await R.plan(rules.filter(r => ids.has(r.id)), some, ctx);
    items.push(...p.items); skipped.push(...p.skipped);
  }
  return { items, skipped };
}

// What a run would do, in words for its confirmation: "move 12 messages to GitHub and mark 12
// read". "" when it would change nothing.
function words(items, rules, { sending = true } = {}) {
  const n = { moves: new Map(), read: 0, unread: 0, star: 0, unstar: 0, labels: new Map(), mails: 0, notify: 0 };
  const folders = hooks.folders();
  for (const it of items) {
    const m = it.m;
    if (it.dest) { const d = destOf(it.dest.a, folders); if (d && d.id !== m.folder?.id) n.moves.set(d.name, (n.moves.get(d.name) || 0) + 1); }
    if (it.read && !!m.flags?.read !== it.read.value) n[it.read.value ? "read" : "unread"]++;
    if (it.star && !!m.flags?.flagged !== it.star.value) n[it.star.value ? "star" : "unstar"]++;
    for (const l of it.labels) { const f = R.resolve(l.a.to, folders); if (f && !m.labelIds?.includes(f.id)) n.labels.set(f.name, (n.labels.get(f.name) || 0) + 1); }
    if (sending) n.mails += it.mails.length;
    n.notify += it.notify.length ? 1 : 0;
  }
  const out = [...n.moves].map(([to, k]) => `move ${plural(k, "message")} to ${to}`);
  for (const [w, k] of [["read", n.read], ["unread", n.unread]]) if (k) out.push(`mark ${plural(k, "message")} ${w}`);
  if (n.star) out.push(`star ${plural(n.star, "message")}`);
  if (n.unstar) out.push(`unstar ${plural(n.unstar, "message")}`);
  for (const [to, k] of n.labels) out.push(`label ${plural(k, "message")} ${to}`);
  if (n.mails) out.push(`send ${n.mails === 1 ? "a forward or reply" : `${n.mails.toLocaleString()} forwards or replies`}`);
  if (n.notify) out.push(`notify you of ${plural(n.notify, "message")}`);
  return out.length > 1 ? `${out.slice(0, -1).join(", ")} and ${out.at(-1)}` : out.join("");
}
const SYSTEM_OF = { archive: "ARCHIVE", delete: "TRASH", spam: "BULK" };
function destOf(a, folders) {
  if (a.do === "move") return R.resolve(a.to, folders);
  const t = SYSTEM_OF[a.do];
  return folders.find(f => f.types?.includes(t)) || null;
}
const sender = m => m.headers?.from?.[0] || {};
const who = m => noBidi(sender(m).name || sender(m).email || "");
// The words of one part of a run, for the history: for many messages or for one.
const PART = {
  move: (k, to) => k ? `move ${plural(k, "message")} to ${to}` : `move to ${to}`, archive: k => k ? `archive ${plural(k, "message")}` : "archive",
  delete: k => k ? `delete ${plural(k, "message")}` : "delete", spam: k => k ? `mark ${plural(k, "message")} as spam` : "mark as spam",
  read: k => k ? `mark ${plural(k, "message")} read` : "mark read", unread: k => k ? `mark ${plural(k, "message")} unread` : "mark unread",
  star: k => k ? `star ${plural(k, "message")}` : "star", unstar: k => k ? `unstar ${plural(k, "message")}` : "unstar",
  label: (k, to) => k ? `label ${plural(k, "message")} ${to}` : `label ${to}`,
};
const rulesWords = rules => rules.length === 1 ? `rule ${quote(rules[0])}` : rules.length === 2 ? `rules ${quote(rules[0])} and ${quote(rules[1])}` : `rules ${quote(rules[0])} and ${rules.length - 1} more`;

// A run's changes made: the messages a rule matched, filed, marked and labelled through the app's
// own actions in groups (one call for each destination and each value), then forwarded or
// answered and told of. Messages the user changed since the run began (at) are left alone.
// Answers { entry, records, retry } (entry null when nothing changed; retry: the messages a lost
// connection kept from being changed).
async function apply(items, ctx, { trigger, at, sending = true }) {
  const run = `run-${at.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, folders = hooks.folders();
  const touched = hooks.touchedSince(items.map(i => i.m.id), at);
  items = items.filter(i => !touched.has(i.m.id));
  // where each message was before the run, as the rows say it after it
  const was = new Map(items.map(it => [it.m.id, it.m.folder?.id || ""]));
  const records = [], base = (it, rule) => ({ k: `${run}-${records.length}`, at: Date.now(), run, rule: rule.id, name: rule.name, trigger, id: it.m.id,
    mid: it.m.headers?.messageId || it.m.headers?.messageIdRfc822 || "", from: who(it.m), subject: noBidi(it.m.headers?.subject || ""), was: was.get(it.m.id), ok: true, why: "" });
  const groups = new Map(), group = (key, make) => { if (!groups.has(key)) groups.set(key, make()); return groups.get(key); };
  const hits = new Set();
  for (const it of items) {
    const m = it.m;
    it.hits.forEach(r => hits.add(r));
    if (it.dest) {
      const d = destOf(it.dest.a, folders);
      if (!d) records.push({ ...base(it, it.dest.rule), did: it.dest.a.do, ok: false, why: "the folder it files into is gone" });
      else if (d.id !== m.folder?.id) { const g = group(`move:${d.id}`, () => ({ kind: "move", verb: it.dest.a.do, dest: d, rows: [], its: [] })); g.rows.push(m); g.its.push(it); }
    }
    for (const l of it.left) records.push({ ...base(it, l.rule), did: "skip", why: l.why });
    if (it.read && !!m.flags?.read !== it.read.value) { const g = group(`read:${it.read.value}`, () => ({ kind: "read", value: it.read.value, rows: [], its: [] })); g.rows.push(m); g.its.push(it); }
    if (it.star && !!m.flags?.flagged !== it.star.value) { const g = group(`star:${it.star.value}`, () => ({ kind: "star", value: it.star.value, rows: [], its: [] })); g.rows.push(m); g.its.push(it); }
    for (const l of it.labels) {
      const f = R.resolve(l.a.to, folders);
      if (f && !m.labelIds?.includes(f.id)) { const g = group(`label:${f.id}`, () => ({ kind: "label", dest: f, rows: [], its: [], rule: l.rule })); if (!g.rows.includes(m)) { g.rows.push(m); g.its.push(it); } }
    }
  }
  // Contacts learns from new mail in Inbox and Sent when it next reads them: mail filed out of
  // them first (anywhere but Trash and Spam, which Contacts leaves out) is handed to it now.
  const leaving = [...groups.values()].filter(g => g.kind === "move" && !["TRASH", "BULK"].some(t => g.dest.types?.includes(t)))
    .flatMap(g => g.rows).filter(m => { const f = folders.find(x => x.id === m.folder?.id); return f && ["INBOX", "SENT"].some(t => f.types?.includes(t)); });
  if (leaving.length) { try { await contacts.learn(leaving); } catch (e) { console.error("contacts", e); } }
  const parts = [];
  // a run on new mail files it as it arrives: what is new goes with it (inTurn's arrival)
  if (groups.size) await hooks.inTurn(async () => {
    // labels, then flags, then moves, which take a message out of the folder its flags were set in
    const order = [...groups.values()].sort((a, b) => ["label", "read", "star", "move"].indexOf(a.kind) - ["label", "read", "star", "move"].indexOf(b.kind));
    for (const g of order) {
      for (let i = 0; i < g.rows.length; i += CHUNK) {
        // what the user changed up to now: before this turn, the action before it included, and
        // while it runs
        const part = g.rows.slice(i, i + CHUNK), late = hooks.touchedSince(part.map(m => m.id), at);
        const rows = part.filter(m => !late.has(m.id));
        if (!rows.length) continue;
        let c = null;
        try {
          c = g.kind === "move" ? await hooks.moveRows(rows, g.dest)
            : g.kind === "label" ? await hooks.labelRows(rows, g.dest.id, true)
            : await hooks.setFlagRows(rows, g.kind === "read" ? "read" : "flagged", g.value);
        } catch (e) { c = { ok: [], failed: rows.map(m => m.id), error: e }; }
        if (c) parts.push({ g, c, rows });
      }
    }
  }, { arrival: trigger === "arrive" });
  const retry = parts.filter(p => lost(p.c.error)).flatMap(p => p.c.failed || []);
  // what was done to each message, as Activity tells it
  for (const { g, c, rows } of parts) {
    const ok = new Set(c.ok || []);
    for (const m of rows) {
      const it = g.its.find(x => x.m === m), rule = g.kind === "move" ? it.dest.rule : g.kind === "read" ? it.read.rule : g.kind === "star" ? it.star.rule : g.rule;
      const did = g.kind === "move" ? g.verb : g.kind === "label" ? "label" : g.kind === "read" ? (g.value ? "read" : "unread") : (g.value ? "star" : "unstar");
      records.push({ ...base(it, rule), did, to: g.dest ? g.dest.name : "", now: g.kind === "move" ? g.dest.id : m.folder?.id || "", ok: ok.has(m.id), why: ok.has(m.id) ? "" : (c.error?.message || "the mail service refused it") });
    }
  }
  const failed = parts.reduce((k, p) => k + (p.c.failed?.length || 0), 0);
  if (failed) hooks.notify(`Rules could not change ${plural(failed, "message")}; the rest were changed. Activity says which.`, { info: true, key: "rules-partial" });
  // one undo entry for the run
  let entry = null, result = "";
  const done = parts.filter(p => p.c.ok?.length);
  if (done.length) {
    const msgs = new Map(done.flatMap(p => p.rows.filter(m => p.c.ok.includes(m.id)).map(m => [m.id, m])));
    const ruleList = [...hits].filter(r => done.some(p => p.g.its.some(it => it.hits.includes(r))));
    const one = msgs.size === 1 ? [...msgs.values()][0] : null;
    const kinds = new Map();
    for (const p of done) {
      const key = p.g.kind === "move" ? `${p.g.verb}:${p.g.dest.name}` : p.g.kind === "label" ? `label:${p.g.dest.name}` : p.g.kind === "read" ? (p.g.value ? "read" : "unread") : (p.g.value ? "star" : "unstar");
      kinds.set(key, (kinds.get(key) || 0) + p.c.ok.length);
    }
    const said = [...kinds].map(([key, k]) => { const [kind, to] = key.split(/:(.*)/s); return PART[kind](one ? 0 : k, to); }).join(", ");
    entry = { label: `${rulesWords(ruleList.length ? ruleList : [...hits])}: ${said}${one ? `: ${hooks.about(one)}` : ""}`, count: msgs.size, touches: [...new Set(done.flatMap(p => p.c.touches || []))],
      // a run on new mail is the app's own; one the user or an assistant asked for is theirs
      auto: trigger === "arrive",
      undo: async () => { const out = []; for (const p of [...done].reverse()) out.push(await p.c.undo()); await markUndone(run, true); return out.flat(); },
      redo: async () => { const out = []; for (const p of done) out.push(await p.c.redo()); await markUndone(run, false); return out.flat(); } };
    result = said;
    // where a rule filed or labelled mail it is no new mail, for the rules watching there
    await noteFiled(done.filter(p => p.g.kind === "move" || p.g.kind === "label").flatMap(p => p.c.ok));
  }
  // forwards and replies, then what the rules tell of
  for (const it of items) for (const { rule, a } of it.mails) records.push(sending ? await mailOut(it, rule, a, ctx, base) : { ...base(it, rule), did: a.do, ok: false, why: "this run was made without forwards and replies" });
  const told = items.filter(it => it.notify.length);
  if (told.length) {
    for (const it of told) records.push({ ...base(it, it.notify[0]), did: "notify" });
    // listed in the mail tab's green bar, each where it is now, after the run's moves
    const landed = new Map(records.filter(r => r.now && r.ok).map(r => [r.id, r.now])), at = Date.now();
    await addNotes(told.map(it => ({ at, id: it.m.id, folder: landed.get(it.m.id) || it.m.folder?.id || "", date: Number(it.m.headers?.date) || 0, email: String(sender(it.m).email || "").toLowerCase(),
      from: who(it.m), subject: noBidi(it.m.headers?.subject || ""), rule: it.notify[0].name, ruleId: it.notify[0].id, seen: false })));
  }
  if (records.length) await record(records);
  // what the run did, in the words of its actions alone (no subject or sender of the mail)
  if (hits.size) await update(KEY.state, freshState(), s => { s.rules ||= {}; for (const r of hits) s.rules[r.id] = { ran: Date.now(), result }; return s; });
  return { entry, records, retry, result };
}

// ---------- forwards and replies ----------
const sendKey = (rule, a, m) => `${a.do}:${rule.id}:${m.headers?.messageId || m.headers?.messageIdRfc822 || m.id}`;
// A forward or reply a rule makes: checked against what it may answer or forward (rules.js), sent
// at most once for each message and, for a reply, once to each sender in the days the rule says,
// within PER_HOUR and PER_DAY; queued like the user's own sends (undo-send), at least HOLD_SEC. A
// send that does not go out (cancelled, or refused) gives its place back.
async function mailOut(it, rule, a, ctx, base) {
  const m = it.m, rec = { ...base(it, rule), did: a.do, to: a.do === "forward" ? a.to.join(", ") : sender(m).email || "" };
  let release = null;
  try {
    const headers = await ctx.load("headers", m), me = hooks.me();
    const why = a.do === "reply" ? R.automated(m, headers, me) : R.forwardBlocked(m, headers, me, a.to);
    if (why) return { ...rec, ok: false, why: `not sent: ${why}` };
    const now = Date.now(), from = String(sender(m).email || "").toLowerCase(), key = sendKey(rule, a, m);
    let refused = "", last = 0;
    await update(KEY.state, freshState(), s => {
      s.sent ||= {}; s.replied ||= {}; s.sends = (s.sends || []).filter(t => now - t < 86400e3);
      for (const [k, t] of Object.entries(s.sent)) if (now - t > SENT_FOR) delete s.sent[k];
      // the senders replied to, of the rules there are, in the last REPLIED_FOR
      for (const [id, who] of Object.entries(s.replied)) {
        if (!store.list.some(r => r.id === id)) { delete s.replied[id]; continue; }
        for (const [w, t] of Object.entries(who)) if (now - t > REPLIED_FOR) delete who[w];
      }
      last = s.replied[rule.id]?.[from] || 0;
      if (s.sent[key]) refused = "not sent: it was answered already";
      else if (a.do === "reply" && last && now - last < a.once * 86400e3) refused = `not sent: ${from} had a reply from this rule less than ${plural(a.once, "day")} ago`;
      else if (s.sends.filter(t => now - t < 3600e3).length >= PER_HOUR || s.sends.length >= PER_DAY) refused = `not sent: rules send at most ${PER_HOUR} messages an hour and ${PER_DAY} a day`;
      if (refused) return s;
      s.sent[key] = now; s.sends.push(now);
      if (a.do === "reply") (s.replied[rule.id] ||= {})[from] = now;
      const keys = Object.keys(s.sent);
      if (keys.length > SENT_MAX) for (const k of keys.slice(0, keys.length - SENT_MAX)) delete s.sent[k];
      return s;
    });
    if (refused) return { ...rec, ok: false, why: refused };
    release = () => update(KEY.state, freshState(), s => {
      if (s.sent?.[key] === now) delete s.sent[key];
      const i = (s.sends || []).indexOf(now); if (i >= 0) s.sends.splice(i, 1);
      if (a.do === "reply" && s.replied?.[rule.id]?.[from] === now) { if (last) s.replied[rule.id][from] = last; else delete s.replied[rule.id][from]; }
      return s;
    }).catch(() => {});
    const body = await ctx.whole(m);
    const forward = a.do === "forward";
    const d = await compose.ruleMessage({ mode: a.do, message: m, body, quoted: forward ? await hooks.quotable(body) : "", images: !forward || hooks.images(m, body), to: a.to, text: a.text, files: a.files });
    const sentId = hooks.folders().find(f => f.types?.includes("SENT"))?.id;
    const label = `rule ${quote(rule)}: ${a.do === "forward" ? `forward "${noBidi(m.headers?.subject || "(no subject)")}" to ${a.to.join(", ")}` : `reply to ${from}`}`;
    const undone = release;
    release = null;
    hooks.scheduleSend({
      label, hold: HOLD_SEC, what: "rule send", cancelText: `${label}: not sent`,
      run: async () => {
        try {
          const r = await api.send(d, sentId);
          // a forward goes to addresses the user chose; a reply's sender is no one the user wrote to
          if (a.do === "forward") contacts.noteSent(d.to).catch(() => {});
          await setSent(rec.k, "sent");
          return r;
        } catch (e) {
          // a send that may have gone keeps its place, and its draft for the user to look at
          if (!e.mayHaveSent) { await undone(); if (e.savedId) api.deleteForever([e.savedId]).catch(() => {}); }
          throw e;
        }
      },
      restore: () => setSent(rec.k, "failed"),
      cancel: async () => { await undone(); await setSent(rec.k, "cancelled"); },
    });
    return { ...rec, state: "queued" };
  } catch (e) { await release?.(); return { ...rec, ok: false, why: `not sent: ${e.message}` }; }
}
const setSent = (k, state) => update(KEY.activity, [], list => list.map(r => r.k === k ? { ...r, state, ok: state === "sent" } : r));

// ---------- activity ----------
async function record(records) { await update(KEY.activity, [], list => [...records.reverse(), ...list].slice(0, ACTIVITY_MAX)); }
async function markUndone(run, on) { await update(KEY.activity, [], list => list.map(r => r.run === run && r.ok !== false && r.did !== "skip" && !["forward", "reply", "notify"].includes(r.did) ? { ...r, undone: on } : r)); }
// What rules did, newest first: all of it, or one rule's.
export async function activity({ rule = null, limit = ACTIVITY_MAX, offset = 0 } = {}) {
  const all = await get(KEY.activity, []);
  return (rule ? all.filter(r => r.rule === rule) : all).slice(offset, offset + limit);
}
// What the runner knows of each rule, by id: when it last acted (ran) and what it did then (result).
export async function states() { return (await get(KEY.state, freshState())).rules || {}; }
