// The file Contacts are exported to and imported from: plain text, a contact a line, written as
// mail writes an address, so that it can be read, edited by hand and pasted into a message's To:
//   Name <address> pinned        the word after the address is optional: pinned or hidden
//   address                      a contact no name is known for
// and after them, as Export writes them, what the mail taught the book, so that a book imported on
// another computer is the one a build there would make: named when the name is the user's own,
// wrote and a date when the user last wrote to the contact, last and a date when the last mail with
// it was (dates in UTC, YYYY-MM-DD):
//   Ana Kos <ana@x.example> named wrote 2026-11-03 last 2026-12-01
// A name with a comma, a semicolon, a quote, a backslash or an angle bracket, or one that starts
// with #, is put in double quotes, with \" and \\ inside them. Lines that start with # are notes
// and empty lines are skipped. The file is UTF-8; reading takes either line ending and a byte
// order mark. This file names no mail service and stores nothing.

import { noBidi } from "./text.js";

const NAME_MAX = 100;
const ADDRESS = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+$/;
const WORDS = ["pinned", "hidden", "named"], DATED = ["wrote", "last"];
// A time (epoch seconds) as the file writes its day, in UTC, and back: midnight of that day, never
// later than now.
const day = t => new Date(t * 1000).toISOString().slice(0, 10);
const time = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s), t = m && Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000; return m && day(t) === s ? Math.min(t, Math.floor(Date.now() / 1000)) : null; };
const quoted = name => /[",;<>\\]|^#/.test(name) ? `"${name.replace(/[\\"]/g, "\\$&")}"` : name;
// A name is one line's worth: a line break or another control character in it is written as a space.
const oneLine = name => String(name || "").replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, " ").trim();
// A name as the file holds it and Contacts keeps it: one line, no bidi controls, at most NAME_MAX
// characters, cut between characters (never inside one written as two code units).
export const nameLine = name => [...noBidi(oneLine(name))].slice(0, NAME_MAX).join("").trim();
const lineOf = r => {
  const name = oneLine(r.name), learned = [r.given ? "named" : "", r.lastSent ? `wrote ${day(r.lastSent)}` : "", r.last ? `last ${day(r.last)}` : ""].filter(Boolean).join(" ");
  return `${name ? `${quoted(name)} <${r.email}>` : r.email}${r.hidden ? " hidden" : r.pinned ? " pinned" : ""}${learned ? ` ${learned}` : ""}`;
};

// The file for rows as Contacts lists them ({ name, email, pinned: when or 0, hidden, given, last,
// lastSent }):
// the pinned ones first, in the order they were pinned, then the people written to, the others and
// the hidden ones, each by address. The headings between them are notes, for the reader alone.
export function format(rows, { account = "", date = "", eol = "\n" } = {}) {
  const by = (a, b) => a.email.localeCompare(b.email);
  const hidden = rows.filter(r => r.hidden).sort(by), shown = rows.filter(r => !r.hidden);
  const pinned = shown.filter(r => r.pinned).sort((a, b) => a.pinned - b.pinned || by(a, b)), rest = shown.filter(r => !r.pinned);
  const out = [`# Baltazar Mail contacts${account ? ` of ${account}` : ""}${date ? `, ${date}` : ""}`,
    "# One contact per line: Name <address>, or the address alone.",
    "# After the address: pinned or hidden. Lines that start with # are notes.",
    "# Then what your mail taught Contacts: named (the name is your own), wrote and the day you last wrote to the contact, last and the day of the last mail with it.",
    "# Import and merge takes the names, pins and hides written here, and adds the addresses that are new.",
    "# Import and replace makes the list what this file says: a contact that is not in it is removed."];
  for (const [title, list] of [["Pinned", pinned], ["People", rest.filter(r => r.lastSent).sort(by)], ["Others", rest.filter(r => !r.lastSent).sort(by)], ["Hidden", hidden]])
    if (list.length) out.push("", `# ${title}`, ...list.map(lineOf));
  return out.join(eol) + eol;
}

// The contacts a file names, each address once (its last line counts), and the lines that are not
// a contact: { entries: [{ email, name, pinned, hidden, named, wrote, last, line }], errors: [{
// line, text, why }] } (wrote and last: epoch seconds, 0 for none).
export function parse(text) {
  const entries = new Map(), errors = [];
  String(text).replace(/^\uFEFF/, "").split(/\r\n|\r|\n/).forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith("#")) return;
    const bad = why => { errors.push({ line: i + 1, text: s.length > 60 ? `${s.slice(0, 60)}...` : s, why }); };
    // the address is in the last pair of angle brackets, or is the first word
    const m = s.match(/^(.*)<([^<>]*)>(.*)$/s), bare = m ? null : s.split(/\s+/);
    let name = m ? m[1].trim() : "";
    const email = (m ? m[2] : bare[0]).trim().toLowerCase(), rest = m ? m[3] : bare.slice(1).join(" ");
    if (!ADDRESS.test(email)) return bad(m ? "the address between < and > is not one" : /@.*[,;\s].*@/.test(s) ? "several addresses: a line is one contact" : "no address: write Name <address>, or the address alone");
    // a name that is not quoted cannot hold an address of its own: such a line is several
    // addresses, as a To field is written (the file's own names are quoted when they hold a comma,
    // a semicolon or an angle bracket)
    if (!/^".*"$/s.test(name) && (/[<>]/.test(name) || (name.includes("@") && /[,;]/.test(name)))) return bad("several addresses: a line is one contact");
    if (/^".*"$/s.test(name)) name = name.slice(1, -1).replace(/\\(.)/gs, "$1");
    name = nameLine(name);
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
  return { entries: [...entries.values()], errors };
}
