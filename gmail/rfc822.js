// RFC 822 messages for the Gmail adapter: builds the raw message a draft or a send uploads, and
// reads address headers as Gmail returns them. Pure: no DOM, no network, so it runs in Node too.

const CRLF = "\r\n";
const enc = new TextEncoder();
const ASCII = /^[\x20-\x7e]*$/;

// ---------- encodings ----------
function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return btoa(s);
}
// base64 in lines of 76, as RFC 2045 asks of a transfer encoding
const base64Lines = bytes => base64(bytes).replace(/.{76}/g, `$&${CRLF}`).replace(/\r\n$/, "");

// Quoted-printable text: lines end in CRLF, stay under 76 characters through soft breaks, and
// carry no trailing white space, so the recipient's reader sees the text as written. A space or
// tab that ends a line is written as its escape, which counts towards the line's length.
function quotedPrintable(text) {
  const bytes = enc.encode(String(text).replace(/\r?\n/g, CRLF));
  const hardBreak = i => bytes[i] === 13 && bytes[i + 1] === 10;
  let out = "", line = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (hardBreak(i)) { out += line + CRLF; line = ""; i++; continue; }
    const blank = b === 32 || b === 9, ends = i + 1 === bytes.length || hardBreak(i + 1);
    const literal = (b >= 33 && b <= 126 && b !== 61) || (blank && !ends);
    const piece = literal ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
    if (line.length + piece.length > 75) { out += line + "=" + CRLF; line = ""; }
    line += piece;
  }
  return out + line;
}

// RFC 2047 encoded words for header text outside ASCII, split only between characters and folded
// onto continuation lines, so that no line holding one passes 76 characters: lead is how much of
// the first line comes before the first word (a header's name), the others start with a space.
function encodedWords(s, lead = 1) {
  const room = n => Math.floor((75 - 12 - n) / 4) * 3;     // the bytes a word of n's line can hold
  const chunks = [];
  let buf = [], max = room(lead);
  for (const ch of s) {
    const b = enc.encode(ch);
    if (buf.length && buf.length + b.length > max) { chunks.push(buf); buf = []; max = room(1); }
    buf.push(...b);
  }
  if (buf.length) chunks.push(buf);
  return chunks.map(c => `=?utf-8?B?${base64(Uint8Array.from(c))}?=`).join(`${CRLF} `);
}
// ASCII header text folded at its spaces to keep lines short (RFC 5322 asks for 78 at most);
// a word longer than a line goes whole. A fold goes before the spaces that come ahead of a word,
// so they start the next line with it: no line is white space alone, which is not allowed, and
// unfolding, which removes only the CRLF, gives the text back unchanged.
function foldText(s, lead) {
  const [head, ...words] = s.split(" ");
  let out = head, line = lead + head.length, gap = "";
  for (const word of words) {
    gap += " ";
    if (!word) continue;
    if (line + gap.length + word.length > 78) { out += CRLF; line = 0; }
    out += gap + word; line += gap.length + word.length; gap = "";
  }
  return out + gap;
}
const headerText = (s, lead) => ASCII.test(s) ? foldText(s, lead) : encodedWords(s, lead);

// One address: a local part and a domain around a single @, with no white space and none of the
// characters that separate addresses or open a comment, a quoted string or a route. The composer
// accepts no more than this (compose.js ADDR), so what it lets through can be written.
const ADDR_SPEC = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+$/;

// A display name: plain when it needs nothing, quoted when it holds specials, encoded otherwise.
// The address is written only when it is one address, so nothing in it can add a recipient or a
// header line.
const SPECIALS = /[()<>[\]:;@\\,."]/;
function formatAddress(a) {
  const email = String(a?.email || "").trim(), name = String(a?.name || "").trim();
  if (!ADDR_SPEC.test(email)) throw new Error(`Not an address: ${email.slice(0, 80) || "(none given)"}`);
  if (!name) return email;
  if (!ASCII.test(name)) return `${encodedWords(name, 5)}${CRLF} <${email}>`;
  return SPECIALS.test(name) ? `"${name.replace(/["\\]/g, "\\$&")}" <${email}>` : `${name} <${email}>`;
}
const addressList = list => (list || []).map(formatAddress).filter(Boolean).join(`,${CRLF} `);

// RFC 5322 date: the UTC form with a numeric zone.
export const rfcDate = (d = new Date()) => d.toUTCString().replace(/GMT$/, "+0000");

// A file name parameter: plain ASCII in quotes, otherwise RFC 2231 with an encoded-word fallback.
// RFC 2231 keeps ' ( ) and * for its own syntax, so they are escaped as well. Each goes on lines
// of its own: the fallback's words one a line inside its quotes, and the RFC 2231 value in
// numbered pieces (key*0*, key*1*, ...), cut between escapes.
const extValue = s => encodeURIComponent(s).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
function nameParams(name, key) {
  const n = String(name || "attachment").replace(/[\r\n]/g, " ");
  if (ASCII.test(n)) return `${key}="${n.replace(/["\\]/g, "\\$&")}"`;
  const pieces = [], value = `utf-8''${extValue(n)}`;
  for (let i = 0; i < value.length;) {
    let end = Math.min(value.length, i + 60);
    if (value[end - 1] === "%") end -= 1; else if (value[end - 2] === "%") end -= 2;
    pieces.push(value.slice(i, end)); i = end;
  }
  return `${CRLF} ${key}="${encodedWords(n, key.length + 3)}";` + pieces.map((p, i) => `${CRLF} ${key}*${i}*=${p}`).join(";");
}

// ---------- entities ----------
// Each entity is its headers, a blank line and its content; a multipart entity holds others.
const entity = (headers, content) => headers.join(CRLF) + CRLF + CRLF + content;

function textEntity(type, text) {
  return entity([`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: quoted-printable"], quotedPrintable(text));
}

// A message's source as an attached message carries it: RFC 2046 lets that be 7bit or 8bit, never
// base64, so the source goes as its own lines, each ended by CRLF. { bytes, eight }: the lines,
// and whether a byte is past ASCII; null for a source no server would carry so (a NUL, or a line
// over 998 octets).
function messageLines(bytes) {
  const out = new Uint8Array(bytes.length * 2);
  let n = 0, line = 0, eight = false;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 13 || b === 10) { out[n++] = 13; out[n++] = 10; line = 0; if (b === 13 && bytes[i + 1] === 10) i++; continue; }
    if (b === 0 || ++line > 998) return null;
    if (b > 127) eight = true;
    out[n++] = b;
  }
  return { bytes: out.subarray(0, n), eight };
}

// file: a File, or { name, type, bytes: Uint8Array }. An attached message (message/rfc822) keeps
// its own bytes: they go into raws, and the entity holds token(i) where the message puts them
// (build). One that cannot go as lines goes base64 as a plain file, which mail programs still
// open by its name (.eml).
async function fileEntity(file, { inline = false, contentId = null, raws = null, token = null } = {}) {
  const bytes = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(await file.arrayBuffer());
  let type = /^[\w.+-]+\/[\w.+-]+$/.test(file.type || "") ? file.type : "application/octet-stream";
  const lines = type.toLowerCase() === "message/rfc822" && raws ? messageLines(bytes) : null;
  if (type.toLowerCase() === "message/rfc822" && !lines) type = "application/octet-stream";
  const headers = [
    `Content-Type: ${type}; ${nameParams(file.name, "name")}`,
    `Content-Transfer-Encoding: ${lines ? (lines.eight ? "8bit" : "7bit") : "base64"}`,
    `Content-Disposition: ${inline ? "inline" : "attachment"}; ${nameParams(file.name, "filename")}; size=${bytes.length}`,
  ];
  if (contentId) headers.push(`Content-ID: <${String(contentId).replace(/[<>\s]/g, "")}>`);
  if (!lines) return entity(headers, base64Lines(bytes));
  raws.push(lines.bytes);
  return entity(headers, token(raws.length - 1));
}

const boundary = () => `=_${crypto.randomUUID()}`;
// type: the type of the first part, which multipart/related names (RFC 2387)
function multipart(subtype, parts, type = null) {
  const b = boundary();
  return entity([`Content-Type: multipart/${subtype};${CRLF} boundary="${b}"${type ? `;${CRLF} type="${type}"` : ""}`], parts.map(p => `--${b}${CRLF}${p}${CRLF}`).join("") + `--${b}--${CRLF}`);
}

// ---------- the message ----------
// m: { from, replyTo, to, cc, bcc: [{ name, email }], subject, date, messageId, inReplyTo, references,
//   html | text, inline: [{ file, contentId }], files: File[], extra: [{ name, type, bytes }], auto }
// auto: "auto-replied" or "auto-generated" for a message a rule sends by itself (RFC 3834), so the
// recipient's own automatic replies leave it alone.
// Returns the message bytes. A plain or HTML body alone, with its inline images in a related
// entity, and with files in a mixed one. The text is UTF-8; an attached message's bytes go in
// where its token stands, which nothing else written can hold (a control character around a
// random id).
export async function build(m) {
  const salt = crypto.randomUUID(), raws = [], token = i => `\u0001${salt}:${i}\u0001`;
  let body = m.html != null ? textEntity("text/html", m.html) : textEntity("text/plain", m.text || "");
  if (m.inline?.length) body = multipart("related", [body, ...await Promise.all(m.inline.map(i => fileEntity(i.file, { inline: true, contentId: i.contentId })))], m.html != null ? "text/html" : "text/plain");
  const files = [...(m.files || []), ...(m.extra || [])];
  if (files.length) body = multipart("mixed", [body, ...await Promise.all(files.map(f => fileEntity(f, { raws, token })))]);
  const headers = [`From: ${formatAddress(m.from)}`];
  if (m.to?.length) headers.push(`To: ${addressList(m.to)}`);
  if (m.cc?.length) headers.push(`Cc: ${addressList(m.cc)}`);
  if (m.bcc?.length) headers.push(`Bcc: ${addressList(m.bcc)}`);
  if (m.replyTo?.email && m.replyTo.email !== m.from?.email) headers.push(`Reply-To: ${formatAddress(m.replyTo)}`);
  headers.push(`Subject: ${headerText(String(m.subject || "").replace(/[\r\n]+/g, " "), 9)}`);
  headers.push(`Date: ${m.date || rfcDate()}`);
  headers.push(`Message-ID: <${m.messageId || `${crypto.randomUUID()}@baltazar-mail`}>`);
  if (m.inReplyTo) headers.push(`In-Reply-To: ${m.inReplyTo}`);
  if (m.references) headers.push(`References: ${String(m.references).replace(/\s+/g, `${CRLF} `)}`);
  if (m.auto === "auto-replied" || m.auto === "auto-generated") headers.push(`Auto-Submitted: ${m.auto}`);
  headers.push("MIME-Version: 1.0");
  const text = headers.join(CRLF) + CRLF + body;
  if (!raws.length) return enc.encode(text);
  const pieces = text.split(new RegExp(`\u0001${salt}:(\\d+)\u0001`)).map((p, k) => k % 2 ? raws[Number(p)] : enc.encode(p));
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  pieces.reduce((at, p) => { out.set(p, at); return at + p.length; }, 0);
  return out;
}

// ---------- address headers ----------
function decodeWords(s) {
  return String(s || "").replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=(\s+(?==\?))?/gi, (m, cs, e, text) => {
    try {
      const bin = e.toLowerCase() === "b" ? atob(text) : text.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16)));
      let dec; try { dec = new TextDecoder(cs); } catch { dec = new TextDecoder(); }
      return dec.decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    } catch { return m; }
  });
}

// Splits an address list on commas outside quotes, comments and angle brackets. A group's name
// (up to its colon) is dropped and its semicolon ends it.
function splitList(s) {
  const out = [];
  let cur = "", q = false, depth = 0, angle = false, hasAddr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && (q || depth)) { cur += ch + (s[i + 1] || ""); i++; continue; }
    if (q) { if (ch === '"') q = false; cur += ch; continue; }
    if (depth) { if (ch === "(") depth++; else if (ch === ")") depth--; continue; }
    if (ch === '"') { q = true; cur += ch; continue; }
    if (ch === "(") { depth = 1; continue; }
    if (ch === "<") angle = true; else if (ch === ">") angle = false;
    if (ch === "@" || ch === "<") hasAddr = true;
    if (!angle && ch === ":" && !hasAddr) { cur = ""; continue; }
    if (!angle && (ch === "," || ch === ";")) { out.push(cur); cur = ""; hasAddr = false; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

const unquote = s => s.trim().replace(/^"(.*)"$/s, "$1").replace(/\\(.)/g, "$1").trim();

// "Name" <a@b>, a@b, <a@b>, =?utf-8?B?...?= <a@b>, Group: a@b, c@d; -> [{ name, email }]
// An entry that is not one address (several inside one pair of angle brackets, say) is left out,
// so a name never stands for recipients the reader does not see.
export function parseAddresses(header) {
  const out = [];
  for (const item of splitList(String(header || ""))) {
    const m = item.match(/^(.*)<([^<>]*)>\s*$/s);
    const email = (m ? m[2] : item).trim().replace(/^mailto:/i, "").replace(/\s+/g, "");
    if (!ADDR_SPEC.test(email)) continue;
    const name = m ? decodeWords(unquote(m[1])) : "";
    out.push(name ? { name, email } : { name: "", email });
  }
  return out;
}

// The address part of a Message-ID or In-Reply-To header, with its angle brackets.
export const messageIdOf = v => { const m = String(v || "").match(/<[^<>\s]+>/); return m ? m[0] : ""; };

// The headers that chain a reply to its original: In-Reply-To is the original's Message-ID, and
// References its own References followed by that id. Only message ids are carried over. A long
// chain keeps its first id and its newest ones, as mail clients do, and an id too long for a
// header line is left out, so no header of the original, whatever its size, makes the reply one
// the server refuses.
const ID_MAX = 250, REFS_MAX = 20;
export function replyHeaders(messageId, references) {
  const own = messageIdOf(messageId);
  let ids = String(references || "").match(/<[^<>\s]+>/g) || [];
  if (own && ids.at(-1) !== own) ids.push(own);
  ids = ids.filter(id => id.length <= ID_MAX);
  if (ids.length > REFS_MAX) ids = [ids[0], ...ids.slice(1 - REFS_MAX)];
  return { inReplyTo: own && own.length <= ID_MAX ? own : undefined, references: ids.length ? ids.join(" ") : undefined };
}
