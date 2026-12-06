// The file Contacts are exported to and imported from: plain text, a contact a line, written as
// mail writes an address, so that it can be read, edited by hand and pasted into a message's To:
//   "Name" <address> pinned      the word after the address is optional: pinned or hidden
//   address                      a contact no name is known for (<address> when it starts with #)
// and after them, as Export writes them, what the mail taught the book, so that a book imported on
// another computer is the one a build there would make: named when the name is the user's own,
// wrote and a date when the user last wrote to the contact, last and a date when the last mail with
// it was (dates in UTC, YYYY-MM-DD):
//   "Ana Kos" <ana@x.example> named wrote 2026-11-03 last 2026-12-01
// Export puts every name in double quotes, and a name holds neither a double quote nor a backslash
// (see nameLine), so none is escaped and every line is one a mail program takes in a To field.
// Reading also takes a name without quotes, as a line written by hand may give it, and \" and \\
// in a quoted one. Every line Export writes is read back before it is written (see lineFor).
// Lines that start with # are notes and empty lines are skipped. The first line says what the file
// is and the version of its format (VERSION):
//   # Baltazar Mail contacts, version 1, of ana@x.example, 2026-12-06
// every older version is read, as is a file that says none (written by hand, or before the format
// had one), which is read as version 1; a file of a newer version is not read, and the user is
// asked to update the extension. The file is UTF-8; reading takes either line ending and
// a byte order mark. This file names no mail service and stores nothing.

import { noBidi } from "./text.js";

export const VERSION = 1;
const HEAD = "# Baltazar Mail contacts", HEAD_VERSION = /^# Baltazar Mail contacts, version (\d+)\b/;
const NAME_MAX = 100;
const ADDRESS = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+$/;
// One address, as the file writes it and Contacts keeps it.
export const isAddress = s => ADDRESS.test(s);
const WORDS = ["pinned", "hidden", "named"], DATED = ["wrote", "last"];
// A time (epoch seconds) as the file writes its day, in UTC, and back: midnight of that day, never
// later than now. A time whose year is not written in four digits (a broken Date header can give
// any number) has no day: "".
const day = t => { const d = new Date(t * 1000), y = d.getUTCFullYear(); return y >= 1000 && y <= 9999 ? d.toISOString().slice(0, 10) : ""; };
const time = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s), t = m && Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000; return m && day(t) === s ? Math.min(t, Math.floor(Date.now() / 1000)) : null; };
// A name is one line's worth: a line break or another control character in it is written as a space.
const oneLine = name => String(name || "").replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
// The quotes a mail program may wrap a name in ('Ana Kos', "Ana Kos", "'Ana Kos'"), taken off: only
// a pair around the whole name, so that O'Brien and Gadgets 'R' Us keep theirs.
const unwrap = n => { n = n.trim(); for (let m; (m = /^'([^']*)'$|^"([^"]*)"$/.exec(n)); ) n = (m[1] ?? m[2]).trim(); return n; };
const cut = n => [...n].slice(0, NAME_MAX).join("");
// A name as the file holds it and Contacts keeps it, whichever way it came (mail, the user, a
// file): one line, no bidi controls, unwrapped, a double quote inside it written as a single one
// and no backslash (so that it is put in double quotes as it is), one space between words, at most
// NAME_MAX characters, cut between characters (never inside one written as two code units). A name
// with an angle bracket is a broken header's recipients run together, not a name: "". The same name
// again gives itself.
export const nameLine = name => {
  const n = unwrap(unwrap(noBidi(oneLine(name))).replace(/"/g, "'").replace(/\\/g, "").replace(/\s+/g, " "));
  return /[<>]/.test(n) ? "" : unwrap(cut(n));
};
// The name of the contact at an address: nameLine, and none when it only repeats the address (as
// mail programs write a recipient that has no name).
export const nameFor = (name, email) => { const n = nameLine(name); return n.toLowerCase() === String(email || "").toLowerCase() ? "" : n; };
// A contact's line: an address with no name is written alone, or between angle brackets where it
// starts with # (alone, it would be a note).
const lineOf = (r, name) => {
  const wrote = r.lastSent ? day(r.lastSent) : "", last = r.last ? day(r.last) : "";
  const learned = [r.given && name ? "named" : "", wrote && `wrote ${wrote}`, last && `last ${last}`].filter(Boolean).join(" ");
  return `${name ? `"${name}" <${r.email}>` : r.email.startsWith("#") ? `<${r.email}>` : r.email}${r.hidden ? " hidden" : r.pinned ? " pinned" : ""}${learned ? ` ${learned}` : ""}`;
};
// A row's line, read back with parse before it is written, so that every line of the file imports
// as the contact it was written for: null for a row whose line does not (Contacts keeps only single
// addresses, see isAddress, and names as nameFor gives them, so none is expected).
const lineFor = r => {
  const name = nameFor(r.name, r.email), line = lineOf(r, name), { entries: [e], errors } = parse(line);
  return !errors.length && e?.email === r.email && e.name === name && e.hidden === !!r.hidden && e.pinned === (!!r.pinned && !r.hidden) ? line : null;
};

// The file for rows as Contacts lists them ({ name, email, pinned: when or 0, hidden, given, last,
// lastSent }):
// the pinned ones first, in the order they were pinned, then the people written to, the others and
// the hidden ones, each by address. The headings between them are notes, for the reader alone. A
// row that cannot be written as a line that reads back is left out (see lineFor): the contacts the
// file holds are those parse(text) gives.
export function format(rows, { account = "", date = "", eol = "\n" } = {}) {
  const by = (a, b) => a.email.localeCompare(b.email);
  const hidden = rows.filter(r => r.hidden).sort(by), shown = rows.filter(r => !r.hidden);
  const pinned = shown.filter(r => r.pinned).sort((a, b) => a.pinned - b.pinned || by(a, b)), rest = shown.filter(r => !r.pinned);
  const out = [`${HEAD}, version ${VERSION}${account ? `, of ${account}` : ""}${date ? `, ${date}` : ""}`,
    "# One contact per line: \"Name\" <address>, or the address alone.",
    "# After the address: pinned or hidden. Lines that start with # are notes.",
    "# Then what your mail taught Contacts: named (the name is your own), wrote and the day you last wrote to the contact, last and the day of the last mail with it.",
    "# Import and merge takes the names, pins and hides written here, and adds the addresses that are new; a name on a line with days is taken as your own only with named after it.",
    "# Import and replace makes the list what this file says: a contact that is not in it is removed."];
  for (const [title, list] of [["Pinned", pinned], ["People", rest.filter(r => r.lastSent).sort(by)], ["Others", rest.filter(r => !r.lastSent).sort(by)], ["Hidden", hidden]]) {
    const lines = list.map(lineFor).filter(Boolean);
    if (lines.length) out.push("", `# ${title}`, ...lines);
  }
  return out.join(eol) + eol;
}

// The contacts a file names, each address once (its last line counts), and the lines that are not
// a contact: { entries: [{ email, name, pinned, hidden, named, wrote, last, line }], errors: [{
// line, text, why }], version } (wrote and last: epoch seconds, 0 for none; version: the one the
// file says, 0 for none). A file of a newer version gives no contacts and fatal, why.
export function parse(text) {
  const entries = new Map(), errors = [], lines = String(text).replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const version = Number(lines.map(l => HEAD_VERSION.exec(l.trim())).find(Boolean)?.[1] || 0);
  if (version > VERSION) return { entries: [], errors, version, fatal: "it was made by a newer Baltazar Mail; update the extension to import it" };
  lines.forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith("#")) return;
    const bad = why => { errors.push({ line: i + 1, text: s.length > 60 ? `${s.slice(0, 60)}...` : s, why }); };
    // the address is in the last pair of angle brackets, or is the first word
    const m = s.match(/^(.*)<([^<>]*)>(.*)$/s), bare = m ? null : s.split(/\s+/);
    let name = m ? m[1].trim() : "";
    const email = (m ? m[2] : bare[0]).trim().toLowerCase(), rest = m ? m[3] : bare.slice(1).join(" ");
    if (!ADDRESS.test(email)) return bad(m ? "the address between < and > is not one" : /@.*[,;\s].*@/.test(s) ? "several addresses: a line is one contact" : "no address: write Name <address>, or the address alone");
    // a name in double quotes is one quoted string, as the file's own are; a name not in quotes
    // cannot hold an address of its own: what is neither is several addresses, as a To field is
    // written ("A" <a@x>, "B" <b@x>)
    const q = /^"((?:[^"\\]|\\.)*)"$/s.exec(name);
    if (!q && (/[<>]/.test(name) || (name.includes("@") && /[,;]/.test(name)))) return bad("several addresses: a line is one contact");
    name = nameFor(q ? q[1].replace(/\\(.)/gs, "$1") : name, email);
    const tokens = rest.toLowerCase().split(/[\s,;]+/).filter(Boolean), words = [], dates = {};
    for (let k = 0; k < tokens.length; k++) {
      const w = tokens[k];
      if (DATED.includes(w)) {
        const t = time(tokens[k + 1] || "");
        if (t === null) return bad(`${w} is followed by a day, written YYYY-MM-DD`);
        dates[w] = t; k++;
      } else if (WORDS.includes(w)) words.push(w);
      else return bad(`"${w.slice(0, 20)}" after the address is not pinned, hidden, named, wrote or last`);
    }
    if (words.includes("pinned") && words.includes("hidden")) return bad("pinned and hidden at once");
    entries.delete(email);
    entries.set(email, { email, name, pinned: words.includes("pinned"), hidden: words.includes("hidden"), named: words.includes("named"), wrote: dates.wrote || 0, last: dates.last || 0, line: i + 1 });
  });
  return { entries: [...entries.values()], errors, version };
}
