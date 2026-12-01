// Search query language. Words are ANDed; AND, OR, NOT (or a leading -), parentheses and
// "quoted phrases" combine them; field terms narrow: from: to: subject: has:attachment
// is:starred is:unread is:read after:YYYY-MM-DD before:YYYY-MM-DD.
//
// The provider's adapter supplies the dialect that writes terms in its own search language:
// { atom(term, neg) } gives one term, or its negation, or null for a negation the provider cannot
// express, and throws for a value the field does not know (fieldAtom writes the fields both
// providers know alike); compile(ast), when present, writes a whole query, for a provider whose
// search takes any boolean query.
//
// Without compile the query is evaluated the way Yahoo's search needs: it ORs keyword terms, ANDs
// field filters with one keyword group, rejects negated keywords and senders, and ANDs an
// id:(...) list with any term. So a query is compiled to disjunctive normal form; each conjunction
// runs one native query (field filters plus its first keyword) and the remaining terms are applied
// exactly by asking which of those ids also (or do not) match them. Queries the provider can
// answer in one request go out unchanged and page.

// The search's fields, and the rules' (ext/rules.js), which take every search and more.
export const SEARCH_FIELDS = ["from", "to", "subject", "has", "is", "after", "before"];
export const RULE_FIELDS = [...SEARCH_FIELDS, "cc", "tocc", "recipient", "replyto", "text", "header", "list", "attachment", "filetype",
  "larger", "smaller", "older", "newer", "sender", "folder"];
// The language parsed: the search box's (SEARCH), or another built on the same grammar (the rules'
// conditions). fields: the field names; named: the fields that take a name of their own between
// colons (header:x-mailer:); value(s, i): reads a term's value from s[i] on, answering { value, end,
// quoted, term } (term: what the term node carries besides, such as the value as written), or
// null to read it as the search does; ops(word): the operator a word is (AND, OR, NOT) or null;
// say(at, end, text): when given, what the search reads past (a field not known, a parenthesis
// not closed, an operator joining nothing) is said, not repaired; hints: for a word that is not a
// field but is often written as one, what to write instead (said in place of a guess); others:
// fields of the other language, whose terms are marked (other) so that check() says where they
// belong.
export const SEARCH = { fields: new Set(SEARCH_FIELDS), named: new Set(), value: null, others: new Set(RULE_FIELDS.filter(f => !SEARCH_FIELDS.includes(f))) };
const CAPITALS = w => /^(AND|OR|NOT)$/.test(w) ? w : null;
export const CAP = 500;          // messages fetched per native query of a compound search
const MAX_CONJ = 16;
const MAX_DEPTH = 64;            // nesting of parentheses and NOT
const PARALLEL = 4;              // native queries in flight at once

// ---------- parsing ----------
// The field a mistyped name was likely meant for: one it begins, or one a letter or two away;
// none for a word of two letters (re: is more likely text than a field).
export function near(word, names) {
  word = word.toLowerCase();
  if (word.length < 3) return null;
  const by = names.find(n => n.startsWith(word));
  if (by) return by;
  const dist = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  };
  let best = null, least = word.length <= 4 ? 2 : 3;
  for (const n of names) { const k = dist(word, n); if (k < least) { least = k; best = n; } }
  return best;
}

function tokenize(s, lang = SEARCH) {
  const out = [], say = lang.say, opOf = lang.ops || CAPITALS;
  let i = 0;
  while (i < s.length) {
    const c = s[i], at = i;
    if (/\s/.test(c)) { i++; continue; }
    if (c === "(" || c === ")") { out.push({ k: c, at, end: i + 1, text: c }); i++; continue; }
    let neg = false;
    if (c === "-" && i + 1 < s.length && !/\s/.test(s[i + 1])) { neg = true; i++; }
    let field = null, part = null, other = null, value = "", phrase = false, quoted = false, read = null;
    const m = s.slice(i).match(/^([a-z]+)(?:\.([a-z0-9-]+))?:/i), base = m?.[1].toLowerCase();
    // a field's own name (header:list-id:) follows its colon
    const name = m && m[2] === undefined && lang.named?.has(base) ? s.slice(i + m[0].length).match(/^([a-z0-9-]+):/i) : null;
    const head = m ? m[0] + (name ? name[0] : "") : "", after = m ? s[i + head.length] : undefined, filled = after !== undefined && !/\s/.test(after);
    if (m && lang.fields.has(base) && m[2] === undefined) {
      if (filled) { field = base; part = name?.[1].toLowerCase() ?? null; i += head.length; }
      else if (say) { say(at, i + head.length, `${head} needs its value right after the colon, as ${head}word`); i += head.length; continue; }
    } else if (m && say && s.slice(i + m[0].length, i + m[0].length + 2) !== "//") {      // not http://...
      const end = i + m[0].length;
      if (lang.named?.has(base)) say(at, end, `${m[0]} is not a field; write ${base}:${m[2]}:`);
      else if (lang.fields.has(base)) say(at, end, `${m[0]} is not a field; only ${[...lang.named].map(f => `${f}:`).join(", ")} takes a name, as ${[...lang.named][0]}:list-id:`);
      else {
        const hint = lang.hints?.[base], guess = hint ? null : near(base, [...lang.fields]);
        say(at, end, `${m[0]} is not a field; ${hint || (guess ? `did you mean ${guess}:?` : "to look for the text, put it in quotes")}`);
      }
    } else if (m && filled && m[2] === undefined && lang.others?.has(base)) other = base;
    if (s[i] === "(") {          // -( ... ) negates a group, field:( ... ) applies to its terms
      if (neg) out.push({ k: "NOT", at, end: at + 1, text: "-" });
      out.push(part ? { k: "(", field, part, at: i, end: i + 1, text: "(" } : { k: "(", field, at: i, end: i + 1, text: "(" });
      i++;
      continue;
    }
    if (lang.value && (read = lang.value(s, i))) {
      ({ value, quoted } = read);
      i = read.end;
      phrase = quoted && /\s/.test(value.trim());
    } else if (s[i] === '"') {
      quoted = true;
      const end = s.indexOf('"', i + 1);
      value = s.slice(i + 1, end < 0 ? s.length : end);
      i = end < 0 ? s.length : end + 1;
      phrase = /\s/.test(value.trim());
    } else {
      const m2 = s.slice(i).match(/^[^\s()"]+/);
      value = m2 ? m2[0] : "";
      i += value.length;
    }
    value = value.trim();
    const op = !field && !neg && !quoted ? opOf(value) : null;
    if (op) { out.push({ k: op, at, end: i, text: value }); continue; }
    if (!clean(value)) continue;     // nothing searchable: "" or "()"
    const term = { t: "term", field, value, phrase };
    if (part) term.part = part;
    if (other) term.other = other;
    if (read?.term) Object.assign(term, read.term);
    out.push({ k: "term", node: neg ? { t: "not", kid: term } : term, at, end: i });
  }
  return out;
}

// Gives every term without its own field the group's field (and its part, header:x-mailer:).
function withField(n, field, part) {
  if (!n) return;
  if (n.t === "term") { if (!n.field) { n.field = field; if (part) n.part = part; } return; }
  if (n.t === "not") return withField(n.kid, field, part);
  for (const k of n.kids) withField(k, field, part);
}

export function parse(input, lang = SEARCH) {
  const toks = tokenize(String(input || ""), lang), strict = !!lang.say, say = lang.say || (() => {});
  let p = 0, depth = 0;
  const peek = () => toks[p]?.k;
  const closes = k => k === undefined || k === ")" || k === "OR";
  const deeper = () => { if (++depth > MAX_DEPTH) throw new Error("search is nested too deeply"); };
  function orExpr() {
    let prev = andExpr();
    const kids = prev ? [prev] : [];
    while (peek() === "OR") {
      const op = toks[p++];
      if (!prev) say(op.at, op.end, `${op.text} needs something before it`);
      prev = andExpr();
      if (prev) kids.push(prev); else say(op.at, op.end, `${op.text} needs something after it`);
    }
    return kids.length > 1 ? { t: "or", kids } : kids[0] || null;
  }
  function andExpr() {
    const kids = [];
    for (;;) {
      const k = peek();
      if (closes(k)) break;
      if (k === "AND") {
        const op = toks[p++];
        if (!kids.length) say(op.at, op.end, `${op.text} needs something before it`);
        if (closes(peek()) || peek() === "AND") say(op.at, op.end, `${op.text} needs something after it`);
        continue;
      }
      const u = unary();
      if (u) kids.push(u);
    }
    return kids.length > 1 ? { t: "and", kids } : kids[0] || null;
  }
  function unary() {
    if (peek() === "NOT") {
      const op = toks[p++];
      if (strict && (closes(peek()) || peek() === "AND")) { say(op.at, op.end, `${op.text} needs something after it`); return null; }
      deeper(); const u = unary(); depth--;
      return u ? { t: "not", kid: u } : null;
    }
    if (peek() === "(") {
      const open = toks[p++], { field, part } = open;
      deeper();
      const e = orExpr();
      depth--;
      if (peek() === ")") { p++; if (!e) say(open.at, toks[p - 1].end, "the parentheses hold nothing"); }
      else say(open.at, open.end, "this ( is not closed");
      if (field) withField(e, field, part);
      return e;
    }
    if (peek() === "term") return toks[p++].node;
    p++;            // stray ")"
    return null;
  }
  let ast = orExpr();
  while (p < toks.length) {   // text after an unmatched ")": AND it on
    const t = toks[p++];
    say(t.at, t.end, "this ) closes nothing");
    const more = orExpr();
    if (more) ast = ast ? { t: "and", kids: [ast, more] } : more;
  }
  return ast;
}

// ---------- term values, for the dialects ----------
// A value with the characters that would end a term taken out.
export const clean = v => v.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
// A real calendar date as YYYY-MM-DD, or null (2026-02-30 is not one).
export function isoDate(v) {
  const m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])], t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

// The terms both providers write alike, for a dialect's atom: has:attachment, is:starred (or
// is:flagged), is:unread, is:read, after: and before:, each refused with the reason when the
// language does not know its value. words: { starred, the provider's term for a starred message;
// day(op, date), after: or before: (op) a YYYY-MM-DD date in the provider's terms }. Null for any
// other field.
export function fieldAtom(term, neg, words) {
  const v = clean(term.value), lv = v.toLowerCase(), n = neg ? "-" : "";
  switch (term.field) {
    case "has":
      if (/^attachments?$/.test(lv)) return `${n}has:attachment`;
      throw new Error(`has:${v} is not a search term; has:attachment is`);
    case "is":
      if (lv === "starred" || lv === "flagged") return `${n}${words.starred}`;
      if (lv === "unread") return neg ? "is:read" : "is:unread";
      if (lv === "read") return neg ? "is:unread" : "is:read";
      throw new Error(`is:${v} is not a search term; is:starred, is:unread and is:read are`);
    case "after": case "before": {
      const d = isoDate(v);
      if (!d) throw new Error(`${term.field}:${v} is not a date; write it as YYYY-MM-DD`);
      return words.day((term.field === "after") !== neg ? "after" : "before", d);
    }
  }
  return null;
}

const isKeyword = t => t.field === null;

// Throws, with the reason, for a term whose field does not know its value (is:important), and for
// a field of the rules' language, which a search would otherwise look for as text.
export function check(node, d) {
  if (!node) return;
  if (node.t === "term") {
    if (node.other) throw new Error(`${node.other}: is a field of rules; a search takes ${SEARCH_FIELDS.map(f => `${f}:`).join(" ")}`);
    if (node.field) d.atom(node);
    return;
  }
  if (node.t === "not") return check(node.kid, d);
  node.kids.forEach(k => check(k, d));
}

// ---------- normal form ----------
// Returns an array of conjunctions; each is an array of { term, neg }.
function dnf(node, neg = false) {
  if (!node) return [[]];
  if (node.t === "term") return [[{ term: node, neg }]];
  if (node.t === "not") return dnf(node.kid, !neg);
  const asAnd = (node.t === "and") !== neg;
  const parts = node.kids.map(k => dnf(k, neg));
  if (!asAnd) {
    const all = parts.flat();
    if (all.length > MAX_CONJ) throw new Error("search is too complex (too many alternatives joined by OR)");
    return all;
  }
  let acc = [[]];
  for (const p of parts) {
    const next = [];
    for (const a of acc) for (const b of p) next.push(a.concat(b));
    if (next.length > MAX_CONJ) throw new Error("query is too complex (too many OR combinations)");
    acc = next;
  }
  return acc;
}

// Splits a conjunction into what one native query can carry and what must be applied after.
function plan(conj, d) {
  const native = [], seenField = new Set(), verify = [], exclude = [];
  let keyword = null;
  for (const { term, neg } of conj) {
    const a = d.atom(term, neg);
    if (neg) { if (a) native.push(a); else exclude.push(term); continue; }
    if (isKeyword(term)) { if (!keyword) keyword = term; else verify.push(term); continue; }
    const key = term.field === "is" || term.field === "has" ? a : term.field;
    if (seenField.has(key)) verify.push(term); else { seenField.add(key); native.push(a); }
  }
  return { native, keyword, verify, exclude };
}

// A query that is one native request: with a dialect that compiles whole queries, always;
// otherwise one with no AND among keywords and no negations the provider cannot do.
// Returns the query string, or null when it needs evaluation.
export function nativeQuery(ast, d) {
  if (!ast) return null;
  if (d.compile) return d.compile(ast);
  // OR of plain keywords: the provider's own keyword semantics.
  if (ast.t === "or" && ast.kids.every(k => k.t === "term" && isKeyword(k))) return ast.kids.map(k => d.atom(k)).join(" ");
  const conjs = dnf(ast);
  if (conjs.length !== 1) return null;
  const p = plan(conjs[0], d);
  if (p.verify.length || p.exclude.length) return null;
  return [...p.native, p.keyword ? d.atom(p.keyword) : null].filter(Boolean).join(" ") || null;
}

// ---------- evaluation ----------
// fn with at most n calls running at once; the rest wait their turn.
function limited(fn, n) {
  let live = 0;
  const queue = [];
  const next = () => { if (live < n && queue.length) { live++; queue.shift()(); } };
  return (...args) => new Promise((ok, no) => {
    queue.push(() => Promise.resolve().then(() => fn(...args)).then(ok, no).finally(() => { live--; next(); }));
    next();
  });
}
// run(query, count) -> Promise<message[]> runs one query in the provider's language (scope
// already applied by the caller for base queries; id-filter queries need none).
// Returns { messages, truncated }.
export async function evaluate(ast, run, scope = "", d) {
  const conjs = dnf(ast);
  let truncated = false;
  const byId = new Map();
  run = limited(run, PARALLEL);
  await Promise.all(conjs.map(async conj => {
    const p = plan(conj, d);
    const fixed = [scope, ...p.native].filter(Boolean).join(" ");
    let base;
    if (p.keyword && p.verify.some(isKeyword)) {
      // Several keywords: fetch each, keep the smallest list as the base (complete if under CAP).
      const kws = [p.keyword, ...p.verify.filter(isKeyword)];
      const lists = await Promise.all(kws.map(k => run(`${fixed} ${d.atom(k)}`, CAP).then(m => ({ k, m }))));
      lists.sort((a, b) => a.m.length - b.m.length);
      base = lists[0].m;
      p.verify = p.verify.filter(t => t !== lists[0].k).concat(lists[0].k === p.keyword ? [] : [p.keyword]);
    } else {
      base = await run([fixed, p.keyword ? d.atom(p.keyword) : ""].filter(Boolean).join(" "), CAP);
    }
    if (base.length >= CAP) truncated = true;
    let ids = base.map(m => m.id);
    const idq = () => `id:(${ids.join(" OR ")})`;
    for (const t of p.verify) {
      if (!ids.length) break;
      const hit = new Set((await run(`${idq()} ${d.atom(t)}`, ids.length)).map(m => m.id));
      ids = ids.filter(id => hit.has(id));
    }
    for (const t of p.exclude) {
      if (!ids.length) break;
      const hit = new Set((await run(`${idq()} ${d.atom(t)}`, ids.length)).map(m => m.id));
      ids = ids.filter(id => !hit.has(id));
    }
    const keep = new Set(ids);
    for (const m of base) if (keep.has(m.id)) byId.set(m.id, m);
  }));
  const messages = [...byId.values()].sort((a, b) => Number(b.headers?.date || 0) - Number(a.headers?.date || 0));
  return { messages, truncated };
}

// Human-readable form of the parsed query, for the list title and tooltips.
export function describe(ast) {
  if (!ast) return "";
  const term = t => (t.field ? `${t.field}:` : "") + (t.phrase || /\s/.test(t.value) ? `"${t.value}"` : t.value);
  const walk = (n, top) => {
    if (n.t === "term") return term(n);
    if (n.t === "not") return `NOT ${walk(n.kid)}`;
    const s = n.kids.map(k => walk(k)).join(n.t === "and" ? " AND " : " OR ");
    return top ? s : `(${s})`;
  };
  return walk(ast, true);
}
