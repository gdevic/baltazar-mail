// Minimal MIME reader: pulls one attachment's bytes out of a raw RFC 822 message, and reads a
// message's own text and files: an attached message for the viewer, a reopened draft's own text
// for the composer. Parts are numbered the IMAP way (1, 2, 2.1, ...), which is how Yahoo's partId
// counts them.

const latin1 = bytes => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return s;
};

// Limits that keep a hostile message from making parsing slow: every search stays inside its own
// part, header blocks are bounded, and so are the number of parts and the nesting depth.
const HEADER_MAX = 256 * 1024, MAX_PARTS = 1000, MAX_DEPTH = 16;

function head(s, start, end) {
  // a part that starts with its blank line has no headers
  if (s.startsWith("\r\n", start)) return { headers: {}, bodyStart: start + 2 };
  if (s[start] === "\n") return { headers: {}, bodyStart: start + 1 };
  const block = s.slice(start, Math.min(end, start + HEADER_MAX));
  const a = block.indexOf("\r\n\r\n"), b = block.indexOf("\n\n");
  let he = end, bs = end;
  if (a >= 0 && (b < 0 || a < b)) { he = start + a; bs = he + 4; }
  else if (b >= 0) { he = start + b; bs = he + 2; }
  const headers = {};
  for (const line of s.slice(start, he).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const c = line.indexOf(":");
    if (c > 0) { const k = line.slice(0, c).trim().toLowerCase(); if (!(k in headers)) headers[k] = line.slice(c + 1).trim(); }
  }
  return { headers, bodyStart: bs };
}

// The top-level headers of a message's source (the whole of it, or as much as holds them): each
// lowercased name with its first value, unfolded, its encoded words decoded and its 8-bit text read
// as UTF-8 where it is that (rawUtf8). What a rule's conditions read of a message (rulerun.js).
export function topHeaders(bytes) {
  const s = latin1(bytes), { headers } = head(s, 0, s.length);
  for (const k of Object.keys(headers)) headers[k] = decodeWords(rawUtf8(headers[k]));
  return headers;
}

// "type/sub; a=1; b*=utf-8''x%20y; c*0=..; c*1=.." -> { value, params }. A parameter given both
// plainly and in RFC 2231 form (filename and filename*) takes the RFC 2231 value; the plain one is
// the fallback for clients that cannot read the other.
function parseParams(v) {
  const out = { value: "", params: {} };
  const parts = []; let cur = "", q = false;
  for (const ch of v || "") {
    if (ch === '"') { q = !q; cur += ch; }
    else if (ch === ";" && !q) { parts.push(cur); cur = ""; }
    else cur += ch;
  }
  parts.push(cur);
  out.value = parts.shift().trim().toLowerCase();
  const pieces = {}, plain = {};
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    let k = p.slice(0, eq).trim().toLowerCase(), val = p.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1).replace(/\\(.)/g, "$1");
    const m = k.match(/^([^*]+)(?:\*(\d+))?(\*)?$/);
    if (!m) continue;
    if (m[2] === undefined && !m[3]) { if (!(m[1] in plain)) plain[m[1]] = val; continue; }
    (pieces[m[1]] ||= []).push({ n: Number(m[2] || 0), enc: !!m[3], val });
  }
  for (const [k, list] of Object.entries(pieces)) {
    list.sort((x, y) => x.n - y.n);
    let charset = null;
    const bytes = [];
    const add = t => { for (let j = 0; j < t.length; j++) bytes.push(t.charCodeAt(j) & 255); };   // no spread: a value can be huge
    for (const [i, p] of list.entries()) {
      let val = p.val;
      if (p.enc) {
        if (i === 0) { const m = val.match(/^([^']*)'[^']*'(.*)$/); if (m) { charset = m[1] || "utf-8"; val = m[2]; } }
        add(unescape(val));
      } else add(val);
    }
    out.params[k] = charset ? decodeBytes(new Uint8Array(bytes), charset) : list.map(p => p.val).join("");
  }
  for (const [k, val] of Object.entries(plain)) if (!(k in out.params)) out.params[k] = val;
  return out;
}

function decodeBytes(bytes, charset) {
  try { return new TextDecoder(charset || "utf-8").decode(bytes); }
  catch { return new TextDecoder("utf-8").decode(bytes); }
}

// RFC 2047 encoded words, as seen in attachment names.
function decodeWords(s) {
  return String(s || "").replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=(\s+(?==\?))?/gi, (m, cs, enc, text) => {
    try {
      const bin = enc.toLowerCase() === "b" ? atob(text) : text.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16)));
      return decodeBytes(Uint8Array.from(bin, c => c.charCodeAt(0)), cs);
    } catch { return m; }
  });
}

function splitParts(s, start, end, boundary) {
  const delim = "--" + boundary, out = [];
  const region = s.slice(start, end);                 // searches cannot run past this part
  const find = from => {
    for (let k = from - start; ;) {
      k = region.indexOf(delim, k);
      if (k < 0) return -1;
      // a delimiter starts a line and ends it (after an optional closing "--"): --X is not --X-1
      const after = region.slice(k + delim.length, k + delim.length + 2) === "--" ? k + delim.length + 2 : k + delim.length;
      if ((k === 0 || region[k - 1] === "\n") && /^[ \t]*(\r?\n|$)/.test(region.slice(after, after + 80))) return start + k;
      k += delim.length;
    }
  };
  let cur = -1, k = find(start), closed = false;
  while (k >= 0 && out.length < MAX_PARTS) {
    if (cur >= 0) { let e = k; if (s[e - 1] === "\n") e--; if (s[e - 1] === "\r") e--; out.push([cur, Math.max(cur, e)]); }
    if (s.startsWith("--", k + delim.length)) { closed = true; break; }
    const nl = s.indexOf("\n", k);
    cur = nl < 0 || nl >= end ? end : nl + 1;
    k = find(cur);
  }
  if (!closed && cur >= 0 && cur < end) out.push([cur, end]);
  return out;
}

// Each leaf part, in order; root marks the first part of a multipart/related, the one its other
// parts are shown in.
function walk(s, start, end, num, out, depth = 0, root = false) {
  if (out.length >= MAX_PARTS) return;
  const { headers, bodyStart } = head(s, start, end);
  const ct = parseParams(headers["content-type"] || "text/plain");
  if (ct.value.startsWith("multipart/") && ct.params.boundary && depth < MAX_DEPTH) {
    splitParts(s, bodyStart, end, ct.params.boundary).forEach(([a, b], i) => walk(s, a, b, num ? `${num}.${i + 1}` : String(i + 1), out, depth + 1, ct.value === "multipart/related" && i === 0));
    return;
  }
  const cd = parseParams(headers["content-disposition"] || "");
  const inner = ct.value === "message/rfc822" && depth < MAX_DEPTH;
  out.push({
    partId: num || "1", type: ct.value, start: bodyStart, end,
    encoding: (headers["content-transfer-encoding"] || "").trim().toLowerCase(),
    filename: decodeWords(rawUtf8(cd.params.filename || ct.params.name || "")),
    charset: ct.params.charset || "", attachment: cd.value === "attachment",
    cid: (headers["content-id"] || "").replace(/^\s*<|>\s*$/g, "").trim(), root,
  });
  // A forwarded message's own parts are numbered under it, the IMAP way: 2.1, 2.2, ...
  if (inner) walkMessage(s, bodyStart, end, num || "1", out, depth + 1);
}

function walkMessage(s, start, end, num, out, depth) {
  const { headers, bodyStart } = head(s, start, end);
  const ct = parseParams(headers["content-type"] || "text/plain");
  if (ct.value.startsWith("multipart/") && ct.params.boundary) {
    splitParts(s, bodyStart, end, ct.params.boundary).forEach(([a, b], i) => walk(s, a, b, `${num}.${i + 1}`, out, depth + 1, ct.value === "multipart/related" && i === 0));
  } else walk(s, start, end, `${num}.1`, out, depth + 1);
}

// Header text is read byte for byte; a name some clients write as raw UTF-8 is decoded as such
// when it is valid UTF-8, and left as it is otherwise.
function rawUtf8(v) {
  if (!/[\x80-\xff]/.test(v) || /[^\x00-\xff]/.test(v)) return v;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(v, c => c.charCodeAt(0))); } catch { return v; }
}

export function listParts(bytes) {
  const s = latin1(bytes), out = [];
  walk(s, 0, s.length, "", out);
  return { s, parts: out };
}

// Base64 as senders write it: what is not in the alphabet is dropped, and padding with more text
// after it ends a block, since some senders encode and pad each block of a file on its own (and
// a soft line break leaves an "=" in the text), so each block is decoded by itself. A block that
// ends one character into a group carries no byte in it.
function base64(text) {
  let bin = "";
  for (const block of text.replace(/[^A-Za-z0-9+/=]/g, "").split(/(?<==)(?=[A-Za-z0-9+/])/)) {
    const b = block.replace(/=+$/, "");
    bin += atob(b.length % 4 === 1 ? b.slice(0, -1) : b);
  }
  return bin;
}

function decodeBody(s, p) {
  const body = s.slice(p.start, p.end);
  let bin;
  if (p.encoding === "base64") bin = base64(body);
  // quoted-printable: whitespace at a line end is padding, also after a soft break's "="
  else if (p.encoding === "quoted-printable") bin = body.replace(/=[ \t]*\r?\n/g, "").replace(/[ \t]+(?=\r?\n|$)/g, "").replace(/=([0-9A-Fa-f]{2})/g, (x, h) => String.fromCharCode(parseInt(h, 16)));
  else bin = body;
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// A filename as it is compared: in one Unicode form, trimmed, without regard to case.
export const norm = n => String(n || "").normalize("NFC").trim().toLowerCase();

// Whether a file of a message, as the adapters list them (type and subtype), is a message it
// carries: an attached .eml.
export const isMessageFile = a => String(a?.type || "").toLowerCase() === "message" && String(a?.subtype || "").toLowerCase() === "rfc822";
// A message's files without the parts of a message it carries: Yahoo lists those as files of the
// message as well (part 18.2 under the attached message 18), but they are that message's, which
// names them when it is previewed, and a draft or a forward that took them as its own would send
// them twice.
export function ownFiles(list) {
  const inner = (list || []).filter(a => isMessageFile(a) && a.partId).map(a => `${a.partId}.`);
  return inner.length ? list.filter(a => !inner.some(p => String(a.partId ?? "").startsWith(p))) : list;
}

// The part Yahoo calls partId, cross-checked by filename (some servers number differently).
export function extract(parsed, partId, filename) {
  const { s, parts } = parsed;
  let p = parts.find(x => x.partId === String(partId));
  if (filename && (!p || norm(p.filename) !== norm(filename))) p = parts.find(x => norm(x.filename) === norm(filename)) || p;
  if (!p) throw new Error("attachment not found in message source");
  return { bytes: decodeBody(s, p), type: p.type, filename: p.filename };
}

// A message's source as a reader shows it (an attached message, .eml): its top headers
// (topHeaders); its text, from its parts that are text and not files, HTML where it has some
// (html, else null) and plain otherwise (text); the pictures its HTML shows by Content-ID
// ({ cid, type, bytes }); and the names of the files it carries. A related group's root that is
// text is text whatever name or disposition the sender gave it. The parts of a message it
// carries in turn are that message's, so they are left out, and it is one of its files.
export function readMessage(bytes) {
  const headers = topHeaders(bytes), { s, parts } = listParts(bytes);
  const nested = parts.filter(p => p.type === "message/rfc822").map(p => `${p.partId}.`);
  const own = parts.filter(p => !nested.some(n => p.partId.startsWith(n)));
  const file = p => !(p.root && (p.type === "text/html" || p.type === "text/plain")) && (!!p.filename || p.attachment);
  const texts = type => own.filter(p => p.type === type && !file(p)).map(p => decodeBytes(decodeBody(s, p), p.charset));
  const html = texts("text/html"), text = texts("text/plain");
  const shown = html.join("\n").toLowerCase();
  const images = own.filter(p => p.cid && p.type.startsWith("image/") && shown.includes(`cid:${p.cid.toLowerCase()}`)).map(p => ({ cid: p.cid, type: p.type, bytes: decodeBody(s, p) }));
  const files = own.filter(p => file(p) && !images.some(i => i.cid === p.cid)).map(p => p.filename || "Untitled");
  return { headers, html: html.length ? html.join("\n") : null, text: text.join("\n"), images, files };
}

// The HTML of readMessage with the pictures it shows by Content-ID (its images) in place, as
// data: URLs.
export function withPictures(html, images) {
  const b64 = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
  const literal = s => s.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  for (const img of images) html = html.replace(new RegExp("cid:" + literal(img.cid), "gi"), "data:" + img.type + ";base64," + b64(img.bytes));
  return html;
}
