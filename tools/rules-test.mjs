// Unit test for ext/rules.js: the rule language both ways (text to tree and back, golden values and
// a seeded round trip of condition trees), checking rules, matching and what it costs, what a run would
// do, the guards on replies and forwards, and the rules file. node tools/rules-test.mjs
process.env.TZ = "Europe/Zagreb";
import fs from "node:fs";
import * as R from "../ext/rules.js";
import { RULE_FIELDS, parse, check as checkQuery } from "../ext/query.js";
// a search's check, with a dialect that takes every value the search knows
const check0 = ast => checkQuery(ast, { atom: () => "x" });

let fail = 0;
const check = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want), ok = g === w;
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${g}\n     want ${w}`}`);
};
const ok = (name, cond, detail = "") => { if (!cond) fail++; console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond ? "" : `: ${detail}`}`); };

// ---------- the text form: golden values ----------
// [text, canonical text, tree] (the tree where it is worth spelling out)
const all = (...kids) => ({ g: "all", kids }), any = (...kids) => ({ g: "any", kids });
const GOLDEN = [
  ["from:@github.com -subject:security", "from:@github.com -subject:security", all({ f: "from", op: "domain", v: "github.com" }, { f: "subject", op: "has", not: true, v: "security" })],
  ["list:* OR from:{news@a.com @b.org}", "list:* OR from:{news@a.com @b.org}", any({ f: "list", op: "exists" }, { f: "from", op: "in", v: ["news@a.com", "@b.org"] })],
  ["(from:boss OR to:boss) older:7d is:unread", "(from:boss OR to:boss) older:7d is:unread", all(any({ f: "from", op: "has", v: "boss" }, { f: "to", op: "has", v: "boss" }), { f: "age", op: "older", v: { n: 7, unit: "d" } }, { f: "status", op: "is", v: "unread" })],
  ["subject:/^\\[JIRA-\\d+\\]/i header:X-Priority:=1", "subject:/^\\[JIRA-\\d+\\]/i header:x-priority:=1", all({ f: "subject", op: "re", v: { p: "^\\[JIRA-\\d+\\]", i: true } }, { f: "header", op: "is", h: "x-priority", v: "1" })],
  ['subject:"Build * failed" -(sender:people OR tocc:=me)', 'subject:"Build * failed" -(sender:people OR tocc:=me)', all({ f: "subject", op: "wild", v: "Build * failed" }, { g: "any", not: true, kids: [{ f: "sender", op: "is", v: "people" }, { f: "tocc", op: "only" }] })],
  ["alex picture OR has:attachment", "(alex picture) OR has:attachment", any(all({ f: "any", op: "has", v: "alex" }, { f: "any", op: "has", v: "picture" }), { f: "attachment", op: "exists" })],
  ["larger:2MB smaller:100kb larger:1.5M smaller:1000", "larger:2MB smaller:100KB larger:1536KB smaller:1000B", all({ f: "size", op: "gt", v: 2097152 }, { f: "size", op: "lt", v: 102400 }, { f: "size", op: "gt", v: 1572864 }, { f: "size", op: "lt", v: 1000 })],
  ["invoice or receipt not draft", "invoice OR (receipt -draft)", any({ f: "any", op: "has", v: "invoice" }, all({ f: "any", op: "has", v: "receipt" }, { f: "any", op: "has", not: true, v: "draft" }))],
  ['"or" and "AND" Not', null, null],
  ['"or" and "AND" "Not"', '"or" "AND" "Not"', all({ f: "any", op: "has", v: "or" }, { f: "any", op: "has", v: "AND" }, { f: "any", op: "has", v: "Not" })],
  ['from:ana@x.com from:*ana@x.com* from:"me" to:me -cc:me from:="me"', 'from:ana@x.com from:*ana@x.com* from:"me" to:me -cc:me from:="me"', all({ f: "from", op: "is", v: "ana@x.com" }, { f: "from", op: "has", v: "ana@x.com" },
    { f: "from", op: "has", v: "me" }, { f: "to", op: "me" }, { f: "cc", op: "me", not: true }, { f: "from", op: "is", v: "me" })],
  ["subject:Re* attachment:*.pdf from:*noreply* subject:a*b* filetype:x*", "subject:Re* attachment:*.pdf from:noreply subject:a*b* filetype:x*", all({ f: "subject", op: "starts", v: "Re" }, { f: "attachment", op: "ends", v: ".pdf" },
    { f: "from", op: "has", v: "noreply" }, { f: "subject", op: "wild", v: "a*b*" }, { f: "filetype", op: "starts", v: "x" })],
  ["Re* *.pdf", "Re* *.pdf", all({ f: "any", op: "wild", v: "Re*" }, { f: "any", op: "wild", v: "*.pdf" })],
  ['folder:"Projects/FPGA" folder:spam folder:"spam"', 'folder:Projects/FPGA folder:spam folder:"spam"', all({ f: "folder", op: "is", v: { path: "Projects/FPGA" } }, { f: "folder", op: "is", v: { type: "BULK" } }, { f: "folder", op: "is", v: { path: "spam" } })],
  ["from:(a OR b)", "from:a OR from:b", any({ f: "from", op: "has", v: "a" }, { f: "from", op: "has", v: "b" })],
  ["header:list-id:(x OR y)", "header:list-id:x OR header:list-id:y", any({ f: "header", op: "has", h: "list-id", v: "x" }, { f: "header", op: "has", h: "list-id", v: "y" })],
  ["header:Received:from:mx header:x-spam-flag:* subject:re:hi", 'header:received:"from:mx" header:x-spam-flag:* subject:"re:hi"',
    all({ f: "header", op: "has", h: "received", v: "from:mx" }, { f: "header", op: "exists", h: "x-spam-flag" }, { f: "subject", op: "has", v: "re:hi" })],
  ['"foo:bar"', '"foo:bar"', all({ f: "any", op: "has", v: "foo:bar" })],
  ["x\\*y", "x\\*y", all({ f: "any", op: "has", v: "x*y" })],
  ["x*y", "x*y", all({ f: "any", op: "wild", v: "x*y" })],
  ["from:*", "from:*", all({ f: "from", op: "exists" })],
  ["-cc:*", "-cc:*", all({ f: "cc", op: "exists", not: true })],
  ['subject:"Re: *" subject:"*ok" subject:=Hi subject:^x$ subject:"a\\*"', 'subject:"Re: *" subject:*ok subject:=Hi subject:^x$ subject:a\\*', all({ f: "subject", op: "starts", v: "Re: " }, { f: "subject", op: "ends", v: "ok" }, { f: "subject", op: "is", v: "Hi" },
    { f: "subject", op: "has", v: "^x$" }, { f: "subject", op: "has", v: "a*" })],
  ['subject:"a \\"q\\" b" subject:\\=lit subject:end\\$', 'subject:"a \\"q\\" b" subject:"=lit" subject:end$', all({ f: "subject", op: "has", v: 'a "q" b' }, { f: "subject", op: "has", v: "=lit" }, { f: "subject", op: "has", v: "end$" })],
  ["text:/a\\/b/ from:/x/", "text:/a\\/b/ from:/x/", all({ f: "text", op: "re", v: { p: "a/b", i: false } }, { f: "from", op: "re", v: { p: "x", i: false } })],
  ['attachment:{"my file.pdf" b,c} filetype:pdf', 'attachment:{"my file.pdf" b c} filetype:pdf', all({ f: "attachment", op: "in", v: ["my file.pdf", "b", "c"] }, { f: "filetype", op: "has", v: "pdf" })],
  ["is:flagged -is:read after:2026/1/5 before:2026-02-30x newer:2h", null, null],
  ["is:flagged -is:read after:2026/1/5 newer:2h", "is:starred -is:read after:2026-01-05 newer:2h", all({ f: "status", op: "is", v: "starred" }, { f: "status", op: "is", not: true, v: "read" }, { f: "date", op: "after", v: "2026-01-05" }, { f: "age", op: "newer", v: { n: 2, unit: "h" } })],
  ["NOT a AND b OR c", "(-a b) OR c", any(all({ f: "any", op: "has", not: true, v: "a" }, { f: "any", op: "has", v: "b" }), { f: "any", op: "has", v: "c" })],
  ["-(a b)", "-(a b)", all({ g: "all", not: true, kids: [{ f: "any", op: "has", v: "a" }, { f: "any", op: "has", v: "b" }] })],
  ["((a))", "a", all({ f: "any", op: "has", v: "a" })],
  ["--a", '-"-a"', all({ f: "any", op: "has", not: true, v: "-a" })],
  ["tocc:=me to:=ME -cc:=me recipient:=me from:=me replyto:=me", "tocc:=me to:=me -cc:=me recipient:=me from:me replyto:me", all({ f: "tocc", op: "only" }, { f: "to", op: "only" }, { f: "cc", op: "only", not: true },
    { f: "recipient", op: "only" }, { f: "from", op: "me" }, { f: "replyto", op: "me" })],
  ["tocc:me recipient:@x.org replyto:=a@b.com", "tocc:me recipient:@x.org replyto:a@b.com", all({ f: "tocc", op: "me" }, { f: "recipient", op: "domain", v: "x.org" }, { f: "replyto", op: "is", v: "a@b.com" })],
  ["sender:unknown -tocc:me list:dev.example.org", "sender:unknown -tocc:me list:dev.example.org", null],
  ["http://x.com", '"http://x.com"', all({ f: "any", op: "has", v: "http://x.com" })],
];
for (const [text, canon, tree] of GOLDEN) {
  const r = R.parseText(text);
  if (canon === null) { ok(`does not read: ${text}`, !!r.error, JSON.stringify(r)); continue; }
  ok(`reads: ${text}`, !r.error, JSON.stringify(r.error));
  if (tree) check(`tree of ${text}`, r.tree, tree);
  check(`canonical ${text}`, R.printText(r.tree), canon);
  check(`canonical reads back ${text}`, R.parseText(canon).tree, r.tree);
}
// What does not read says where, and is never repaired: a slip read as something else could widen a rule.
const errs = [["is:bogus", 3, /is:bogus is not a condition/], ['"unclosed', 0, /quote is not closed/], ["subject:/x", 8, /not closed with \//], ["older:3q", 6, /not an age/],
  ["header:x", 7, /needs the header's name/], ["=x", 0, /cannot take "is"/], ["sender:boss", 7, /takes people/], ["from:{}", 5, /names nothing/], ["subject:/a/g", 8, /only the flag i/],
  ["a form:alex", 2, /^form: is not a field; did you mean from:\?$/], ["re: hi", 0, /^re: is not a field; to look for the text, put it in quotes$/], ["size:>2MB", 0, /^size: is not a field; for size, write larger:2MB or smaller:100KB$/], ["subject: hello", 0, /needs its value right after the colon/],
  ["(a OR b c", 0, /this \( is not closed/], ["a b) c", 3, /this \) closes nothing/], ["a OR", 2, /OR needs something after it/], ["or a", 0, /or needs something before it/],
  ["from:x and", 7, /and needs something after it/], ["a not", 2, /not needs something after it/], ["a ()", 2, /the parentheses hold nothing/], ["from.x:y", 0, /^from\.x: is not a field; only header: takes a name, as header:list-id:$/],
  ["header.list-id:x", 0, /^header\.list-id: is not a field; write header:list-id:$/], ["header:x-spam-flag", 7, /needs the header's name and a colon after it/], ["header:list-id: x", 0, /^header:list-id: needs its value right after the colon/],
  ["me:only", 0, /^me: is not a field; for mail to you alone, write tocc:=me; for mail to you, to:me$/], ["larger:2XB", 7, /not a size/], ["size:>2MB", 0, /size: is not a field/], ["filetype:*", 9, /a \* alone matches everything/],
  ["a OR OR b", 2, /OR needs something after it/], ["x subject:/a/g form:y", 10, /only the flag i/]];
for (const [text, at, re] of errs) { const e = R.parseText(text).error; ok(`error for ${text}`, e && e.at === at && e.end > e.at && re.test(e.text), JSON.stringify(e)); }
ok("a web address is text, not a field", !R.parseText("http://x.com/a").error);
// Every search of the search language reads as rule text, with nothing it does not know.
for (const q of ["alex", "alex OR picture", "from:alex has:attachment picture", "picture -has:attachment", '"Alex" AND "Picture"', '"alex picture"', "alex (picture OR photo) -spam",
  "after:2026/1/5 alex", "is:unread is:starred -is:read", "to:(bob OR sam) subject:report", "before:2026-01-01 NOT from:bob"])
  ok(`a search reads as rule text: ${q}`, !R.parseText(q).error && !!R.parseText(q).tree, JSON.stringify(R.parseText(q)));

// ---------- condition trees round trip ----------
let seed = 20261127;
const rand = () => { seed = (seed + 0x6D2B79F5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = xs => xs[Math.floor(rand() * xs.length)];
const WORDS = ["alex", "a b", 'say "hi"', "x\\y", "50%", "re:", "-dash", "=eq", "^up", "@at", "end$", "{br}", "(p", "AND", "Ünïcödé ✓", "a,b", "path/to", "x*y", "OR", "'q'", "<a>", "日本",
  "me", "Me", "ana@x.com", "or", "not", "*", "x*"];
const PATTERNS = ["^a", "a/b", "(x|y)\\d+", "[/]", "\\s{2,}", "^\\[x\\]$"];
const GLOBS = ["*noreply*", "Build * failed", "\\*lit*", "a\\\\b*", "*.pdf", 'x "y" *', "a*", "*ana@x.com*", "*me*"];
function randCond() {
  const f = pick(Object.keys(R.FIELDS)), F = R.FIELDS[f], op = pick(F.ops), c = { f, op };
  if (rand() < 0.25) c.not = true;
  if (f === "header") c.h = pick(["x-mailer", "list-id", "x-priority"]);
  switch (F.kind) {
    case "address": case "text":
      if (op === "exists") break;
      c.v = op === "re" ? { p: pick(PATTERNS), i: rand() < 0.5 } : op === "in" ? [pick(WORDS), pick(WORDS), pick(WORDS)].filter((x, i, a) => a.indexOf(x) === i)
        : op === "wild" ? pick(GLOBS) : op === "domain" ? pick(["github.com", "x.org", "mail.example.co.uk"]) : pick(WORDS);
      break;
    case "size": c.v = pick([1, 1024, 2097152, 1500, 0]); break;
    case "age": c.v = { n: 1 + Math.floor(rand() * 400), unit: pick(Object.keys(R.UNITS)) }; break;
    case "date": c.v = pick(["2026-03-29", "2025-12-31", "2026-10-25"]); break;
    case "folder": c.v = pick([{ path: "Projects/FPGA" }, { type: "BULK" }, { path: "spam" }, { path: "Big (old) \"stuff\"" }, { type: "INBOX" }]); break;
    default: c.v = pick(R.VALUES[F.kind]);
  }
  return c;
}
function randTree(depth) {
  const n = 1 + Math.floor(rand() * 4), kids = [];
  for (let i = 0; i < n; i++) kids.push(depth < 3 && rand() < 0.3 ? randTree(depth + 1) : randCond());
  const g = { g: rand() < 0.5 ? "all" : "any", kids };
  if (depth && rand() < 0.3) g.not = true;
  return g;
}
const tidyIf = tree => R.normalize({ if: tree, then: [{ do: "archive" }] }).rule.if;
let trips = 0, broken = null;
for (let i = 0; i < 2000; i++) {
  const t = tidyIf(randTree(0)), text = R.printText(t), back = R.parseText(text), again = tidyIf(back.tree);
  if (back.error || JSON.stringify(again) !== JSON.stringify(t)) { broken ||= { text, error: back.error, t, again }; continue; }
  trips++;
}
ok("2000 condition trees read back from their text unchanged", trips === 2000, JSON.stringify(broken));

// ---------- checking ----------
const FOLDERS = [{ id: "1", name: "Inbox", types: ["INBOX"] }, { id: "2", name: "Sent", types: ["SENT"] }, { id: "3", name: "Bulk", types: ["BULK"] },
  { id: "4", name: "Trash", types: ["TRASH"] }, { id: "21", name: "Archive", types: ["ARCHIVE"] }, { id: "31", name: "GitHub", types: [] }, { id: "32", name: "Projects/FPGA", types: [] }];
const norm = (raw, opts = {}) => R.normalize(raw, { folders: FOLDERS, labels: false, provider: "Yahoo", now: 1e12, ...opts });
{
  const { rule, problems } = norm({ id: "r-abcd1234", name: "  GitHub\nmail ", when: { arrive: ["Inbox"] }, if: "from:@github.com", then: [{ do: "move", to: "GitHub" }, { do: "read" }], extra: 1 });
  check("a rule made whole", rule, { v: 1, id: "r-abcd1234", name: "GitHub mail", on: true, when: { arrive: [{ id: "1", path: "Inbox", type: "INBOX" }] },
    if: all({ f: "from", op: "domain", v: "github.com" }), unless: null, then: [{ do: "move", to: { id: "31", path: "GitHub", type: null } }, { do: "read", value: true }], stop: false, made: 1e12, changed: 1e12 });
  check("with no problems", problems, []);
  ok("a bad id is replaced", /^r-[a-z0-9]{8}$/.test(norm({ id: "x" }).rule.id) && norm({ id: "x" }).rule.id !== norm({ id: "x" }).rule.id);
}
// a rule's problems apart from its conditions, which it is given unless it names its own
const problemsOf = (raw, opts) => norm({ if: "x", ...raw }, opts).problems.map(p => p.text);
check("a rule doing nothing", problemsOf({ if: "x" }), ["Say what the rule does: add an action"]);
check("a rule with no condition", [problemsOf({ if: null, then: [{ do: "archive" }] }), problemsOf({ if: "", then: [{ do: "archive" }] })],
  [["Say which messages it acts on: add a condition"], ["Say which messages it acts on: add a condition"]]);
check("conditions that do not read are said once", problemsOf({ if: "from:", then: [{ do: "archive" }] }).length, 1);
check("only a rule that can run is on", [norm({ on: true, if: "x", then: [{ do: "archive" }] }).rule.on, norm({ on: true, then: [{ do: "archive" }] }).rule.on,
  norm({ on: true, if: "x", then: [{ do: "move" }] }).rule.on], [true, false, false]);
check("a move with no folder, and one to a folder gone", problemsOf({ then: [{ do: "move" }] }), ["Choose a folder to move to"]);
check("a folder gone", problemsOf({ when: { arrive: [{ id: "99", path: "Old" }] }, then: [{ do: "move", to: { id: "98", path: "Gone/Away" } }] }), ['The folder "Old" is gone: choose another', 'The folder "Gone/Away" is gone: choose another']);
check("two filing actions", problemsOf({ then: [{ do: "archive" }, { do: "delete" }] }), ["Two actions file the message (move, archive, delete, spam): keep one"]);
check("the view a rule is shown in", [norm({ advanced: true, then: [{ do: "archive" }] }).rule.advanced, norm({ advanced: "yes", then: [{ do: "archive" }] }).rule.advanced], [true, undefined]);
check("labels where there are none", problemsOf({ then: [{ do: "label", to: "GitHub" }] }), ["Yahoo has no labels: move the message instead"]);
check("labels where there are", problemsOf({ then: [{ do: "label", to: "GitHub" }] }, { labels: true }), []);
check("forward and reply checked", problemsOf({ then: [{ do: "forward", to: "ana@x.com, nobody, Bo <BO@Y.org>" }, { do: "reply", text: " " }] }), ['"nobody" is not an address', "Write the reply's text"]);
check("forward addresses kept", norm({ then: [{ do: "forward", to: "ana@x.com, Bo <BO@Y.org>, ana@x.com" }] }).rule.then[0], { do: "forward", to: ["ana@x.com", "bo@y.org"], files: true });
check("a forward's note, kept only when there is one", [norm({ then: [{ do: "forward", to: "ana@x.com", text: "FYI\r\nsee below" }] }).rule.then[0].text, norm({ then: [{ do: "forward", to: "ana@x.com", text: "  " }] }).rule.then[0].text],
  ["FYI\nsee below", undefined]);
check("a forward with a note, in a sentence", R.sentence(norm({ then: [{ do: "forward", to: "ana@x.com", text: "FYI" }] }).rule), "When you run it, with no condition yet, forward it to ana@x.com with a note.");
check("no sending from Sent", problemsOf({ when: { arrive: ["sent"] }, then: [{ do: "reply", text: "hi" }] }), ["A rule on Sent cannot forward or reply: all its mail is yours"]);
check("no moving into Sent", problemsOf({ then: [{ do: "move", to: "Sent" }] }), ["A rule cannot move mail into Sent or Drafts"]);
check("a bad pattern", problemsOf({ if: { g: "all", kids: [{ f: "subject", op: "re", v: { p: "(a" } }] }, then: [{ do: "archive" }] }).map(t => t.replace(/:.*/, "")), ["/(a/ is not a pattern"]);
check("conditions that do not read", problemsOf({ if: "is:bogus", then: [{ do: "archive" }] }), ["The conditions do not read: is:bogus is not a condition; is:unread, is:read and is:starred are"]);
check("an empty value", problemsOf({ if: { g: "all", kids: [{ f: "from", op: "has", v: "  " }] }, then: [{ do: "archive" }] }), ["Give a value for From"]);
check("an unknown field and action", problemsOf({ if: { g: "all", kids: [{ f: "mood", op: "is", v: 1 }, { f: "from", op: "has", v: "a" }] }, then: [{ do: "explode" }, { do: "archive" }] }),
  ['"mood" is not something a condition looks at', '"explode" is not an action']);
check("a pattern with no wildcard is an exact match", norm({ if: { g: "all", kids: [{ f: "from", op: "wild", v: "a\\*b" }] }, then: [{ do: "archive" }] }).rule.if, all({ f: "from", op: "is", v: "a*b" }));
check("an id resolves, and a renamed folder's path follows", norm({ then: [{ do: "move", to: { id: "32", path: "Old name" } }] }).rule.then[0].to, { id: "32", path: "Projects/FPGA", type: null });
check("from another account: by type and path, not by id", norm({ then: [{ do: "move", to: { id: "1", path: "GitHub" } }] }, { sameAccount: false }).rule.then[0].to, { id: "31", path: "GitHub", type: null });
check("a system folder by its word", norm({ then: [{ do: "move", to: "archive" }] }).rule.then[0].to, { id: "21", path: "Archive", type: "ARCHIVE" });
check("deep groups are cut", problemsOf({ if: JSON.parse("[".repeat(0) + JSON.stringify((function deep(n) { return n ? { g: "all", kids: [deep(n - 1), { f: "from", op: "has", v: "a" }] } : { f: "from", op: "has", v: "b" }; })(12))), then: [{ do: "archive" }] }),
  ["Groups go at most 8 deep"]);
ok("sending rules are known", R.mailsOut({ then: [{ do: "read" }, { do: "forward" }] }) && !R.mailsOut({ then: [{ do: "move" }] }));
// what does not read is said, never read as something wider
check("text that reads as nothing", ['subject:""', "(", "AND", 'from:x subject:"("', '""'].map(t => R.parseText(t).error?.text),
  ["a value is empty", "this ( is not closed", "AND needs something before it", "a value is empty", "a value is empty"]);
check("empty text is no condition", R.parseText("  "), { tree: null, error: null });
check("an empty group, and a condition that is not one", problemsOf({ if: { g: "all", kids: [{ g: "any", kids: [] }, "from:boss", { f: "from", op: "has", v: "a" }] }, then: [{ do: "archive" }] }),
  ["A group holds no condition: add one or take the group out", "The conditions hold something that is not a condition"]);
check("an unknown operator, unit, size and value", problemsOf({ if: { g: "all", kids: [{ f: "from", op: "less", v: "a" }, { f: "age", op: "older", v: { n: 2, unit: "months" } }, { f: "size", op: "gt", v: "10MB" }, { f: "status", op: "is", v: "flagged" }] }, then: [{ do: "archive" }] }),
  ['"less" is not a way From is compared', "Give an age (a number of hours, days, weeks, months or years) for Age", "Give a size in bytes (up to 1 TB) for Size", "Give one of unread, read or starred for Status"]);
check("a list cut short is said", problemsOf({ if: { g: "all", kids: [{ f: "from", op: "in", v: Array.from({ length: 150 }, (_, i) => `vip${i}@x.com`) }] }, then: [{ do: "archive" }] }), ["From: a list holds at most 100 values"]);
check("a pattern with no wildcard where there is no exact match", problemsOf({ if: { g: "all", kids: [{ f: "any", op: "wild", v: "invoice" }] }, then: [{ do: "archive" }] }), ["Anywhere: a pattern needs a * (any run of characters)"]);
check("a pattern of * alone is the field being there", norm({ if: { g: "all", kids: [{ f: "subject", op: "wild", v: "*" }] }, then: [{ do: "archive" }] }).rule.if, all({ f: "subject", op: "exists" }));
check("names of the language's own are not fields or actions", problemsOf({ if: { g: "all", kids: [{ f: "toString", op: "has", v: "a" }] }, then: [{ do: "constructor" }, { do: "archive" }] }),
  ['"toString" is not something a condition looks at', '"constructor" is not an action']);
check("a label is the user's own", problemsOf({ then: [{ do: "label", to: "trash" }] }, { labels: true }), ["A label is one of your own: Inbox, Spam, Trash and the like are not labels"]);
check("an id from another account that names no folder here is not kept", norm({ then: [{ do: "move", to: { id: "31", path: "Receipts" } }] }, { sameAccount: false }).rule.then[0].to, { id: null, path: "Receipts", type: null });
{
  // the rules are given the primary account's folders, with the ids of the linked accounts' folders beside them
  const mine = Object.assign([...FOLDERS], { linked: new Set(["70", "76"]) });
  check("a reference to a linked account's folder names no folder, whatever its kind or name", [R.resolve({ id: "70", path: "Inbox", type: "INBOX" }, mine), R.resolve({ id: "76", path: "GitHub", type: null }, mine), R.resolve({ id: null, path: "Inbox", type: "INBOX" }, mine).id], [null, null, "1"]);
  const n = norm({ on: true, if: "x", when: { arrive: [{ id: "70", path: "Inbox", type: "INBOX" }] }, then: [{ do: "delete" }] }, { folders: mine });
  check("a rule on a linked account's folder is off, keeps the folder and says why", [n.rule.on, n.rule.when.arrive, n.problems.map(p => p.text)],
    [false, [{ id: "70", path: "Inbox", type: "INBOX" }], ['The folder "Inbox" is in a mailbox you added to this one, whose mail the rules leave alone: choose another']]);
  check("a move to a linked account's folder is not taken for one to the folder of the same name", problemsOf({ then: [{ do: "move", to: { id: "76", path: "GitHub" } }] }, { folders: mine }),
    ['The folder "GitHub" is in a mailbox you added to this one, whose mail the rules leave alone: choose another']);
  check("a file made elsewhere names folders by kind and name, also where its id is a linked folder's here", norm({ then: [{ do: "move", to: { id: "70", path: "GitHub" } }] }, { sameAccount: false, folders: mine }).rule.then[0].to, { id: "31", path: "GitHub", type: null });
}
{
  const w = (when, more = {}) => norm({ when, then: [{ do: "archive" }], ...more }).rule;
  check("a rule's folders and whether it watches them", [w({ arrive: ["Inbox"] }).when, w({ arrive: ["Inbox"], manual: true }).when, w({ arrive: [] }).when, w({ arrive: ["Inbox"], manual: "yes" }).when],
    [{ arrive: [{ id: "1", path: "Inbox", type: "INBOX" }] }, { arrive: [{ id: "1", path: "Inbox", type: "INBOX" }], manual: true }, { arrive: [], manual: true }, { arrive: [{ id: "1", path: "Inbox", type: "INBOX" }] }]);
  check("which rules act on new mail", [w({ arrive: ["Inbox"] }), w({ arrive: ["Inbox"], manual: true }), w({ arrive: [] })].map(R.watches), [true, false, false]);
  check("a rule run only when asked, in a sentence", R.sentence(w({ arrive: ["Inbox", "GitHub"], manual: true })), "When you run it on Inbox and GitHub, with no condition yet, archive it.");
  check("one on Sent cannot send, watching or not", problemsOf({ when: { arrive: ["sent"], manual: true }, then: [{ do: "reply", text: "hi" }] }), ["A rule on Sent cannot forward or reply: all its mail is yours"]);
  check("a rule run only when asked never finds old mail too old", R.onlyOld(w({ arrive: ["Inbox"], manual: true }, { if: "older:30d" }), 14 * 86400e3, new Date(2026, 10, 27).getTime()), false);
}
check("a folder named twice is watched once", norm({ when: { arrive: ["Inbox", "inbox", { id: "1" }] }, then: [{ do: "archive" }] }).rule.when.arrive, [{ id: "1", path: "Inbox", type: "INBOX" }]);

// ---------- matching, and what it costs ----------
const NOW = new Date(2026, 10, 27, 12, 0).getTime();
const row = (over = {}) => ({
  id: "m1", size: 3000, snippet: "the build of main failed", flags: { read: false, flagged: false }, folder: { id: "1", name: "Inbox" },
  attachments: [{ filename: "log.txt", type: "text", subtype: "plain", disposition: "attachment" }, { filename: "logo.png", type: "image", subtype: "png", disposition: "inline" }],
  headers: { subject: "[CI] Build failed", from: [{ name: "GitHub", email: "noreply@github.com" }], to: [{ name: "Me", email: "me@x.com" }], cc: [], bcc: [], replyTo: [], date: String((NOW - 3 * 86400e3) / 1000), mimeType: "multipart/mixed" },
  ...over,
});
const loader = (bodies = {}) => {
  const calls = [];
  return { calls, now: NOW, me: new Set(["me@x.com"]), load: async (cost, m) => {
    calls.push(cost);
    if (cost === "body") return bodies[m.id] ?? "Hello, the secret is out.";
    if (cost === "headers") return { "list-id": ["CI <ci.example.org>"], precedence: ["bulk"] };
    if (cost === "local") return { sender: { pile: "others", pinned: false } };
  } };
};
const rule = (ifs, more = {}) => norm({ if: ifs, then: [{ do: "archive" }], ...more }).rule;
async function verdict(name, r, m, want, wantCalls) {
  const ctx = loader(), got = await R.match(r, m, ctx);
  ok(`${name}: ${want}`, got === want, `got ${got}`);
  check(`${name}: loaded`, ctx.calls, wantCalls);
}
await verdict("from someone else, and the text never read", rule("from:@gitlab.com text:secret"), row(), false, []);
await verdict("from them, and the text read", rule("from:@github.com text:secret"), row(), true, ["body"]);
await verdict("a word in the subject needs no text", rule("build"), row(), true, []);
await verdict("a word only in the text", rule("secret"), row(), true, ["body"]);
await verdict("a word nowhere", rule("nothing"), row(), false, ["body"]);
await verdict("an exception's headers only when the rule would act", rule("from:@gitlab.com", { unless: "list:*" }), row(), false, []);
await verdict("an exception that holds", rule("from:@github.com", { unless: "list:*" }), row(), false, ["headers"]);
await verdict("headers a row carries are not loaded", rule("list:ci.example.org"), row({ headers: { ...row().headers, all: { "list-id": "CI <ci.example.org>" } } }), true, []);
await verdict("the sender's place in Contacts", rule("sender:others -sender:pinned"), row(), true, ["local"]);
await verdict("cheapest first", rule("text:secret OR sender:others"), row(), true, ["local"]);
await verdict("addressed to me", rule("tocc:=me to:=me to:me -cc:me -from:me tocc:me recipient:me recipient:=me -cc:=me"), row(), true, []);
await verdict("addressed to me and another", rule("tocc:=me"), row({ headers: { ...row().headers, cc: [{ email: "ana@x.com" }] } }), false, []);
await verdict("addressed to no one is not only to me", rule("tocc:=me"), row({ headers: { ...row().headers, to: [] } }), false, []);
await verdict("not my own mail", rule("from:me"), row(), false, []);
await verdict("an inline picture is no attachment", rule("attachment:logo"), row(), false, []);
await verdict("attachment types and names", rule("filetype:plain attachment:{log.txt x} has:attachment"), row(), true, []);
await verdict("age, date, size", rule("older:2d newer:4d after:2026-11-24 before:2026-11-25 larger:2KB smaller:3KB"), row(), true, []);
await verdict("the end of a day is the next day", rule("before:2026-11-24"), row(), false, []);
await verdict("status", rule("is:unread -is:starred"), row(), true, []);
await verdict("a domain and its subdomains", rule("from:@github.com to:@x.com"), row({ headers: { ...row().headers, from: [{ email: "a@mail.github.com" }] } }), true, []);
await verdict("not a domain that only ends alike", rule("from:@github.com"), row({ headers: { ...row().headers, from: [{ email: "a@notgithub.com" }] } }), false, []);
await verdict("a name or an address", rule("from:=GitHub from:noreply* from:*github.com from:noreply@github.com"), row(), true, []);
await verdict("a whole address is that address", rule("from:reply@github.com"), row(), false, []);
{
  const spoof = row({ headers: { ...row().headers, from: [{ name: "noreply@github.com", email: "attacker@evil.example" }] } });
  await verdict("a name that reads as the address is not that address", rule("from:noreply@github.com"), spoof, false, []);
  await verdict("nor does it hold an exception off", rule("from:@evil.example -from:noreply@github.com"), spoof, true, []);
}
await verdict("unless it is written to be held", rule("from:*reply@github.com*"), row(), true, []);
await verdict("a pattern on name and address", rule("from:/^GitHub <noreply@/"), row(), true, []);
await verdict("a wildcard", rule('subject:"[CI] *" from:*noreply*'), row(), true, []);
await verdict("a list with an address, a domain and a word", rule("from:{a@b.com @github.com} to:{nobody me}"), row(), true, []);
await verdict("case and accents of the same letters", rule("subject:BUILD from:github"), row(), true, []);
{
  // letters in the styles Unicode keeps apart, as spam writes words to pass filters: mathematical
  // sans-serif bold, and fullwidth
  const styled = (s, upper, lower) => s.replace(/[A-Za-z]/g, c => String.fromCodePoint((c <= "Z" ? upper - 65 : lower - 97) + c.charCodeAt(0)));
  const bold = s => styled(s, 0x1D5D4, 0x1D5EE), wide = s => styled(s, 0xFF21, 0xFF41);
  const spam = row({ headers: { ...row().headers, subject: `Sorry, We Have To ${bold("Suspend")} Your Account`, from: [{ name: `${bold("P")}aym${bold("e")}nt_Declin${bold("e")}d`, email: "alert-205-71059@ubysc.vkv" }] } });
  await verdict("styled letters read as the plain ones", rule("from:Payment_ from:=payment_declined subject:suspend from:{nobody declined}"), spam, true, []);
  await verdict("in a wildcard too", rule("from:Paym*Declin* subject:*SUSPEND*account"), spam, true, []);
  await verdict("a regular expression reads the text as it is", rule("from:/^Payment/i"), spam, false, []);
  await verdict("fullwidth letters", rule("subject:paypal"), row({ headers: { ...row().headers, subject: `${wide("PayPal")} receipt` } }), true, []);
  await verdict("a letter of another alphabet stays itself", rule("subject:payment"), row({ headers: { ...row().headers, subject: `Paym${String.fromCodePoint(0x435)}nt` } }), false, []);
  await verdict("a wildcard's accent written apart", rule(`subject:C${String.fromCodePoint(0x30C)}est*mo`), row({ headers: { ...row().headers, subject: `${String.fromCodePoint(0x10C)}estitamo` } }), true, []);
}
await verdict("a folder not resolved", R.normalize({ if: "folder:inbox", then: [{ do: "archive" }] }).rule, row(), false, []);
await verdict("a folder", rule("folder:inbox"), row(), true, []);
await verdict("another folder", rule('folder:"Projects/FPGA"'), row(), false, []);
await verdict("every message", norm({ then: [{ do: "archive" }] }).rule, row(), true, []);
{
  const ctx = loader(); ctx.load = async () => { throw new Error("no answer"); };
  let threw = null; try { await R.match(rule("text:x"), row(), ctx); } catch (e) { threw = e.message; }
  ok("a loader that fails leaves the message unchecked", threw === "no answer");
}
check("what a rule costs", [...R.needs(rule("from:a text:b list:c sender:people word"))].sort(), ["body", "headers", "local"]);

// ---------- what a run does ----------
{
  const A = norm({ id: "r-aaaa", name: "A", if: "from:@github.com", then: [{ do: "move", to: "GitHub" }] }).rule;
  const B = norm({ id: "r-bbbb", name: "B", if: "build", then: [{ do: "archive" }, { do: "read" }] }).rule;
  const C = norm({ id: "r-cccc", name: "C", if: "is:unread", then: [{ do: "star" }, { do: "read", value: false }, { do: "notify" }], stop: true }).rule;
  const D = norm({ id: "r-dddd", name: "D", then: [{ do: "label", to: "GitHub" }] }, { labels: true }).rule;
  const E = norm({ id: "r-eeee", name: "E", if: "from:nobody", then: [{ do: "delete" }] }).rule;
  const ctx = loader();
  const p = await R.plan([E, A, B, C, D], [row(), row({ id: "m2", headers: { ...row().headers, from: [{ email: "x@y.z" }], subject: "hi" }, snippet: "", flags: { read: true } })], ctx);
  const it = p.items[0];
  check("the rules that matched, up to Stop", it.hits.map(r => r.name), ["A", "B", "C"]);
  check("the first to file it decides", [it.dest.rule.name, it.dest.a.do], ["A", "move"]);
  check("a later filing, and a later mark that would undo one, are noted as left", it.left.map(l => [l.rule.name, l.a.do, l.why]), [["B", "archive", 'already filed by "A"'], ["C", "read", 'already marked read by "B"']]);
  check("read goes by the higher rule to set it", [it.read.rule.name, it.read.value], ["B", true]);
  check("star and notify", [it.star.value, it.notify.map(r => r.name)], [true, ["C"]]);
  check("a rule for every message takes the other", p.items.map(i => [i.m.id, i.hits.map(r => r.name)]), [["m1", ["A", "B", "C"]], ["m2", ["D"]]]);
  const p3 = await R.plan([A], [row({ id: "m3", headers: { ...row().headers, from: [{ email: "x@y.z" }] } })], loader());
  check("a message no rule takes is left out", p3.items.length, 0);
  const ctx2 = loader(); let n = 0; ctx2.load = async () => { if (++n) throw new Error("gone"); };
  const p2 = await R.plan([A, norm({ name: "T", if: "text:x", then: [{ do: "read" }] }).rule], [row()], ctx2);
  check("a message whose match failed is skipped whole", [p2.items.length, p2.skipped.map(s => [s.rule.name, s.why])], [0, [["T", "gone"]]]);
}

// ---------- guards ----------
{
  const me = new Set(["me@x.com"]), m = (from, mime = "text/plain") => row({ headers: { ...row().headers, from: [{ email: from }], mimeType: mime } });
  check("reply guard", [
    R.automated(m("ana@x.com"), {}, me), R.automated(m("me@x.com"), {}, me), R.automated(m("ana@x.com"), { "list-id": "<l>" }, me),
    R.automated(m("ana@x.com"), { precedence: "Bulk" }, me), R.automated(m("ana@x.com"), { "auto-submitted": "auto-generated" }, me), R.automated(m("ana@x.com"), { "auto-submitted": "no" }, me),
    R.automated(m("no-reply@x.com"), {}, me), R.automated(m("mailer-daemon@x.com", "multipart/report; report-type=delivery-status"), {}, me), R.automated(m(""), {}, me),
  ], ["", "it is your own mail", "it came from a mailing list", "it is bulk mail", "it was sent automatically", "", "its sender takes no replies", "it is a delivery notice", "it names no sender"]);
  check("forward guard", [
    R.forwardBlocked(m("no-reply@x.com"), { "list-id": "<l>" }, me, ["bo@y.org"]), R.forwardBlocked(m("me@x.com"), {}, me, ["bo@y.org"]), R.forwardBlocked(m("bo@y.org"), {}, me, ["bo@y.org"]),
    R.forwardBlocked(m("ana@x.com"), { "auto-submitted": "auto-replied" }, me, ["bo@y.org"]), R.forwardBlocked(m("ana@x.com"), { "auto-submitted": "auto-generated" }, me, ["bo@y.org"]),
    R.forwardBlocked(m("postmaster@x.com"), {}, me, ["bo@y.org"]),
  ], ["", "it is your own mail", "it came from the address it would go to", "it was sent automatically", "it was sent automatically", "it is a delivery notice"]);
}

{
  const me = new Set(["me@x.com"]), m = from => row({ headers: { ...row().headers, from: [{ email: from }] } });
  check("a delivery notice the row does not type, by its header", [R.automated(m("MicrosoftExchange329e71@corp.com"), { "content-type": "multipart/report; report-type=delivery-status" }, me),
    R.forwardBlocked(m("MicrosoftExchange329e71@corp.com"), { "content-type": "multipart/report" }, me, ["bo@y.org"])], ["it is a delivery notice", "it is a delivery notice"]);
  check("senders that take no replies, however written", ["no_reply", "no.reply", "do_not_reply", "do.not.reply"].map(u => R.automated(m(`${u}@x.com`), {}, me)), Array(4).fill("its sender takes no replies"));
}

// ---------- in words ----------
check("the sentence", R.sentence(norm({ when: { arrive: ["Inbox"] }, if: "from:@github.com", then: [{ do: "move", to: "GitHub" }, { do: "read" }] }).rule),
  "When new mail arrives in Inbox, if it is from anyone at github.com, move it to GitHub and mark it read.");
check("a rule that acts only when run", R.sentence(norm({ if: "older:30d", then: [{ do: "archive" }] }).rule), "When you run it, if it is older than 30 days, archive it.");
check("a sentence with all of it", R.sentence(norm({ when: { arrive: ["Inbox", "GitHub"] },
  if: "(subject:invoice OR has:attachment) larger:1MB", unless: "sender:people", then: [{ do: "star" }, { do: "forward", to: "bo@y.org", files: false }], stop: true }).rule),
  'When new mail arrives in Inbox and GitHub, if (the subject has "invoice" or it has an attachment) and it is larger than 1 MB, unless the sender is someone you have written to, star it and forward it to bo@y.org without its attachments. The rules below do not run on it.');
check("a summary", R.summary(norm({ if: "from:@github.com", unless: "list:*", then: [{ do: "move", to: "GitHub" }, { do: "read", value: false }, { do: "delete" }] }).rule),
  "from:@github.com except list:* → move to GitHub, mark unread, delete");
check("the templates in words", R.TEMPLATES.map(t => R.sentence(norm(t.make()).rule)), [
  'When new mail arrives in Inbox, if the sender has "", move it to a folder you choose.',
  "When new mail arrives in Inbox, if it is from a mailing list, move it to a folder you choose.",
  'When new mail arrives in Inbox, if the sender has "noreply" or the sender has "notification", mark it read and archive it.',
  "When new mail arrives in Inbox, if the sender is someone you have written to, star it.",
  "When new mail arrives in Inbox, if the sender is a pinned contact, notify you.",
  "When new mail arrives in Inbox, if the sender is not someone you have written to, move it to a folder you choose.",
  'When new mail arrives in Inbox, if the sender has "", forward it to addresses you give.',
  "When new mail arrives in Inbox, if it is addressed to you, reply with your text, at most once every 4 days to each sender.",
  "When new mail arrives in Inbox, with no condition yet, do nothing yet.",
]);
check("templates that send, or are still to be finished, come out off", R.TEMPLATES.filter(t => norm(t.make()).rule.on === false).map(t => t.key), ["from", "list", "screen", "forward", "away", "blank"]);
check("every template but Blank says which messages", R.TEMPLATES.filter(t => !t.make().if).map(t => t.key), ["blank"]);
check("a rule from a message of a list", R.fromMessage(row(), { "list-id": ["CI builds <ci.example.org>"] }).if, all({ f: "list", op: "has", v: "ci.example.org" }));
check("its name", R.fromMessage(row(), { "list-id": ["CI builds <ci.example.org>"] }).name, "CI builds");
check("a rule from a person's message", R.fromMessage(row({ headers: { ...row().headers, from: [{ name: "Ana", email: "Ana@X.com" }] } }), {}).if, all({ f: "from", op: "is", v: "ana@x.com" }));
check("a rule from a message of one's own", R.fromMessage(row(), {}, { outgoing: true }), { name: "Me", when: { arrive: [{ type: "SENT" }] }, if: all({ f: "to", op: "is", v: "me@x.com" }), then: [{ do: "move", to: null }] });
check("a rule from a message in Spam watches Spam and deletes", R.fromMessage(row(), {}, { spam: true }), { name: "GitHub", when: { arrive: [{ type: "BULK" }] }, if: all({ f: "from", op: "is", v: "noreply@github.com" }), then: [{ do: "delete" }] });
check("a rule from several people", R.fromPeople([{ name: "Ana", email: "Ana@X.com" }, { email: "bo@y.org" }, { name: "Cy", email: "cy@z.net" }]),
  { name: "Ana and 2 more", when: { arrive: [{ type: "INBOX" }] }, if: all({ f: "from", op: "in", v: ["ana@x.com", "bo@y.org", "cy@z.net"] }), then: [{ do: "move", to: null }] });
check("a rule from the people one's own mail went to", R.fromPeople([{ name: "Ana", email: "ana@x.com" }, { email: "bo@y.org" }], { outgoing: true }),
  { name: "Ana and bo@y.org", when: { arrive: [{ type: "SENT" }] }, if: all({ f: "to", op: "in", v: ["ana@x.com", "bo@y.org"] }), then: [{ do: "move", to: null }] });
check("a rule from the senders of messages in Spam", R.fromPeople([{ name: "Ana", email: "ana@x.com" }, { email: "bo@y.org" }], { spam: true }),
  { name: "Ana and bo@y.org", when: { arrive: [{ type: "BULK" }] }, if: all({ f: "from", op: "in", v: ["ana@x.com", "bo@y.org"] }), then: [{ do: "delete" }] });
check("a rule from a search", R.fromSearch("from:alex picture").if, all({ f: "from", op: "has", v: "alex" }, { f: "any", op: "has", v: "picture" }));
check("a search's lowercase and is a word, as the search read it", R.printText(R.fromSearch("cats and dogs").if), 'cats "and" dogs');
check("a search's capitals and groups", R.printText(R.fromSearch("(alex OR sam) NOT spam").if), "(alex OR sam) -spam");

// ---------- Simple's reach, and the outline ----------
check("what Simple's rows show", ["from:a to:b", "from:a OR to:b", "-from:a", "(a OR b) c", "-(a b)", ""].map(t => R.flat(R.parseText(t).tree)), [true, true, true, false, false, true]);
check("an outline", R.outline(R.parseText("(from:boss OR to:me) larger:1MB -(list:* is:read)").tree), [
  { depth: 0, text: "All of these:" }, { depth: 1, text: "Any of these:" }, { depth: 2, text: 'the sender has "boss"' }, { depth: 2, text: "it is addressed to you" },
  { depth: 1, text: "it is larger than 1 MB" }, { depth: 1, text: "Not all of these:" }, { depth: 2, text: "it is from a mailing list" }, { depth: 2, text: "it is read" }]);
check("an outline of one condition", R.outline(R.parseText("-(a OR b)").tree), [{ depth: 0, text: "None of these:" }, { depth: 1, text: 'it mentions "a"' }, { depth: 1, text: 'it mentions "b"' }]);
check("words for me", ["from", "to", "cc", "tocc", "recipient", "replyto"].map(f => R.sentence(norm({ if: `-${f}:me`, then: [{ do: "archive" }] }).rule).replace(/^When you run it, if (.*), archive it\.$/, "$1")),
  ["it is not your own mail", "it is not addressed to you", "it does not copy you (Cc)", "you are not in its To or Cc", "you are not one of its recipients", "its Reply-To is not you"]);
check("words for only me", ["to", "cc", "tocc", "recipient"].map(f => R.sentence(norm({ if: `${f}:=me`, then: [{ do: "archive" }] }).rule).replace(/^When you run it, if (.*), archive it\.$/, "$1")),
  ["you are its only To", "you are its only Cc", "it is addressed only to you", "you are its only recipient"]);
check("mail to the user alone, as kept before", norm({ if: { g: "all", kids: [{ f: "me", op: "is", v: "only", not: true }] }, then: [{ do: "archive" }] }).rule.if, all({ f: "tocc", op: "only", not: true }));

// ---------- a rule on new mail that asks for older mail ----------
{
  const DAY = 86400e3, old = (ifs, unless = "", arrive = ["Inbox"]) => R.onlyOld(norm({ when: { arrive }, if: ifs, unless, then: [{ do: "archive" }] }).rule, 14 * DAY, NOW);
  check("older than new mail can be", [old("older:30d from:x"), old("-newer:1m"), old("before:2026-11-01"), old("-after:2026-10-01"), old("from:x", "newer:30d"), old("from:x", "newer:30d OR is:starred")], [true, true, true, true, true, true]);
  check("what new mail can still meet", [old("older:1w"), old("older:30d OR is:unread"), old("before:2026-11-20"), old("after:2026-01-01"), old("-older:30d"), old("from:x", "newer:30d is:starred"), old("older:30d", "", [])],
    [false, false, false, false, false, false, false]);
}

// ---------- the guide ----------
{
  const rows = R.GUIDE.sections.flatMap(s => s.rows), written = rows.flatMap(r => r.write);
  ok("the guide names every field", RULE_FIELDS.every(f => written.some(w => new RegExp(`(^|[\\s(-])${f}[.:]`).test(w))), RULE_FIELDS.filter(f => !written.some(w => w.includes(`${f}:`) || w.includes(`${f}.`))).join());
  const bad = written.filter(w => R.parseText(w).error);
  ok("every example in the guide reads", !bad.length, bad.join(" | "));
  const unsearched = rows.filter(r => r.search).flatMap(r => r.write).filter(w => { try { check0(parse(w)); return false; } catch { return true; } });
  ok("the search's examples are searches", !unsearched.length, unsearched.join(" | "));
}

// ---------- docs/rules.md, the map of every choice ----------
{
  const doc = fs.readFileSync(new URL("../docs/rules.md", import.meta.url), "utf8");
  const simple = Object.values(R.FIELDS).flatMap(F => ["address", "text", "size", "age", "date"].includes(F.kind) ? F.ops.map(op => R.OP_WORDS[op].join(" / ")) : ["is / is not"]);
  const missing = [...Object.values(R.FIELDS).map(F => `| ${F.label} |`), ...new Set(simple.map(w => `| ${w} |`)), ...Object.values(R.ACTIONS).map(A => `| ${A.label} |`)].filter(w => !doc.includes(w));
  ok("docs/rules.md names every field, operator and action", !missing.length, missing.join(" "));
  // the code in the text that names a field (the diagram aside), but the bare field names
  const written = [...doc.replace(/^```[^]*?^```$/gm, "").matchAll(/`([^`\n]*)`/g)].map(m => m[1]).filter(w => w.includes(":") && !/^(header:NAME|[a-z]+):$/.test(w) && !/^Name </.test(w));
  const bad = written.filter(w => R.parseText(w).error);
  ok("every example in docs/rules.md reads", !bad.length, bad.join(" | "));
}

// ---------- a scan narrowed by the provider's search ----------
{
  const pf = (ifs, now = NOW) => R.prefilter(norm({ if: ifs, then: [{ do: "archive" }] }).rule, now);
  check("older than, two days wider", pf("older:30d from:x"), { t: "term", field: "before", value: "2026-10-30", phrase: false });
  check("newer, a date and flags", pf("newer:2d after:2026-01-10 is:unread -is:starred"), { t: "and", kids: [
    { t: "term", field: "after", value: "2026-11-23", phrase: false }, { t: "term", field: "after", value: "2026-01-08", phrase: false }, { t: "term", field: "is", value: "unread", phrase: false }] });
  check("nothing to narrow an OR", pf("older:30d OR is:unread"), null);
  check("nor a rule without its own date or flag", pf("from:x"), null);
}

check("a search's words that a rule does not read are kept as text, to be said", (() => { const r = R.fromSearch("invoice sender:bob"); return [typeof r.if, norm({ ...r, then: [{ do: "archive" }] }).problems.length > 0]; })(), ["string", true]);
check("a search's rule watches the folder it was made in", R.fromSearch("from:alex", { id: "31", path: "GitHub" }).when.arrive, [{ id: "31", path: "GitHub" }]);

// ---------- the file ----------
{
  const list = [norm({ id: "r-aaaa", name: "A", then: [{ do: "archive" }] }).rule, norm({ id: "r-bbbb", name: "B", then: [{ do: "delete" }] }).rule];
  const text = R.fileText(list, { account: "me@x.com", provider: "yahoo", now: 0 }), read = R.parseFile("﻿" + text);
  check("the file reads back", [read.rules, read.account, read.provider, read.errors], [list, "me@x.com", "yahoo", []]);
  check("not a rules file", [R.parseFile("x").fatal, R.parseFile('{"format":"other"}').fatal, R.parseFile(text.replace('"version": 1', '"version": 2')).fatal, R.parseFile('{"format":"baltazar-mail-rules","version":1}').fatal],
    ["it is not a rules file (it does not read as JSON)", "it is not a Baltazar Mail rules file", "it was made by a newer Baltazar Mail; update the extension to import it", "it holds no rules"]);
  check("entries that are not rules", R.parseFile(JSON.stringify({ format: R.FORMAT, version: 1, rules: [{}, 3, null] })).errors.map(e => e.text), ["entry 2 is not a rule", "entry 3 is not a rule"]);
  const C = norm({ id: "r-cccc", name: "C", then: [{ do: "spam" }] }).rule, B2 = { ...list[1], name: "B2", changed: 5 }, A2 = { ...list[0], changed: 9 };
  const m = R.merge(list, [C, B2, A2]);
  check("merge: in place, new at the end", [m.list.map(r => r.name), m.counts, m.touched], [["A", "B2", "C"], { added: 1, changed: 1, same: 1, removed: 0 }, ["r-cccc", "r-bbbb"]]);
  const rp = R.merge(list, [C, B2]);
  check("replace: the file's, in its order", [R.merge(list, [C, B2], { replace: true }).list.map(r => r.name), R.merge(list, [C, B2], { replace: true }).counts], [["C", "B2"], { added: 1, changed: 1, same: 0, removed: 1 }]);
  check("an id twice: the last stands", R.merge([], [C, { ...C, name: "C2" }]).list.map(r => r.name), ["C2"]);
  ok("merge leaves the list it was given alone", rp.list !== list && list.map(r => r.name).join() === "A,B");
}

console.log(fail ? `${fail} FAIL` : "PASS");
process.exit(fail ? 1 : 0);
