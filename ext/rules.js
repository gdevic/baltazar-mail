// Mail rules: what a rule is, the language its conditions are written in, how a message is matched
// and what a run would do with it. A rule is When (its folders, and whether it acts on their new
// mail or only when run), If and Except if (trees of conditions), Then (actions) and Stop. Nothing
// here touches the page, the browser or the mailbox: the runner (rulerun.js) hands in what a match
// needs (loaders for a message's headers and text, the sender's place in Contacts, the user's own
// addresses), so all of it is tested on its own (tools/rules-test.mjs).
//
// A condition tree is a group { g: "all"|"any", not?, kids } of groups and conditions
// { f: field, op, v?, h? (a header's name), not? }. The root is a group without not. Simple, the
// editor's rows, edits a root of conditions alone; Advanced writes any tree in the text form: the
// search language with more fields and value forms (the reader below), read strictly, as what it
// does not read could widen a rule. printText and parseText turn one into the other without loss,
// and GUIDE describes the language for the help and for an assistant.
import { parse as parseQuery, isoDate, clean, RULE_FIELDS } from "./query.js";
import { noBidi, plural } from "./text.js";

export const FORMAT = "baltazar-mail-rules";
export const VERSION = 1;
export const MAX = { rules: 500, conds: 200, depth: 8, text: 5000, pattern: 300, items: 100, actions: 20, folders: 20, name: 100, reply: 20000, to: 20 };

// ---------- vocabulary ----------
const ADDRESS = ["has", "is", "starts", "ends", "wild", "re", "in", "domain", "exists", "me"];
// a field of recipients may also name only the user (to:=me)
const RECIPIENTS = [...ADDRESS, "only"];
const TEXT = ["has", "is", "starts", "ends", "wild", "re", "in", "exists"];
// kind: how a value is written and matched; cost: what a match may need beyond the message's row
// (local: a Contacts lookup, headers, files: what is attached, body: the message's text); group:
// Simple's menu.
export const FIELDS = {
  from: { kind: "address", ops: ADDRESS, label: "From", noun: "the sender", exists: "sender", group: "People" },
  to: { kind: "address", ops: RECIPIENTS, label: "To", noun: "a To address", exists: "To address", group: "People" },
  cc: { kind: "address", ops: RECIPIENTS, label: "Cc", noun: "a Cc address", exists: "Cc address", group: "People" },
  tocc: { kind: "address", ops: RECIPIENTS, label: "To or Cc", noun: "a To or Cc address", exists: "To or Cc address", group: "People" },
  recipient: { kind: "address", ops: RECIPIENTS, label: "Any recipient", noun: "a recipient", exists: "recipient", group: "People" },
  replyto: { kind: "address", ops: ADDRESS, label: "Reply-To", noun: "the Reply-To", exists: "Reply-To", group: "People" },
  sender: { kind: "sender", ops: ["is"], label: "Sender in Contacts", group: "People", cost: "local" },
  any: { kind: "text", ops: ["has", "wild", "re", "in"], label: "Anywhere", noun: "the message", group: "Content", cost: "body" },
  subject: { kind: "text", ops: TEXT, label: "Subject", noun: "the subject", exists: "subject", group: "Content" },
  text: { kind: "text", ops: ["has", "wild", "re", "in"], label: "Message text", noun: "the message text", group: "Content", cost: "body" },
  header: { kind: "text", ops: TEXT, label: "Header", noun: "header", group: "Content", cost: "headers" },
  list: { kind: "text", ops: TEXT, label: "Mailing list", noun: "the mailing list", exists: "mailing list", group: "Content", cost: "headers" },
  attachment: { kind: "text", ops: TEXT, label: "Attachment name", noun: "an attachment's name", exists: "attachment", group: "Content", cost: "files" },
  filetype: { kind: "text", ops: ["has", "is", "starts", "ends", "wild", "re", "in"], label: "Attachment type", noun: "an attachment's type", group: "Content", cost: "files" },
  status: { kind: "status", ops: ["is"], label: "Status", group: "Message" },
  size: { kind: "size", ops: ["gt", "lt"], label: "Size", group: "Message" },
  age: { kind: "age", ops: ["older", "newer"], label: "Age", group: "Message" },
  date: { kind: "date", ops: ["before", "after"], label: "Date", group: "Message" },
  folder: { kind: "folder", ops: ["is"], label: "Folder", group: "Message" },
};
// The operators as Simple's menu says them, and their negations.
export const OP_WORDS = { has: ["contains", "does not contain"], is: ["is", "is not"], starts: ["starts with", "does not start with"], ends: ["ends with", "does not end with"],
  wild: ["matches pattern", "does not match pattern"], re: ["matches expression", "does not match expression"], in: ["is any of", "is none of"],
  domain: ["is at domain", "is not at domain"], exists: ["exists", "does not exist"], gt: ["larger than", "not larger than"], lt: ["smaller than", "not smaller than"],
  older: ["older than", "not older than"], newer: ["newer than", "not newer than"], before: ["before", "not before"], after: ["on or after", "not on or after"],
  me: ["is me", "is not me"], only: ["is only me", "is not only me"] };
export const VALUES = { status: ["unread", "read", "starred"], sender: ["people", "pinned", "others", "hidden", "unknown"] };
export const UNITS = { h: 3600e3, d: 86400e3, w: 7 * 86400e3, m: 30 * 86400e3, y: 365 * 86400e3 };
const UNIT_WORDS = { h: "hour", d: "day", w: "week", m: "month", y: "year" };
// what a match may need, cheapest first
const COSTS = ["local", "headers", "files", "body"];

// moves: files the message somewhere, which only one action of a run may do
export const ACTIONS = {
  move: { label: "Move to", moves: true },
  label: { label: "Add label" },
  archive: { label: "Archive", moves: true },
  delete: { label: "Delete (to Trash)", moves: true },
  spam: { label: "Mark as spam", moves: true },
  read: { label: "Mark read or unread" },
  star: { label: "Star or unstar" },
  forward: { label: "Forward to", mails: true },
  reply: { label: "Reply with", mails: true },
  notify: { label: "Notify me" },
};
export const mailsOut = rule => (rule?.then || []).some(a => Object.hasOwn(ACTIONS, a?.do) && ACTIONS[a.do].mails);
// Whether a rule acts by itself on the new mail of its folders, or only when it is run.
export const watches = rule => !!rule?.when?.arrive?.length && rule.when.manual !== true;

// The folders the system gives, by the types the adapters write, and the words the text form uses.
const TYPES = ["INBOX", "DRAFT", "SENT", "ARCHIVE", "BULK", "TRASH"];
const TYPE_WORD = { INBOX: "inbox", DRAFT: "drafts", SENT: "sent", ARCHIVE: "archive", BULK: "spam", TRASH: "trash" };
const WORD_TYPE = Object.fromEntries(Object.entries(TYPE_WORD).map(([t, w]) => [w, t]));
export const typeOf = f => TYPES.find(t => f?.types?.includes(t)) || null;
const SENDER_WORDS = { people: "someone you have written to", others: "in Others in Contacts", hidden: "hidden in Contacts", pinned: "a pinned contact", unknown: "new to Contacts" };
// An address field's operators me (to:me) and only (to:=me), in words.
const IS_ME = { from: ["it is your own mail", "it is not your own mail"], to: ["it is addressed to you", "it is not addressed to you"],
  cc: ["it copies you (Cc)", "it does not copy you (Cc)"], tocc: ["you are in its To or Cc", "you are not in its To or Cc"],
  recipient: ["you are one of its recipients", "you are not one of its recipients"], replyto: ["its Reply-To is you", "its Reply-To is not you"] };
const ONLY_ME = { to: ["you are its only To", "you are not its only To"], cc: ["you are its only Cc", "you are not its only Cc"],
  tocc: ["it is addressed only to you", "it is not addressed only to you"], recipient: ["you are its only recipient", "you are not its only recipient"] };

// ---------- small helpers ----------
const line = (s, max) => noBidi(String(s ?? "")).replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
const int = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt; };
const and = (xs, word = "and") => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${word} ${xs.at(-1)}`;
const article = w => /^[aeiou]/i.test(w) ? `an ${w}` : `a ${w}`;
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
// Base 32, so every random byte maps to a digit with equal chance.
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "r-" + [...bytes].map(b => (b % 32).toString(32)).join("");
}
// A local calendar day, YYYY-MM-DD.
export const ymd = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const midnight = (day, plus = 0) => { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d + plus).getTime(); };
// When a message arrived, in ms: the row's date, which both adapters give as epoch seconds.
export const arrivedAt = m => Number(m?.headers?.date || 0) * 1000;

// ---------- the text form: reading ----------
// The fields the language knows; status, dates, ages, sizes and has:attachment are written with
// words of their own (is:, after:, older:, larger:, has:).
const WORDS = new Set(RULE_FIELDS);

// The index just past the closing quote of the quoted value opening at j.
function closeQuote(s, j, errors) {
  for (let k = j + 1; k < s.length; k++) {
    if (s[k] === "\\") { k++; continue; }
    if (s[k] === '"') return k + 1;
  }
  errors.push({ at: j, end: s.length, text: "a quote is not closed" });
  return s.length;
}
// The value reader query.js calls for this language: a /pattern/, a {list}, a quoted value or a
// word, with the mark = or @ before it; a backslash takes the next character as it is.
function reader(errors) {
  return (s, i) => {
    let j = i;
    if (s[i] === "/") {
      for (j = i + 1; j < s.length && s[j] !== "/"; j++) if (s[j] === "\\") j++;
      if (j >= s.length) { errors.push({ at: i, end: s.length, text: "a pattern is not closed with /" }); j = s.length; }
      else for (j++; j < s.length && /[a-z]/i.test(s[j]); j++);
    } else if (s[i] === "{") {
      for (j = i + 1; j < s.length && s[j] !== "}";) {
        if (s[j] === "\\") j += 2; else if (s[j] === '"') j = closeQuote(s, j, errors); else j++;
      }
      if (j >= s.length) { errors.push({ at: i, end: s.length, text: "a list is not closed with }" }); j = s.length; } else j++;
    } else {
      if (/[=@]/.test(s[j]) && s[j + 1] === '"') j++;
      if (s[j] === '"') j = closeQuote(s, j, errors);
      else while (j < s.length && !/[\s()"]/.test(s[j])) j += s[j] === "\\" ? 2 : 1;
    }
    j = Math.min(j, s.length);
    const raw = s.slice(i, j);
    // a value of nothing but quotes and parentheses ("", "(") the search would drop, widening the rule
    if (raw && !clean(raw)) errors.push({ at: i, end: j, text: "a value is empty" });
    return { value: raw, quoted: /^["/{]|^[=@]"/.test(raw), end: j, term: { raw, at: i, end: j } };
  };
}
// and, or and not are operators in any case here; quoted, they are words. size: is how other mail
// apps write a size, and me: a likely guess at mail to the user; no field is near enough to either
// to be offered for it.
const langFor = errors => ({ fields: WORDS, named: new Set(["header"]), value: reader(errors), ops: w => /^(and|or|not)$/i.test(w) ? w.toUpperCase() : null,
  hints: { size: "for size, write larger:2MB or smaller:100KB", me: "for mail to you alone, write tocc:=me; for mail to you, to:me" }, say: (at, end, text) => errors.push({ at, end, text }) });

// The characters of a written value, each with whether it was taken as it is (a backslash before
// it): a quoted value without its quotes, or a word.
function chars(s) {
  const out = [];
  const quoted = s.startsWith('"'), body = quoted ? s.slice(1, s.endsWith('"') && s.length > 1 ? -1 : s.length) : s;
  for (let k = 0; k < body.length; k++) {
    if (body[k] === "\\" && k + 1 < body.length) { out.push([body[++k], true]); continue; }
    out.push([body[k], false]);
  }
  return out;
}
const textOf = cs => cs.map(c => c[0]).join("");
// A glob as stored, from its characters ({ c, wild }): * is any run of characters, \* a star and
// \\ a backslash.
const globText = units => units.map(u => u.wild ? "*" : /[*\\]/.test(u.c) ? "\\" + u.c : u.c).join("");
// What a value with wildcards says, in the plainest operator the field takes: x* starts with x, *x
// ends with it, *x* holds it, and * alone is the field being there. Null for any other pattern.
function starOp(units, ops) {
  let a = 0, b = units.length;
  while (a < b && units[a].wild) a++;
  while (b > a && units[b - 1].wild) b--;
  const inner = units.slice(a, b), lead = a > 0, trail = b < units.length;
  if (!inner.length) return ops.includes("exists") ? { op: "exists" } : null;
  if (inner.some(u => u.wild)) return null;
  const op = lead && trail ? "has" : lead ? "ends" : trail ? "starts" : "is";
  return ops.includes(op) ? { op, v: inner.map(u => u.c).join("") } : null;
}
// A pattern's source with \/ written as / (the same expression), as the text form writes it back.
function canonPattern(body) {
  let p = "";
  for (let k = 0; k < body.length; k++) {
    if (body[k] === "\\" && body[k + 1] === "/") { p += "/"; k++; }
    else if (body[k] === "\\") { p += body.slice(k, k + 2); k++; }
    else p += body[k];
  }
  return p;
}
function listItems(raw, errors, at) {
  const inner = raw.slice(1, raw.endsWith("}") ? -1 : raw.length), out = [];
  for (let k = 0; k < inner.length;) {
    if (/[\s,]/.test(inner[k])) { k++; continue; }
    let j = k;
    if (inner[k] === '"') j = closeQuote(inner, k, errors);
    else while (j < inner.length && !/[\s,"]/.test(inner[j])) j += inner[j] === "\\" ? 2 : 1;
    const item = textOf(chars(inner.slice(k, j))).trim();
    if (item) out.push(item);
    k = Math.max(j, k + 1);
  }
  if (!out.length) errors.push({ at, end: at + raw.length, text: "a list names nothing" });
  return out;
}
// The operator and value of a text or address field's written value: a whole address in an
// address field is that address, and me (unquoted) is the user.
function valueOf(raw, F, errors, at, end) {
  const address = F.kind === "address";
  if (raw.startsWith("/")) {
    const close = raw.lastIndexOf("/");
    const body = close > 0 ? raw.slice(1, close) : raw.slice(1), flags = close > 0 ? raw.slice(close + 1) : "";
    if (/[^i]/.test(flags)) errors.push({ at, end, text: `/${body}/${flags}: only the flag i (any case) is known` });
    return { op: "re", v: { p: canonPattern(body), i: flags.includes("i") } };
  }
  if (raw.startsWith("{")) return { op: "in", v: listItems(raw, errors, at) };
  let s = raw, mark = "";
  if (/^[=@]/.test(s)) { mark = s[0]; s = s.slice(1); }
  const cs = chars(s), text = textOf(cs);
  if (cs.some(([c, kept]) => c === "*" && !kept)) {
    let units = cs.map(([c, kept]) => ({ c, wild: c === "*" && !kept }));
    if (mark === "@") units = [...(address ? [{ c: "*", wild: true }] : []), { c: "@", wild: false }, ...units];
    const plain = starOp(units, F.ops);
    if (plain) return plain;
    if (units.every(u => u.wild)) errors.push({ at, end, text: "a * alone matches everything here; say what to look for" });
    return { op: "wild", v: globText(units) };
  }
  if (!text.trim()) { errors.push({ at, end, text: "a value is empty" }); return { op: "has", v: "" }; }
  if (mark === "@") return address ? { op: "domain", v: text.toLowerCase() } : { op: "has", v: "@" + text };
  const me = address && !s.startsWith('"') && /^me$/i.test(text);
  // =me: the field names the user alone; a field of one address (From, Reply-To) is the user then
  if (mark === "=") return me ? { op: F.ops.includes("only") ? "only" : "me" } : { op: "is", v: text };
  if (me) return { op: "me" };
  if (address && EMAIL.test(text)) return { op: "is", v: text };
  return { op: "has", v: text };
}
const BYTES = { b: 1, k: 1024, kb: 1024, m: 1048576, mb: 1048576, g: 1073741824, gb: 1073741824 };
// A term of the parsed query as a condition.
function condOf(t, errors) {
  const raw = t.raw ?? t.value, at = t.at ?? 0, end = t.end ?? at + raw.length, lower = raw.toLowerCase();
  const bad = text => { errors.push({ at, end, text }); return null; };
  if (t.other) return bad(`${t.other}: is not a field of the search`);
  switch (t.field) {
    case "has": return /^attachments?$/.test(lower) ? { f: "attachment", op: "exists" } : bad(`has:${raw} is not a condition; has:attachment is`);
    case "is": {
      const v = lower === "flagged" ? "starred" : lower;
      return VALUES.status.includes(v) ? { f: "status", op: "is", v } : bad(`is:${raw} is not a condition; is:unread, is:read and is:starred are`);
    }
    case "older": case "newer": {
      const m = lower.match(/^(\d{1,5})([hdwmy])$/);
      return m && Number(m[1]) > 0 ? { f: "age", op: t.field, v: { n: Number(m[1]), unit: m[2] } } : bad(`${t.field}:${raw} is not an age; write it as 30d (h, d, w, m or y)`);
    }
    case "after": case "before": {
      const d = isoDate(raw);
      return d ? { f: "date", op: t.field, v: d } : bad(`${t.field}:${raw} is not a date; write it as YYYY-MM-DD`);
    }
    case "larger": case "smaller": {
      const m = lower.match(/^(\d+(?:\.\d+)?)(b|kb?|mb?|gb?)?$/);
      if (!m) return bad(`${t.field}:${raw} is not a size; write it as ${t.field}:2MB (B, KB, MB or GB)`);
      return { f: "size", op: t.field === "larger" ? "gt" : "lt", v: Math.round(Number(m[1]) * BYTES[m[2] || "b"]) };
    }
    case "sender":
      return VALUES.sender.includes(lower) ? { f: "sender", op: "is", v: lower } : bad(`sender:${raw} is not known; sender: takes ${and(VALUES.sender, "or")}`);
    case "folder": {
      if (!raw.startsWith('"') && WORD_TYPE[lower]) return { f: "folder", op: "is", v: { type: WORD_TYPE[lower] } };
      const path = textOf(chars(raw)).trim();
      return path ? { f: "folder", op: "is", v: { path } } : bad("folder: names no folder");
    }
    case "header": if (!t.part) return bad("header: needs the header's name and a colon after it, as header:list-id:dev or header:x-spam-flag:*");
  }
  const f = t.field || "any", { op, v } = valueOf(raw, FIELDS[f], errors, at, end);
  if (!FIELDS[f].ops.includes(op)) return bad(`${t.field ? `${t.field}: ` : "A word alone "}cannot take "${OP_WORDS[op][0]}"`);
  const c = { f, op };
  if (f === "header") c.h = t.part;
  if (v !== undefined) c.v = v;
  return c;
}
// A node with its not turned round, its keys in the order normalize writes them, so two rules that
// say the same are stored alike.
function negate(n) {
  const not = !n.not;
  if (n.g) return not ? { g: n.g, not, kids: n.kids } : { g: n.g, kids: n.kids };
  const { f, op, not: _, ...rest } = n;
  return not ? { f, op, not, ...rest } : { f, op, ...rest };
}
function treeOf(ast, errors) {
  if (!ast) return null;
  if (ast.t === "term") return condOf(ast, errors);
  if (ast.t === "not") { const k = treeOf(ast.kid, errors); return k ? negate(k) : null; }
  return { g: ast.t === "and" ? "all" : "any", kids: ast.kids.map(k => treeOf(k, errors)).filter(Boolean) };
}
// A group of one stands for its condition, an empty one for nothing.
function tidy(n) {
  if (!n?.g) return n || null;
  const kids = n.kids.map(tidy).filter(Boolean);
  if (!kids.length) return null;
  if (kids.length === 1) return n.not ? negate(kids[0]) : kids[0];
  return n.not ? { g: n.g, not: true, kids } : { g: n.g, kids };
}
// The root is a group without not.
function rootOf(n) {
  n = tidy(n);
  if (!n) return null;
  return n.g && !n.not ? n : { g: "all", kids: [n] };
}
// Text in the rule language as a tree; error: { at, text } of the first thing that did not read.
export function parseText(text) {
  const errors = [], src = String(text ?? "");
  let ast;
  try { ast = parseQuery(src, langFor(errors)); }
  catch (e) { return { tree: null, error: { at: 0, end: src.length, text: e.message } }; }
  const tree = rootOf(treeOf(ast, errors));
  if (!tree && !errors.length && src.trim()) errors.push({ at: 0, end: src.length, text: "it names nothing to look for" });
  errors.sort((a, b) => a.at - b.at);
  return { tree, error: errors[0] || null };
}

// ---------- the text form: writing ----------
// A value written so it reads back as itself: as a word where it can be, else quoted; a star that
// is a wildcard (wild) stays a star, any other is written \*.
function encode(units) {
  const plain = units.map(u => u.c).join("");
  const bare = globText(units);
  if (plain && !/[\s()"{}:]/.test(plain) && !/^[=@/{-]/.test(plain) && !/^(and|or|not)$/i.test(plain)) return bare;
  return `"${units.map(u => u.wild ? "*" : /["\\*]/.test(u.c) ? "\\" + u.c : u.c).join("")}"`;
}
const lit = s => [...String(s)].map(c => ({ c, wild: false }));
function globUnits(g) {
  const out = [];
  for (let k = 0; k < g.length; k++) {
    if (g[k] === "\\" && k + 1 < g.length) out.push({ c: g[++k], wild: false });
    else out.push({ c: g[k], wild: g[k] === "*" });
  }
  return out;
}
const item = s => !s || /[\s,"{}()\\]/.test(s) ? `"${s.replace(/["\\]/g, "\\$&")}"` : s;
function slashed(p) {
  let out = "";
  for (let k = 0; k < p.length; k++) {
    if (p[k] === "\\") { out += p.slice(k, k + 2); k++; }
    else out += p[k] === "/" ? "\\/" : p[k];
  }
  return out;
}
const sizeText = v => v && v % 1048576 === 0 ? `${v / 1048576}MB` : v && v % 1024 === 0 ? `${v / 1024}KB` : `${v}B`;
const STAR = { c: "*", wild: true };
function valueText(c) {
  const address = FIELDS[c.f].kind === "address", v = String(c.v ?? "");
  switch (c.op) {
    case "exists": return "*";
    case "me": return "me";
    case "only": return "=me";
    case "re": return `/${slashed(c.v.p)}/${c.v.i ? "i" : ""}`;
    case "in": return `{${c.v.map(item).join(" ")}}`;
    case "wild": return encode(globUnits(v));
    case "is": return address && EMAIL.test(v) ? encode(lit(v)) : address && /^me$/i.test(v) ? `="${v}"` : "=" + encode(lit(v));
    case "starts": return encode([...lit(v), STAR]);
    case "ends": return encode([STAR, ...lit(v)]);
    case "domain": return "@" + encode(lit(v));
  }
  // what holds an address, or the word me, written so it is not read as that address or the user
  if (address && EMAIL.test(v)) return encode([STAR, ...lit(v), STAR]);
  if (address && /^me$/i.test(v)) return `"${v}"`;
  return encode(lit(v));
}
function termText(c) {
  switch (c.f) {
    case "status": return `is:${c.v}`;
    case "age": return `${c.op}:${c.v.n}${c.v.unit}`;
    case "date": return `${c.op}:${c.v}`;
    case "size": return `${c.op === "gt" ? "larger" : "smaller"}:${sizeText(c.v)}`;
    case "sender": return `${c.f}:${c.v}`;
    case "folder": {
      if (c.v?.type) return `folder:${TYPE_WORD[c.v.type]}`;
      const w = encode(lit(c.v?.path || ""));
      return `folder:${WORD_TYPE[(c.v?.path || "").toLowerCase()] && !w.startsWith('"') ? `"${w}"` : w}`;    // a folder of the user's named Spam
    }
    case "attachment": if (c.op === "exists") return "has:attachment"; break;
  }
  const name = c.f === "any" ? "" : c.f === "header" ? `header:${c.h}:` : `${c.f}:`;
  return name + valueText(c);
}
export function printText(tree) {
  if (!tree) return "";
  const node = (n, top) => {
    if (!n.g) return (n.not ? "-" : "") + termText(n);
    const s = n.kids.map(k => node(k, false)).join(n.g === "all" ? " " : " OR ");
    return top && !n.not ? s : `${n.not ? "-" : ""}(${s})`;
  };
  return node(tree, true);
}

// ---------- checking a rule ----------
// The folder a reference names: within the account by its id, then its type, then its path; from
// another account (a file made there) by type and path only, as ids do not carry across. An id of a
// linked account's folder names none.
export function resolve(ref, folders, { sameAccount = true } = {}) {
  if (!ref || !folders) return null;
  if (sameAccount && ref.id != null) {
    const f = folders.find(x => x.id === String(ref.id)); if (f) return f;
    // a folder of a linked account, whose folders the rules are not given (folders.linked: their
    // ids): it is not taken for the primary account's folder of the same kind or name
    if (folders.linked?.has(String(ref.id))) return null;
  }
  if (ref.type) { const f = folders.find(x => x.types?.includes(ref.type)); if (f) return f; }
  if (ref.path) { const p = ref.path.toLowerCase(); const f = folders.find(x => x.name.toLowerCase() === p); if (f) return f; }
  return null;
}
// A folder reference as stored: { id, path, type }, its path brought up to date. A word of the
// text form (inbox, spam) or a folder's full name stands for one.
function folderRef(x, opts, say) {
  if (typeof x === "string") x = WORD_TYPE[x.trim().toLowerCase()] ? { type: WORD_TYPE[x.trim().toLowerCase()] } : { path: x };
  if (!x || typeof x !== "object") return null;
  const ref = { id: x.id != null && x.id !== "" ? String(x.id).slice(0, 64) : null, path: line(x.path, 300), type: TYPES.includes(x.type) ? x.type : null };
  if (!ref.id && !ref.path && !ref.type) return null;
  if (!opts.folders) return ref;
  const f = resolve(ref, opts.folders, opts);
  // an id from another account would name another folder here, so it is not kept
  if (!f) {
    const name = ref.path || TYPE_WORD[ref.type] || ref.id;
    say(opts.sameAccount && opts.folders.linked?.has(ref.id) ? `The folder "${name}" is in a mailbox you added to this one, whose mail the rules leave alone: choose another` : `The folder "${name}" is gone: choose another`);
    return opts.sameAccount ? ref : { ...ref, id: null };
  }
  return { id: f.id, path: f.name, type: typeOf(f) };
}
const refKey = r => r.id ?? (r.type || r.path.toLowerCase());
const folderRefs = (xs, opts, say) => (Array.isArray(xs) ? xs : xs ? [xs] : []).slice(0, MAX.folders).map(x => folderRef(x, opts, say)).filter(Boolean)
  .filter((r, i, all) => all.findIndex(x => refKey(x) === refKey(r)) === i);
// An address as a rule takes one: "name@x.com" or "Name <name@x.com>", lowercased.
function emailOf(s) {
  const m = String(s ?? "").match(/<([^<>]+)>\s*$/), e = (m ? m[1] : String(s ?? "")).trim().toLowerCase();
  return EMAIL.test(e) ? e : "";
}

// A condition checked: its value made what its field takes, or the problem said.
function cond(c, opts, say, count) {
  if (++count.n > MAX.conds) { if (count.n === MAX.conds + 1) say(`A rule holds at most ${MAX.conds} conditions`); return null; }
  // a condition kept as { f: "me", v: "only" } (mail to the user alone) is To or Cc only the user
  if (c?.f === "me" && c.v === "only") c = { f: "tocc", op: "only", not: c.not };
  const F = Object.hasOwn(FIELDS, c?.f) ? FIELDS[c.f] : null;
  if (!F) { say(`"${line(c?.f, 40)}" is not something a condition looks at`); return null; }
  // what is not known is said, not read as something else, which could widen the rule
  if (c.op != null && !F.ops.includes(c.op)) say(`"${line(c.op, 40)}" is not a way ${F.label} is compared`);
  const op = F.ops.includes(c.op) ? c.op : F.ops[0], out = { f: c.f, op };
  if (c.not === true) out.not = true;
  const give = text => say(`Give ${text} for ${F.label}`);
  const cut = (what, max) => say(`${F.label}: ${what} holds at most ${max.toLocaleString()} characters`);
  switch (F.kind) {
    case "address": case "text": {
      if (c.f === "header") {
        const h = String(c.h ?? "").trim().toLowerCase();
        if (!/^[a-z0-9-]{1,60}$/.test(h)) say("Give the header's name, such as List-Id");
        out.h = h.slice(0, 60);
      }
      if (op === "exists" || op === "me" || op === "only") break;
      if (op === "re") {
        const given = String(c.v?.p ?? (typeof c.v === "string" ? c.v : "")), p = canonPattern(given.slice(0, MAX.pattern)), i = !!c.v?.i;
        if (given.length > MAX.pattern) cut("a pattern", MAX.pattern);
        if (!p) give("a pattern");
        else { try { new RegExp(p, i ? "i" : ""); } catch (e) { say(`/${p}/ is not a pattern: ${e.message.replace(/^Invalid regular expression: /, "")}`); } }
        out.v = { p, i };
        break;
      }
      if (op === "in") {
        const all = (Array.isArray(c.v) ? c.v : String(c.v ?? "").split(/[,\n]/)).map(x => line(x, 300)).filter(Boolean), items = all.slice(0, MAX.items);
        if (!items.length) give("the values");
        if (all.length > MAX.items) say(`${F.label}: a list holds at most ${MAX.items} values`);
        out.v = items;
        break;
      }
      if (String(c.v ?? "").length > MAX.text) cut("a value", MAX.text);
      if (op === "wild") {
        // a pattern as the text form writes it: \* a star, \\ a backslash; without a wildcard it is
        // "is" where the field takes that, and one the text form says plainer (x*, *x, *x*, *) is that
        const units = globUnits(line(c.v, MAX.text)), plain = starOp(units, F.ops);
        if (!units.some(u => u.wild)) {
          if (F.ops.includes("is")) out.op = "is"; else say(`${F.label}: a pattern needs a * (any run of characters)`);
          out.v = units.map(u => u.c).join("");
        } else if (plain) {
          out.op = plain.op;
          if (plain.op === "exists") break;
          out.v = line(plain.v, MAX.text);
        } else if (units.every(u => u.wild)) { say(`${F.label}: a pattern of * alone matches everything; say what to look for`); out.v = "*"; }
        else out.v = globText(units);
      } else out.v = op === "domain" ? line(c.v, MAX.text).toLowerCase().replace(/^@/, "") : line(c.v, MAX.text);
      if (!out.v.replace(/["()\s]/g, "")) give("a value");
      break;
    }
    case "size": out.v = int(c.v, 0, 2 ** 40, -1); if (out.v < 0) { give("a size in bytes (up to 1 TB)"); out.v = 0; } break;
    case "age": {
      out.v = { n: int(c.v?.n, 1, 99999, 0), unit: Object.hasOwn(UNITS, c.v?.unit) ? c.v.unit : "" };
      if (!out.v.n || !out.v.unit) { give("an age (a number of hours, days, weeks, months or years)"); out.v = { n: out.v.n || 30, unit: out.v.unit || "d" }; }
      break;
    }
    case "date": { const d = isoDate(String(c.v ?? "")); if (!d) give("a date"); out.v = d || ymd(opts.now); break; }
    case "folder": { out.v = folderRef(c.v, opts, say) || { id: null, path: "", type: null }; if (!out.v.id && !out.v.path && !out.v.type) give("a folder"); break; }
    default: if (VALUES[F.kind].includes(c.v)) out.v = c.v; else { give(`one of ${and(VALUES[F.kind], "or")}`); out.v = VALUES[F.kind][0]; }
  }
  return out;
}
function conditions(x, where, opts, say, count) {
  if (x == null || x === "") return null;
  let tree = x;
  if (typeof x === "string") {
    const r = parseText(x);
    if (r.error) say(`${where === "if" ? "The conditions" : "The exceptions"} do not read: ${r.error.text}`);
    tree = r.tree;
    if (!tree) return null;
  }
  // what does not read is said, as a part left out would widen the rule
  const walk = (n, depth) => {
    if (!n || typeof n !== "object" || Array.isArray(n)) { say(`${where === "if" ? "The conditions hold" : "The exceptions hold"} something that is not a condition`); return null; }
    if (!n.g) return cond(n, opts, say, count);
    if (depth >= MAX.depth) { say(`Groups go at most ${MAX.depth} deep`); return null; }
    if (!Array.isArray(n.kids) || !n.kids.length) { say("A group holds no condition: add one or take the group out"); return null; }
    const g = { g: n.g === "any" ? "any" : "all", kids: n.kids.map(k => walk(k, depth + 1)).filter(Boolean) };
    if (n.not === true) g.not = true;
    return g;
  };
  return rootOf(walk(tree, 0));
}
function action(a, opts, say) {
  if (!a || typeof a !== "object" || !Object.hasOwn(ACTIONS, a.do)) { say(`"${line(a?.do, 40)}" is not an action`); return null; }
  const out = { do: a.do };
  switch (a.do) {
    case "move": case "label": {
      out.to = folderRef(a.to, opts, say);
      if (!out.to) say(a.do === "move" ? "Choose a folder to move to" : "Choose a label to add");
      else if (a.do === "move" && ["SENT", "DRAFT"].includes(out.to.type)) say("A rule cannot move mail into Sent or Drafts");
      // Inbox, Spam, Trash: where Archive, Delete and Mark as spam file mail, which a label would do around them
      else if (a.do === "label" && out.to.type) say("A label is one of your own: Inbox, Spam, Trash and the like are not labels");
      if (a.do === "label" && !opts.labels) say(`${opts.provider} has no labels: move the message instead`);
      break;
    }
    case "read": case "star": out.value = a.value !== false; break;
    case "forward": {
      const given = (Array.isArray(a.to) ? a.to : String(a.to ?? "").split(/[,;\n]/)).map(x => String(x).trim()).filter(Boolean).slice(0, MAX.to);
      out.to = [];
      for (const x of given) { const e = emailOf(x); if (e) { if (!out.to.includes(e)) out.to.push(e); } else say(`"${line(x, 60)}" is not an address`); }
      if (!given.length) say("Give the addresses to forward to");
      out.files = a.files !== false;
      // a note above the forwarded message, kept only when there is one
      { const note = String(a.text ?? "").replace(/\r\n?/g, "\n").slice(0, MAX.reply); if (note.trim()) out.text = note; }
      break;
    }
    case "reply": {
      out.text = String(a.text ?? "").replace(/\r\n?/g, "\n").slice(0, MAX.reply);
      if (!out.text.trim()) say("Write the reply's text");
      out.once = int(a.once, 1, 365, 4);
      break;
    }
  }
  return out;
}
// A rule made whole and safe from whatever shape it came in (the editor, a file, an assistant):
// unknown keys dropped, values made what they must be, folders resolved, and each thing that keeps
// it from running said in words. A rule with any of those is off: only a rule that can run is on.
// opts: { folders (the account's, to resolve against; none leaves references as they are),
// sameAccount, labels (the provider has labels), provider (its name), now }.
export function normalize(raw, given = {}) {
  const opts = { folders: null, sameAccount: true, labels: false, provider: "This mail service", now: Date.now(), ...given };
  const problems = [];
  const sayIn = where => text => { if (!problems.some(p => p.text === text)) problems.push({ where, text }); };
  raw = raw && typeof raw === "object" ? raw : {};
  const w = raw.when && typeof raw.when === "object" ? raw.when : {};
  const rule = {
    v: VERSION,
    id: typeof raw.id === "string" && /^r-[a-z0-9]{4,24}$/.test(raw.id) ? raw.id : newId(),
    name: line(raw.name, MAX.name) || "New rule",
    on: raw.on !== false,
    // arrive: its folders, whose new mail it acts on unless manual (only when run, as one with
    // no folder always is)
    when: { arrive: folderRefs(w.arrive, opts, sayIn("when")) },
    if: null, unless: null, then: [],
    stop: raw.stop === true,
    made: Number(raw.made) || opts.now,
    changed: Number(raw.changed) || opts.now,
  };
  // the editor shows its conditions as text (Advanced), not as rows (Simple)
  if (raw.advanced === true) rule.advanced = true;
  if (w.manual === true || !rule.when.arrive.length) rule.when.manual = true;
  const count = { n: 0 };
  rule.if = conditions(raw.if, "if", opts, sayIn("if"), count);
  rule.unless = conditions(raw.unless, "unless", opts, sayIn("unless"), count);
  for (const a of (Array.isArray(raw.then) ? raw.then : []).slice(0, MAX.actions)) { const n = action(a, opts, sayIn("then")); if (n) rule.then.push(n); }
  // a rule says which messages it acts on: one for all of them names a condition they all meet
  if (!rule.if && !problems.some(p => p.where === "if")) sayIn("if")("Say which messages it acts on: add a condition");
  const then = sayIn("then");
  if (!rule.then.length) then("Say what the rule does: add an action");
  if (rule.then.filter(a => ACTIONS[a.do].moves).length > 1) then("Two actions file the message (move, archive, delete, spam): keep one");
  if (mailsOut(rule) && rule.when.arrive.some(r => r.type === "SENT")) sayIn("when")("A rule on Sent cannot forward or reply: all its mail is yours");
  if (problems.length) rule.on = false;
  return { rule, problems };
}

// ---------- matching ----------
// Text is compared folded: in any case, and with the letters Unicode keeps for other styles
// (mathematical bold or italic, fullwidth, circled, ligatures) read as the plain ones (NFKC), since
// spam dresses words up in them to pass filters. A regular expression reads the text as it is.
const fold = s => noBidi(s).normalize("NFKC").toLowerCase();
const patterns = new Map();
function pattern(source, flags) {
  const key = flags + "/" + source;
  if (!patterns.has(key)) {
    let re = null;
    try { re = new RegExp(source, flags); } catch { /* checked by normalize: such a rule never runs */ }
    if (patterns.size > 500) patterns.clear();
    patterns.set(key, re);
  }
  return patterns.get(key);
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// A wildcard pattern, folded as the text it is tested on: each run of characters between the
// wildcards as one, so that a letter and an accent written apart compose as they do in the text.
function globRe(g) {
  const parts = [];
  let run = "";
  for (const u of globUnits(g)) {
    if (!u.wild) run += u.c;
    else { parts.push(escapeRe(fold(run)), ".*"); run = ""; }
  }
  parts.push(escapeRe(fold(run)));
  return pattern("^" + parts.join("") + "$", "is");
}
// Whether a value (a string) passes a text condition's operator, before its not.
const TEXT_MAX = 200 * 1024;
function textTest(c, s) {
  s = String(s).slice(0, TEXT_MAX);
  const t = fold(s);
  switch (c.op) {
    case "has": return t.includes(fold(c.v));
    case "is": return t.trim() === fold(c.v).trim();
    case "starts": return t.startsWith(fold(c.v));
    case "ends": return t.trimEnd().endsWith(fold(c.v));
    case "wild": return !!globRe(c.v)?.test(t);
    case "re": return !!pattern(c.v.p, c.v.i ? "i" : "")?.test(noBidi(s));
    case "in": return c.v.some(x => t.includes(fold(x)));
    case "exists": return !!t.trim();
  }
  return false;
}
const domainOf = email => fold(email).split("@").pop();
// An "is" given a whole address is held to the address alone: the display name is the sender's
// to write, so one that reads as the address must not pass for it.
function addressTest(c, a) {
  const email = fold(a.email || ""), name = a.name || "";
  switch (c.op) {
    case "domain": { const d = domainOf(email), v = fold(c.v); return d === v || d.endsWith("." + v); }
    case "is": { const v = fold(c.v).trim(); return email === v || (!EMAIL.test(v) && fold(name).trim() === v); }
    case "re": return textTest(c, name ? `${name} <${a.email}>` : a.email || "");
    case "in": return c.v.some(x => {
      const v = fold(x).trim();
      if (v.startsWith("@")) { const d = domainOf(email), w = v.slice(1); return d === w || d.endsWith("." + w); }
      return v.includes("@") ? email === v : email.includes(v) || fold(name).includes(v);
    });
  }
  return textTest(c, a.email || "") || (!!name && textTest(c, name));
}
function addresses(f, h) {
  switch (f) {
    case "from": return h.from || [];
    case "to": return h.to || [];
    case "cc": return h.cc || [];
    case "tocc": return [...(h.to || []), ...(h.cc || [])];
    case "recipient": return [...(h.to || []), ...(h.cc || []), ...(h.bcc || [])];
    case "replyto": return h.replyTo || [];
  }
  return [];
}
const headerValues = (headers, name) => [].concat(headers?.[name] ?? []).map(String);
const files = m => (m.attachments || []).filter(a => a.disposition !== "inline");
// A message's files: its row's, or, for a row that does not list them (Gmail's, read with its
// headers alone), those read for it (have.files); null while they are still to be read.
const filesOf = (m, have, need) => Array.isArray(m.attachments) ? files(m) : need("files") ? null : (have.files || []).filter(a => a.disposition !== "inline");
// What the row holds of a message's words, for a condition on Anywhere: the text is read only when
// none of this has them.
function rowWords(m) {
  const h = m.headers || {}, out = [h.subject || "", m.snippet || ""];
  for (const a of [...(h.from || []), ...(h.to || []), ...(h.cc || [])]) out.push(a.name || "", a.email || "");
  for (const a of m.attachments || []) if (a.filename) out.push(a.filename);
  return out;
}
const anyOf = (c, values) => values.some(v => textTest(c, v));
// A condition's verdict before its not: true, false, or null when it needs what is not had yet
// (then the cost is added to pending). have: { local, headers, files, body }, each undefined until loaded.
function condVerdict(c, m, have, ctx, pending) {
  const need = k => { if (have[k] === undefined) { pending.add(k); return true; } return false; };
  const h = m.headers || {};
  switch (FIELDS[c.f].kind) {
    case "address": {
      const list = addresses(c.f, h), mine = a => !!ctx.me?.has(fold(a.email || ""));
      if (c.op === "me") return list.some(mine);
      if (c.op === "only") return list.length > 0 && list.every(mine);
      return c.op === "exists" ? list.length > 0 : list.some(a => addressTest(c, a));
    }
    case "size": return c.op === "gt" ? Number(m.size || 0) > c.v : Number(m.size || 0) < c.v;
    case "age": { const age = (ctx.now ?? Date.now()) - arrivedAt(m), span = c.v.n * UNITS[c.v.unit]; return c.op === "older" ? age > span : age < span; }
    case "date": { const t = arrivedAt(m), day = midnight(c.v); return c.op === "before" ? t < day : t >= day; }
    case "status": return c.v === "starred" ? !!m.flags?.flagged : c.v === "read" ? !!m.flags?.read : !m.flags?.read;
    case "sender": {
      if (need("local")) return null;
      const who = have.local?.sender;
      if (c.v === "unknown") return !who;
      if (c.v === "pinned") return !!who?.pinned;
      return who?.pile === c.v;
    }
    case "folder": return !!c.v?.id && (m.folder?.id === c.v.id || !!m.labelIds?.includes(c.v.id));
  }
  switch (c.f) {
    case "subject": return c.op === "exists" ? !!(h.subject || "").trim() : textTest(c, h.subject || "");
    case "attachment": { const fl = filesOf(m, have, need); if (!fl) return null; return c.op === "exists" ? fl.length > 0 : anyOf(c, fl.map(a => a.filename || "")); }
    case "filetype": { const fl = filesOf(m, have, need); if (!fl) return null; return anyOf(c, fl.flatMap(a => [`${a.type || ""}/${a.subtype || ""}`, (a.filename || "").split(".").slice(1).pop() || ""]).filter(x => x && x !== "/")); }
    case "header": { if (need("headers")) return null; const vs = headerValues(have.headers, c.h); return c.op === "exists" ? vs.length > 0 : anyOf(c, vs); }
    case "list": {
      if (need("headers")) return null;
      const vs = headerValues(have.headers, "list-id");
      return c.op === "exists" ? vs.length > 0 || headerValues(have.headers, "list-unsubscribe").length > 0 : anyOf(c, vs);
    }
    case "text": if (need("body")) return null; return textTest(c, have.body || "");
    case "any": {
      if (anyOf(c, rowWords(m))) return true;
      if (need("body")) return null;
      return textTest(c, have.body || "");
    }
  }
  return false;
}
// A tree's verdict: true, false, or null while it depends on what is not had yet.
export function evaluate(n, m, have, ctx, pending = new Set()) {
  let r;
  if (n.g) {
    let unknown = false;
    r = n.g === "all";
    for (const k of n.kids) {
      const v = evaluate(k, m, have, ctx, pending);
      if (v === null) { unknown = true; continue; }
      if (n.g === "all" && !v) { r = false; unknown = false; break; }
      if (n.g === "any" && v) { r = true; unknown = false; break; }
    }
    if (unknown) r = null;
  } else r = condVerdict(n, m, have, ctx, pending);
  return r === null ? null : (n.not ? !r : r);
}
// If and not Except if, as one tree; null for a rule with no condition (which does not run).
function whole(rule) {
  const kids = [];
  if (rule.if) kids.push(rule.if);
  if (rule.unless) kids.push({ ...rule.unless, not: !rule.unless.not });
  return kids.length ? { g: "all", kids } : null;
}
// What a match costs beyond the row: the editor says so, and the runner caps it.
export function needs(rule) {
  const out = new Set();
  const walk = n => { if (!n) return; if (n.g) { n.kids.forEach(walk); return; } const c = FIELDS[n.f]?.cost; if (c) out.add(c); };
  walk(rule.if); walk(rule.unless);
  return out;
}
// Whether a rule that watches for new mail asks for older mail than new mail can be (span: how far
// back new mail is looked for): a condition it cannot do without wants mail older than that, or
// that arrived before then. The editor says so, for it to be one run only when asked.
export function onlyOld(rule, span, now = Date.now()) {
  if (!watches(rule)) return false;
  const need = rule.if?.g === "all" ? [...rule.if.kids] : [];
  // not (a or b) needs not a and not b; not a alone needs not a
  if (rule.unless && (rule.unless.g === "any" || rule.unless.kids.length === 1)) need.push(...rule.unless.kids.map(negate));
  return need.some(c => c.f === "age" ? (c.op === "older") !== !!c.not && c.v.n * UNITS[c.v.unit] >= span
    : c.f === "date" && (c.op === "before") !== !!c.not && midnight(c.v) <= now - span);
}
// The headers a row brings (Gmail's rows carry them all), as the headers a match reads.
const rowHeaders = m => m.headers?.all || undefined;
// Whether a message matches a rule. ctx: { now, me (the user's addresses, lowercased), load(cost, m) }:
// load answers what a cost class names (local: { sender: { pile, pinned } | null }, headers: a map
// of lowercased names to values, body: the text) and throws when it cannot, which leaves the
// message unchecked. Only what the verdict depends on is loaded, cheapest first.
export async function match(rule, m, ctx) {
  const tree = whole(rule);
  if (!tree) return true;
  const have = { headers: rowHeaders(m) };
  for (let i = 0; i <= COSTS.length; i++) {
    const pending = new Set(), r = evaluate(tree, m, have, ctx, pending);
    if (r !== null) return r;
    const cost = COSTS.find(k => pending.has(k));
    if (!cost) return false;
    have[cost] = (await ctx.load(cost, m)) ?? null;
  }
  return false;
}

// What a run does to each message, rules taken in order, the higher rule winning: the first action
// that files the message (move, archive, delete, spam) decides where it goes, and the first that
// marks it read or unread, or stars or unstars it, decides that; a later one that would do
// otherwise is noted as left; labels add up; forwards and replies are gathered; stop ends the
// message's run. A message whose match could not be made (a loader threw) is skipped
// whole, so no rule acts on it in part. Answers { items, skipped }, items for the messages some
// rule matched: { m, hits (rules), dest: { rule, a }, read, star: { rule, value }, labels, mails,
// notify, left }.
export async function plan(rules, msgs, ctx) {
  const items = [], skipped = [];
  for (const m of msgs) {
    if (ctx.stopped?.()) break;
    const it = { m, hits: [], dest: null, read: null, star: null, labels: [], mails: [], notify: [], left: [] };
    let failed = null;
    for (const rule of rules) {
      let hit;
      try { hit = await match(rule, m, ctx); } catch (e) { failed = { m, rule, why: e?.message || String(e), error: e }; break; }
      if (!hit) continue;
      it.hits.push(rule);
      for (const a of rule.then) {
        if (ACTIONS[a.do].moves) { if (it.dest) it.left.push({ rule, a, why: `already filed by "${it.dest.rule.name}"` }); else it.dest = { rule, a }; }
        else if (a.do === "read" || a.do === "star") {
          const had = it[a.do];
          if (!had) it[a.do] = { rule, value: a.value };
          else if (had.value !== a.value) it.left.push({ rule, a, why: `already ${a.do === "read" ? (had.value ? "marked read" : "marked unread") : (had.value ? "starred" : "unstarred")} by "${had.rule.name}"` });
        }
        else if (a.do === "label") it.labels.push({ rule, a });
        else if (ACTIONS[a.do].mails) it.mails.push({ rule, a });
        else if (a.do === "notify") it.notify.push(rule);
      }
      if (rule.stop) break;
    }
    if (failed) skipped.push(failed);
    else if (it.hits.length) items.push(it);
  }
  return { items, skipped };
}

// The part of a rule a provider's search can narrow a scan with: its root's own conditions on the
// date and the flags, which every message that matches also meets (dates widened by two days, as
// the providers count days in a time zone of their own). Null when nothing can narrow it.
export function prefilter(rule, now = Date.now()) {
  const root = rule.if;
  if (!root || (root.g === "any" && root.kids.length > 1)) return null;
  const terms = [], term = (field, value) => terms.push({ t: "term", field, value, phrase: false });
  for (const c of root.kids) {
    if (c.g || c.not) continue;
    const wider = c.op === "older" || c.op === "before" ? 2 : -2;
    if (c.f === "age") term(c.op === "older" ? "before" : "after", ymd(midnight(ymd(now - c.v.n * UNITS[c.v.unit]), wider)));
    else if (c.f === "date") term(c.op, ymd(midnight(c.v, wider)));
    else if (c.f === "status") term("is", c.v);
  }
  return !terms.length ? null : terms.length === 1 ? terms[0] : { t: "and", kids: terms };
}

// ---------- what a rule may answer, and forward ----------
const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?|notifications?|alerts?|news(letter)?)([+._-]|$)/i;
const senderOf = m => fold(m.headers?.from?.[0]?.email || "");
// A delivery notice (multipart/report), by the row's type or, for a row without one, the header.
const report = (m, headers) => [m.headers?.mimeType || "", ...headerValues(headers, "content-type")].some(v => /^\s*multipart\/report/i.test(v));
// Why a rule does not reply to a message ("" when it may): not to mail of the user's own, nor to
// mail no person sent (lists, bulk, automatic replies, addresses that take no answer, delivery
// notices), which would answer a machine or start a loop. headers: the message's.
export function automated(m, headers, me) {
  const from = senderOf(m), h = name => headerValues(headers, name);
  if (!from) return "it names no sender";
  if (me?.has(from)) return "it is your own mail";
  if (h("list-id").length || h("list-unsubscribe").length) return "it came from a mailing list";
  if (h("precedence").some(v => /bulk|list|junk/i.test(v))) return "it is bulk mail";
  if (h("auto-submitted").some(v => !/^\s*no\b/i.test(v)) || h("x-autoreply").length || h("x-autorespond").length) return "it was sent automatically";
  if (report(m, headers)) return "it is a delivery notice";
  if (NO_REPLY.test(from.split("@")[0])) return "its sender takes no replies";
  return "";
}
// Why a rule does not forward a message ("" when it may). Lists and notifications may go on to an
// address of the user's choosing; what could loop may not: the user's own mail, mail from the
// address it would go to, mail sent by itself (Auto-Submitted, which a rule's own forwards and
// replies carry, so that two accounts forwarding to each other stop at once) and delivery notices.
export function forwardBlocked(m, headers, me, to) {
  const from = senderOf(m), h = name => headerValues(headers, name);
  if (from && me?.has(from)) return "it is your own mail";
  if (from && to.includes(from)) return "it came from the address it would go to";
  if (h("auto-submitted").some(v => !/^\s*no\b/i.test(v)) || h("x-autoreply").length || h("x-autorespond").length) return "it was sent automatically";
  if (/^(mailer-daemon|postmaster)$/i.test(from.split("@")[0]) || report(m, headers)) return "it is a delivery notice";
  return "";
}

// ---------- in words ----------
// name(ref): what the user calls a folder reference.
const refName = ref => ref ? (ref.path || (ref.type ? TYPE_WORD[ref.type].replace(/^./, c => c.toUpperCase()) : "a folder")) : "a folder you choose";
const sizeWords = v => v >= 1048576 ? `${+(v / 1048576).toFixed(1)} MB` : v >= 1024 ? `${+(v / 1024).toFixed(1)} KB` : plural(v, "byte");
const quoted = v => `"${v}"`;
function condWords(c, name) {
  const not = !!c.not, F = FIELDS[c.f];
  switch (F.kind) {
    case "status": return `it is ${not ? "not " : ""}${c.v}`;
    case "size": return `it is ${not ? "not " : ""}${c.op === "gt" ? "larger" : "smaller"} than ${sizeWords(c.v)}`;
    case "age": return `it is ${not ? "not " : ""}${c.op === "older" ? "older" : "newer"} than ${plural(c.v.n, UNIT_WORDS[c.v.unit])}`;
    case "date": return `it arrived ${not ? "not " : ""}${c.op === "before" ? "before" : "on or after"} ${c.v}`;
    case "sender": return `the sender is ${not ? "not " : ""}${SENDER_WORDS[c.v]}`;
    case "folder": return `it is ${not ? "not " : ""}in ${name(c.v)}`;
  }
  const noun = c.f === "header" ? `the ${c.h || "named"} header` : F.noun;
  if (c.op === "me") return IS_ME[c.f][not ? 1 : 0];
  if (c.op === "only") return ONLY_ME[c.f][not ? 1 : 0];
  if (c.op === "exists") {
    if (c.f === "attachment") return not ? "it has no attachment" : "it has an attachment";
    if (c.f === "list") return `it is ${not ? "not " : ""}from a mailing list`;
    const what = c.f === "header" ? `${c.h} header` : F.exists;
    return not ? `there is no ${what}` : `there is ${article(what)}`;
  }
  if (c.f === "from" && ["is", "domain", "in"].includes(c.op)) {
    const who = c.op === "is" ? c.v : c.op === "domain" ? `anyone at ${c.v}` : `any of ${and(c.v, "or")}`;
    return `it is ${not ? "not " : ""}from ${who}`;
  }
  if (c.f === "any" && c.op === "has") return not ? `it does not mention ${quoted(c.v)}` : `it mentions ${quoted(c.v)}`;
  const verb = {
    has: [`has ${quoted(c.v)}`, `does not have ${quoted(c.v)}`],
    is: [`is ${quoted(c.v)}`, `is not ${quoted(c.v)}`],
    starts: [`starts with ${quoted(c.v)}`, `does not start with ${quoted(c.v)}`],
    ends: [`ends with ${quoted(c.v)}`, `does not end with ${quoted(c.v)}`],
    wild: [`matches ${quoted(c.v)}`, `does not match ${quoted(c.v)}`],
    re: () => [`matches /${c.v.p}/${c.v.i ? "i" : ""}`, `does not match /${c.v.p}/${c.v.i ? "i" : ""}`],
    in: () => [`has any of ${and(c.v.map(quoted), "or")}`, `has none of ${and(c.v.map(quoted), "or")}`],
    domain: [`is at ${c.v}`, `is not at ${c.v}`],
  }[c.op];
  return `${noun} ${(typeof verb === "function" ? verb() : verb)[not ? 1 : 0]}`;
}
function treeWords(n, name, top = true) {
  if (!n.g) return condWords(n, name);
  const s = n.kids.map(k => treeWords(k, name, false)).join(n.g === "all" ? " and " : " or ");
  if (n.not) return `not (${s})`;
  return top ? s : `(${s})`;
}
function actWords(a, name) {
  switch (a.do) {
    case "move": return `move it to ${name(a.to)}`;
    case "label": return `label it ${name(a.to)}`;
    case "archive": return "archive it";
    case "delete": return "delete it (to Trash)";
    case "spam": return "mark it as spam";
    case "read": return a.value ? "mark it read" : "mark it unread";
    case "star": return a.value ? "star it" : "unstar it";
    case "forward": return `forward it to ${and(a.to) || "addresses you give"}${a.files ? "" : " without its attachments"}${a.text ? " with a note" : ""}`;
    case "reply": return `reply with your text, at most once every ${plural(a.once, "day")} to each sender`;
    case "notify": return "notify you";
  }
  return "";
}
const whenWords = (rule, name) => watches(rule) ? `When new mail arrives in ${and(rule.when.arrive.map(name))}`
  : rule.when.arrive.length ? `When you run it on ${and(rule.when.arrive.map(name))}` : "When you run it";
// The rule in a sentence, as the editor shows it above the rule: "When new mail arrives in Inbox,
// if it is from anyone at github.com, move it to GitHub and mark it read." opts.name(ref) names a
// folder (the folder pane's name); plain text, which the page escapes.
export function sentence(rule, { name = refName } = {}) {
  const acts = rule.then.map(a => actWords(a, name));
  const s = `${whenWords(rule, name)}, ${rule.if ? `if ${treeWords(rule.if, name)}` : "with no condition yet"}${rule.unless ? `, unless ${treeWords(rule.unless, name)}` : ""}, ${acts.length ? and(acts) : "do nothing yet"}.`;
  return rule.stop ? `${s} The rules below do not run on it.` : s;
}
// Whether Simple's rows show a part of a rule: one list of conditions, all or any of them.
export const flat = tree => !tree || tree.kids.every(k => !k.g);
// A part of a rule as an indented outline in words: lines { depth, text }, a group's line saying how
// its conditions combine. A root of one condition is that condition.
const GROUP_WORDS = { all: ["All of these:", "Not all of these:"], any: ["Any of these:", "None of these:"] };
export function outline(tree, { name = refName } = {}) {
  const out = [];
  const walk = (n, depth) => {
    if (!n.g) { out.push({ depth, text: condWords(n, name) }); return; }
    out.push({ depth, text: GROUP_WORDS[n.g][n.not ? 1 : 0] });
    for (const k of n.kids) walk(k, depth + 1);
  };
  if (tree) walk(tree.kids.length === 1 ? tree.kids[0] : tree, 0);
  return out;
}

// The language described: sections of rows { write: examples, means (`x` is code), search: the
// search box takes it too }, and notes for each place. The help draws it, and an assistant reads it.
export const GUIDE = {
  sections: [
    { title: "Combining", rows: [
      { write: ["budget report"], means: "Both words: terms side by side are all needed", search: true },
      { write: ["invoice OR receipt"], means: "Either one", search: true },
      { write: ["report -draft", "NOT draft"], means: "Without", search: true },
      { write: ["meeting (monday OR friday)"], means: "Parentheses group. OR joins what stands on each side of it: `a b OR c` is `(a b) OR c`", search: true },
      { write: ['"quarterly review"'], means: "A phrase: the words next to each other", search: true },
      { write: ["from:(alex OR sam)"], means: "A field before parentheses goes with each term inside", search: true },
    ] },
    { title: "People", rows: [
      { write: ["from:alex", "to:sam"], means: "From; To. A name or part of an address", search: true },
      { write: ["from:ana@x.com"], means: "Exactly that address" },
      { write: ["from:@github.com"], means: "Anyone at github.com or a subdomain of it" },
      { write: ["cc:sam", "tocc:sam", "recipient:sam", "replyto:sam"], means: "Cc; To or Cc; any recipient, Bcc too; Reply-To" },
      { write: ["to:me", "cc:me", "from:me"], means: "You are in To; in Cc; it is your own mail. `-tocc:me`: you are in neither" },
      { write: ["tocc:=me", "to:=me"], means: "Addressed to you alone: you are all of its To and Cc; all of its To. `cc:=me` and `recipient:=me` the same" },
      { write: ["sender:people", "sender:pinned", "sender:others", "sender:hidden", "sender:unknown"], means: "The sender in Contacts: someone you have written to; pinned; in Others; hidden; not in Contacts" },
    ] },
    { title: "Content", rows: [
      { write: ["subject:invoice"], means: "The subject holds it", search: true },
      { write: ["text:refund"], means: "The message text (read for each message checked)" },
      { write: ["has:attachment"], means: "With attachments; `-has:attachment` without", search: true },
      { write: ["attachment:*.pdf", "filetype:pdf"], means: "An attachment's name; its type" },
      { write: ["list:*", "list:dev.example.org"], means: "From a mailing list; one whose List-Id holds this" },
      { write: ["header:x-priority:1", "header:x-spam-flag:*"], means: "Any header, by its name: holds 1; is there" },
    ] },
    { title: "The message", rows: [
      { write: ["is:unread", "is:read", "is:starred"], means: "By flag", search: true },
      { write: ["after:2026-01-31", "before:2026-06-30"], means: "Arrived on or after; before. YYYY-MM-DD", search: true },
      { write: ["older:30d", "newer:2h"], means: "By age, in h, d, w, m (months) or y" },
      { write: ["larger:2MB", "smaller:100KB"], means: "By size, in B, KB, MB or GB" },
      { write: ["folder:inbox", 'folder:"Projects/FPGA"'], means: "In a folder: inbox, sent, drafts, archive, spam, trash, or a folder's full name" },
    ] },
    { title: "Values", rows: [
      { write: ["subject:Re*", "attachment:*.pdf", "from:*noreply*"], means: "`*` is any run of characters: starts with, ends with, holds" },
      { write: ["subject:=Hello"], means: "Exactly this, all of it" },
      { write: ["cc:*", "-cc:*"], means: "There is one; there is none" },
      { write: ["from:{ana@x.com @b.org boss}"], means: "Any of these" },
      { write: ["subject:/^\\[JIRA-\\d+\\]/i"], means: "A regular expression; `i` for any case" },
      { write: ['subject:"50% off"'], means: "Quotes keep spaces and marks as text; `\\` takes the next character as it is" },
    ] },
    { title: "Examples", rows: [
      { write: ["from:@github.com -subject:security"], means: "GitHub mail that is not about security" },
      { write: ["(from:boss OR to:boss) older:7d is:unread"], means: "Mail with the boss, a week old and still unread" },
      { write: ["list:* OR from:{news@a.com @b.org}"], means: "Lists and newsletters" },
      { write: ["larger:5MB has:attachment -sender:people"], means: "Big files from people you have not written to" },
    ] },
  ],
  notes: {
    search: [
      "Only capital AND, OR, NOT are operators. Words are matched in the text, subject and addresses. Searches that combine words with AND or NOT check up to the 500 newest matches of each word; the status line says when there were more.",
      "Rules take more: their ? lists it all.",
    ],
    rules: [
      "and, or, not work in any case; to look for the word itself, quote it: `\"or\"`. A word alone looks anywhere: the subject, names, addresses, file names, then the text.",
      "What does not read is said, with where, and the rule keeps the conditions it had until it does.",
    ],
  },
};

// One line for the rule's row in the list: its conditions as written and what it does.
const SHORT = { archive: "archive", delete: "delete", spam: "spam", notify: "notify me" };
export function summary(rule, { name = refName } = {}) {
  const acts = rule.then.map(a => SHORT[a.do] || (a.do === "move" ? `move to ${name(a.to)}` : a.do === "label" ? `label ${name(a.to)}` : a.do === "read" ? (a.value ? "mark read" : "mark unread")
    : a.do === "star" ? (a.value ? "star" : "unstar") : a.do === "forward" ? `forward to ${a.to.join(", ") || "..."}` : "reply"));
  const ifs = printText(rule.if) || "no condition yet", unless = rule.unless ? ` except ${printText(rule.unless)}` : "";
  return `${ifs}${unless} → ${acts.join(", ") || "nothing yet"}`;
}

// ---------- rules made for the user ----------
const INBOX = { type: "INBOX" };
const one = c => ({ g: "all", kids: [c] });
// Starting points for New rule: each makes a rule that is complete but for what only the user can
// say (a folder, an address, which mail), so its problems say what to fill in. Every rule made
// starts off: the user switches it on, having read it.
export const TEMPLATES = [
  { key: "from", label: "Move mail from someone to a folder", make: (who = "") => ({ name: who ? `From ${who}` : "From someone", when: { arrive: [INBOX] }, if: one({ f: "from", op: who.includes("@") ? "is" : "has", v: who }), then: [{ do: "move", to: null }] }) },
  { key: "list", label: "Move mailing lists and newsletters to a folder", make: () => ({ name: "Mailing lists", when: { arrive: [INBOX] }, if: one({ f: "list", op: "exists" }), then: [{ do: "move", to: null }] }) },
  { key: "notes", label: "Mark notifications read and archive them", make: () => ({ name: "Notifications", when: { arrive: [INBOX] }, if: { g: "any", kids: [{ f: "from", op: "has", v: "noreply" }, { f: "from", op: "has", v: "notification" }] }, then: [{ do: "read", value: true }, { do: "archive" }] }) },
  { key: "people", label: "Star mail from people I have written to", make: () => ({ name: "People I write to", when: { arrive: [INBOX] }, if: one({ f: "sender", op: "is", v: "people" }), then: [{ do: "star", value: true }] }) },
  { key: "pinned", label: "Notify me of mail from pinned contacts", make: () => ({ name: "Pinned contacts", when: { arrive: [INBOX] }, if: one({ f: "sender", op: "is", v: "pinned" }), then: [{ do: "notify" }] }) },
  { key: "screen", label: "Screen senders I have never written to", make: () => ({ name: "Screen new senders", when: { arrive: [INBOX] }, if: one({ f: "sender", op: "is", v: "people", not: true }), then: [{ do: "move", to: null }] }) },
  { key: "forward", label: "Forward mail to another address", make: () => ({ name: "Forward", on: false, when: { arrive: [INBOX] }, if: one({ f: "from", op: "has", v: "" }), then: [{ do: "forward", to: [], files: true }] }) },
  { key: "away", label: "Reply while I am away", make: () => ({ name: "Away", on: false, when: { arrive: [INBOX] }, if: one({ f: "to", op: "me" }), then: [{ do: "reply", text: "", once: 4 }] }) },
  { key: "blank", label: "Blank rule", make: () => ({ name: "New rule", when: { arrive: [INBOX] }, if: null, then: [] }) },
];
// The list a List-Id names: "Name <id>", or the id alone.
const listIdOf = v => { const s = String(v || ""), m = s.match(/<([^<>]+)>/); return (m ? m[1] : s).trim(); };
const listNameOf = v => String(v || "").replace(/<[^<>]*>/, "").replace(/^"|"$/g, "").trim();
// Where the mail a rule made from messages is for arrives, and what the rule does with it. The
// user's own (outgoing) arrives in Sent; mail like messages in Spam (spam) arrives there, not in
// Inbox, and is made to be got rid of, so it goes to Trash; the rest arrives in Inbox, also when
// the messages were filed in a folder since, and goes to a folder the editor then asks for.
const madeFor = (outgoing, spam) => outgoing ? { when: { arrive: [{ type: "SENT" }] }, then: [{ do: "move", to: null }] }
  : spam ? { when: { arrive: [{ type: "BULK" }] }, then: [{ do: "delete" }] } : { when: { arrive: [INBOX] }, then: [{ do: "move", to: null }] };
// A rule for mail like a message: its mailing list where it came from one, else its sender (the
// recipient of the user's own mail). outgoing and spam as madeFor takes them.
export function fromMessage(m, headers = null, { outgoing = false, spam = false } = {}) {
  const list = headerValues(headers || m.headers?.all, "list-id")[0], id = list ? listIdOf(list) : "";
  const who = (outgoing ? m.headers?.to?.[0] : m.headers?.from?.[0]) || {};
  const c = id ? { f: "list", op: "has", v: id } : who.email ? { f: outgoing ? "to" : "from", op: "is", v: String(who.email).toLowerCase() } : null;
  const name = id ? listNameOf(list) || id : noBidi(who.name || who.email || "") || "New rule";
  const { when, then } = madeFor(outgoing, spam);
  return { name, when, if: c ? one(c) : null, then };
}
// A rule for the mail of people (people: { email, name }, each once, MAX.items at most), chosen in
// Contacts or the senders of messages selected: new mail from them; of several, mail from any of
// them. outgoing: the user's own mail to them instead. outgoing and spam as madeFor takes them.
// It is named after them.
export function fromPeople(people, { outgoing = false, spam = false } = {}) {
  const list = (people || []).filter(p => p?.email).slice(0, MAX.items), shown = p => noBidi(p.name || p.email), email = p => String(p.email).toLowerCase();
  if (!list.length) return TEMPLATES[0].make();
  const f = outgoing ? "to" : "from";
  const c = list.length === 1 ? { f, op: "is", v: email(list[0]) } : { f, op: "in", v: list.map(email) };
  const name = list.length === 1 ? shown(list[0]) : list.length === 2 ? `${shown(list[0])} and ${shown(list[1])}` : `${shown(list[0])} and ${list.length - 1} more`;
  const { when, then } = madeFor(outgoing, spam);
  return { name: line(name, MAX.name), when, if: one(c), then };
}
// A rule for what a search finds: its terms, read as the search reads them (so "and" in a search
// is a word), as the rule's conditions, or the search as text where they do not read as a rule's,
// which then says why; for new mail in the folder it was made in (folder: a reference), else Inbox.
export function fromSearch(term, folder = null) {
  const errors = [];
  let tree = null;
  try { tree = rootOf(treeOf(parseQuery(String(term ?? "")), errors)); } catch { errors.push({ at: 0 }); }
  return { name: line(`Search: ${term}`, MAX.name), when: { arrive: [folder || INBOX] }, if: errors.length ? String(term) : tree, then: [] };
}

// ---------- the file ----------
export function fileText(list, { account = "", provider = "", now = Date.now() } = {}) {
  return JSON.stringify({ format: FORMAT, version: VERSION, exported: new Date(now).toISOString(), account, provider, rules: list }, null, 2) + "\n";
}
// A rules file read: { rules (as written, each still to be normalized), account, provider } or
// { fatal } with the reason it is not one. errors: entries that are not rules at all. Every version
// from 1 to VERSION is read; a file of a newer version is not, and the user is asked to update the
// extension.
export function parseFile(text) {
  let data;
  try { data = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return { fatal: "it is not a rules file (it does not read as JSON)" }; }
  if (!data || typeof data !== "object" || data.format !== FORMAT) return { fatal: "it is not a Baltazar Mail rules file" };
  const version = Number(data.version);
  if (!Number.isInteger(version) || version < 1) return { fatal: "it does not say which version of the rules file it is" };
  if (version > VERSION) return { fatal: "it was made by a newer Baltazar Mail; update the extension to import it" };
  if (!Array.isArray(data.rules)) return { fatal: "it holds no rules" };
  const rules = [], errors = [];
  data.rules.slice(0, MAX.rules).forEach((r, i) => { if (r && typeof r === "object" && !Array.isArray(r)) rules.push(r); else errors.push({ at: i + 1, text: `entry ${i + 1} is not a rule` }); });
  if (data.rules.length > MAX.rules) errors.push({ at: MAX.rules + 1, text: `only the first ${MAX.rules} rules are read` });
  return { rules, errors, account: String(data.account || ""), provider: String(data.provider || "") };
}
// What a rule does, apart from its name, its switch, when it changed and how the editor shows it:
// a change to it switches a rule that is on off, for the user (or an assistant) to read it before
// it is switched on again.
export const does = r => JSON.stringify([r.when, r.if, r.unless, r.then, r.stop]);
// A rule's stored form, apart from when it was last changed, for telling a rule a file or an edit
// gives from the one kept.
export const sameRule = (a, b) => !!a && !!b && JSON.stringify({ ...a, changed: 0 }) === JSON.stringify({ ...b, changed: 0 });
// The list after an import: merge keeps every rule and puts the file's in place of those with the
// same id (where they stand), adding the rest at the end; replace makes the list the file's, in its
// order. counts: { added, changed, same, removed }; touched: the ids that changed; reordered: the
// order changed (replace).
export function merge(list, incoming, { replace = false } = {}) {
  const seen = new Map();
  for (const r of incoming) seen.set(r.id, r);       // a file naming an id twice: the last stands
  const fresh = [...seen.values()], counts = { added: 0, changed: 0, same: 0, removed: 0 }, touched = new Set();
  const old = new Map(list.map(r => [r.id, r]));
  for (const r of fresh) {
    const was = old.get(r.id);
    if (!was) { counts.added++; touched.add(r.id); } else if (sameRule(was, r)) counts.same++; else { counts.changed++; touched.add(r.id); }
  }
  if (replace) {
    for (const r of list) if (!seen.has(r.id)) { counts.removed++; touched.add(r.id); }
    return { list: fresh, counts, touched: [...touched], reordered: fresh.map(r => r.id).join() !== list.map(r => r.id).join() };
  }
  const out = list.map(r => seen.get(r.id) || r);
  for (const r of fresh) if (!old.has(r.id)) out.push(r);
  return { list: out, counts, touched: [...touched], reordered: false };
}

