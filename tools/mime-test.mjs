// Attachment names as mail clients write them, through ext/mime.js. node tools/mime-test.mjs
import { listParts, extract, topHeaders, readMessage, ownFiles, withPictures } from "../ext/mime.js";

let fail = 0;
const ok = (cond, what) => { if (!cond) { fail++; console.log("FAIL", what); } };
const message = disposition => new TextEncoder().encode("From: a@x\r\nContent-Type: multipart/mixed; boundary=\"B\"\r\n\r\n" +
  "--B\r\nContent-Type: text/plain\r\n\r\nbody\r\n" +
  `--B\r\nContent-Type: application/pdf\r\nContent-Disposition: ${disposition}\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--B--\r\n`);
const name = disposition => listParts(message(disposition)).parts[1]?.filename;

ok(name(`attachment; filename="resume.pdf"; filename*=utf-8''r%C3%A9sum%C3%A9.pdf`) === "résumé.pdf", "filename* wins over filename: " + name(`attachment; filename="resume.pdf"; filename*=utf-8''r%C3%A9sum%C3%A9.pdf`));
ok(name(`attachment; filename*=utf-8''r%C3%A9sum%C3%A9.pdf; filename="resume.pdf"`) === "résumé.pdf", "in either order");
ok(name(`attachment;\r\n filename*0*=utf-8''Quarterly%20; filename*1*=r%C3%A9port; filename*2=.pdf`) === "Quarterly réport.pdf", "continuations joined and decoded: " + name(`attachment;\r\n filename*0*=utf-8''Quarterly%20; filename*1*=r%C3%A9port; filename*2=.pdf`));
ok(name(`attachment; filename="plain \\"quoted\\".pdf"`) === 'plain "quoted".pdf', "plain quoted name with escapes");
ok(name(`attachment; filename="=?UTF-8?B?w6l0w6kucGRm?="`) === "été.pdf", "RFC 2047 encoded word: " + name(`attachment; filename="=?UTF-8?B?w6l0w6kucGRm?="`));
ok(name(`attachment`) === "", "no name");
// a huge RFC 2231 parameter decodes instead of overflowing the stack
{
  let got; try { got = name(`attachment; filename*=utf-8''${"a".repeat(300000)}.pdf`); } catch (e) { got = e.name; }
  ok(got?.length === 300004, "huge RFC 2231 parameter: " + String(got).slice(0, 40));
}

{
  const enc = t => new TextEncoder().encode(t);
  const dec = b => new TextDecoder().decode(b);
  // a boundary that is a prefix of a nested one does not cut the outer part short
  const nested = enc("Content-Type: multipart/mixed; boundary=\"X\"\r\n\r\n--X\r\nContent-Type: multipart/related; boundary=\"X-1\"\r\n\r\n" +
    "--X-1\r\nContent-Type: text/html\r\n\r\n<p>hi</p>\r\n--X-1\r\nContent-Type: image/png; name=\"a.png\"\r\nContent-Transfer-Encoding: base64\r\n\r\nUE5H\r\n--X-1--\r\n" +
    "--X\r\nContent-Type: application/pdf; name=\"b.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--X--\r\n");
  const np = listParts(nested);
  ok(np.parts.map(p => p.partId).join() === "1.1,1.2,2" && dec(extract(np, "1.2", "a.png").bytes) === "PNG" && dec(extract(np, "2", "b.pdf").bytes) === "%PDF",
    "--X does not match --X-1: " + np.parts.map(p => `${p.partId}:${p.filename}`).join());
  // quoted-printable: trailing spaces on a line are padding; a soft break may carry them too
  const qp = listParts(enc("Content-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nline one   \r\nsoft=  \r\nbreak=3D\r\n"));
  ok(dec(extract(qp, "1").bytes) === "line one\r\nsoftbreak=\r\n", "quoted-printable whitespace: " + JSON.stringify(dec(extract(qp, "1").bytes)));
  // a part with no headers starts with its blank line; its first paragraph is body
  const bare = listParts(enc("Content-Type: multipart/mixed; boundary=\"B\"\r\n\r\n--B\r\n\r\nFirst paragraph.\r\n\r\nSecond.\r\n--B--\r\n"));
  ok(dec(extract(bare, "1").bytes) === "First paragraph.\r\n\r\nSecond.", "headerless part keeps its first paragraph: " + JSON.stringify(dec(extract(bare, "1").bytes)));
  // a raw UTF-8 filename (no encoding, as some clients send) reads as UTF-8
  ok(name(`attachment; filename="résumé.pdf"`) === "résumé.pdf", "raw UTF-8 name: " + name(`attachment; filename="résumé.pdf"`));
  // attachments of a forwarded message (message/rfc822) are reached
  const fwd = listParts(enc("Content-Type: multipart/mixed; boundary=\"O\"\r\n\r\n--O\r\nContent-Type: text/plain\r\n\r\nsee below\r\n" +
    "--O\r\nContent-Type: message/rfc822\r\n\r\nSubject: inner\r\nContent-Type: multipart/mixed; boundary=\"I\"\r\n\r\n--I\r\nContent-Type: text/plain\r\n\r\ninner body\r\n" +
    "--I\r\nContent-Type: application/pdf; name=\"inner.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--I--\r\n--O--\r\n"));
  ok(fwd.parts.some(p => p.partId === "2.2" && p.filename === "inner.pdf") && dec(extract(fwd, "2.2", "inner.pdf").bytes) === "%PDF" && fwd.parts.some(p => p.partId === "2" && p.type === "message/rfc822"),
    "attachments inside a forwarded message: " + fwd.parts.map(p => `${p.partId}:${p.type}:${p.filename}`).join());
}
// base64 as senders write it: each block padded on its own, a soft break, too much padding
{
  const fs = await import("node:fs");
  const file = fs.readFileSync(new URL("./fixtures/budget.xlsx", import.meta.url));
  const part = b64 => listParts(new TextEncoder().encode(`Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64}\r\n`));
  const bytesOf = b64 => Buffer.from(extract(part(b64), "1").bytes);
  for (const size of [8192, 4096, 1000]) {
    const blocks = [];
    for (let i = 0; i < file.length; i += size) blocks.push(file.subarray(i, i + size).toString("base64"));
    ok(bytesOf(blocks.join("\r\n")).equals(file), `blocks of ${size} bytes, each padded, decode to the file`);
  }
  const text = b64 => bytesOf(b64).toString("latin1");
  const odd = ["QQ==\r\nQUJD", "QUJD=\r\nREVG", "QUI==", "QUJD\r\nREVG"];
  ok(JSON.stringify(odd.map(text)) === JSON.stringify(["AABC", "ABCDEF", "AB", "ABCDEF"]), "padding inside the text, a soft break and too much padding: " + JSON.stringify(odd.map(text)));
}
// A message's own headers, as a rule reads them: folded lines joined, encoded words and 8-bit UTF-8
// decoded, the first of a header given twice, CRLF or LF lines, and nothing of the body.
{
  const enc = s => new TextEncoder().encode(s);
  const h = topHeaders(enc("Received: one\r\nReceived: two\r\nList-Id: \"Dev list\"\r\n <dev.example.org>\r\nSubject: =?UTF-8?B?w6l0w6k=?=\r\nX-Name: Ž\r\n\r\nList-Id: not a header\r\n"));
  ok(JSON.stringify(h) === JSON.stringify({ received: "one", "list-id": '"Dev list" <dev.example.org>', subject: "été", "x-name": "Ž" }), "top headers: " + JSON.stringify(h));
  const lf = topHeaders(enc("Precedence: bulk\nAuto-Submitted: auto-generated\n\nbody"));
  ok(lf.precedence === "bulk" && lf["auto-submitted"] === "auto-generated" && Object.keys(lf).length === 2, "LF lines: " + JSON.stringify(lf));
  const cut = topHeaders(enc("List-Id: <a.b>\r\nX-Cut: half"));
  ok(cut["list-id"] === "<a.b>" && cut["x-cut"] === "half", "the start of a source alone: " + JSON.stringify(cut));
}
// An attached message as a reader shows it: its headers, its HTML (read in its charset, its
// quoted-printable undone), its pictures by Content-ID, its files by name, and nothing of a
// message it carries but that message's name
{
  const src = new TextEncoder().encode("From: =?utf-8?B?w4l2YQ==?= <eva@x.com>\r\nTo: me@y.com\r\nSubject: Plan\r\nDate: Thu, 26 Nov 2026 07:30:33 -0800\r\n" +
    'Content-Type: multipart/mixed; boundary="M"\r\n\r\n--M\r\nContent-Type: multipart/related; boundary="R"\r\n\r\n' +
    '--R\r\nContent-Type: multipart/alternative; boundary="A"\r\n\r\n--A\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nplain\r\n' +
    '--A\r\nContent-Type: text/html; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n<p>caf=E9 <img src=3D"cid:p1@x"></p>=\r\n<p>end</p>\r\n--A--\r\n' +
    "--R\r\nContent-Type: image/png\r\nContent-ID: <p1@x>\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw==\r\n--R--\r\n" +
    '--M\r\nContent-Type: application/pdf; name="a.pdf"\r\nContent-Disposition: attachment; filename="a.pdf"\r\n\r\n%PDF\r\n' +
    '--M\r\nContent-Type: message/rfc822; name="old.eml"\r\nContent-Disposition: attachment; filename="old.eml"\r\n\r\nSubject: Old\r\nContent-Type: text/html\r\n\r\n<p>old text</p>\r\n--M--\r\n');
  const m = readMessage(src);
  ok(m.headers.from === "Éva <eva@x.com>" && m.headers.subject === "Plan" && m.headers.to === "me@y.com", "its headers, encoded words decoded: " + JSON.stringify(m.headers));
  ok(m.html === '<p>café <img src="cid:p1@x"></p><p>end</p>' && m.text === "plain", "its HTML read in its charset, and its plain text: " + JSON.stringify([m.html, m.text]));
  ok(m.images.length === 1 && m.images[0].cid === "p1@x" && m.images[0].type === "image/png" && m.images[0].bytes.length === 4, "the picture its HTML shows: " + JSON.stringify(m.images.map(i => [i.cid, i.type, i.bytes.length])));
  ok(JSON.stringify(m.files) === '["a.pdf","old.eml"]', "its files, the message it carries among them, and not that message's own text: " + JSON.stringify(m.files));
  const shown = withPictures(m.html, m.images);
  ok(shown === '<p>café <img src="data:image/png;base64,iVBORw=="></p><p>end</p>', "its HTML with its picture in place: " + shown);
  const plain = readMessage(new TextEncoder().encode("Subject: Hi\r\n\r\njust text\r\n"));
  ok(plain.html === null && plain.text === "just text\r\n" && !plain.files.length, "a message of plain text alone: " + JSON.stringify(plain));
}
// A related group's root is its text whatever name or disposition the sender gave it, as HEP sends
// its invoices; a named HTML part elsewhere stays a file
for (const disposition of ["inline", "attachment"]) {
  const m = readMessage(new TextEncoder().encode('Subject: Dostava\r\nContent-Type: multipart/mixed; boundary="M"\r\n\r\n--M\r\nContent-Type: multipart/related; boundary="R"\r\n\r\n' +
    `--R\r\nContent-Type: text/html; charset=utf-8; name="main_html.htm"\r\nContent-Disposition: ${disposition}; filename="main_html.htm"\r\n\r\n<p>Postovani <img src="cid:slika.bmp"></p>\r\n` +
    '--R\r\nContent-Type: image/jpg; name="slika.bmp"\r\nContent-ID: <slika.bmp>\r\nContent-Transfer-Encoding: base64\r\n\r\n/9j/\r\n--R--\r\n' +
    '--M\r\nContent-Type: application/pdf; name="R1.PDF"\r\nContent-Disposition: attachment; filename="R1.PDF"\r\n\r\n%PDF\r\n' +
    '--M\r\nContent-Type: text/html; name="page.htm"\r\nContent-Disposition: attachment; filename="page.htm"\r\n\r\n<p>file</p>\r\n--M--\r\n'));
  ok(m.html === '<p>Postovani <img src="cid:slika.bmp"></p>' && m.images.length === 1 && m.images[0].cid === "slika.bmp" && JSON.stringify(m.files) === '["R1.PDF","page.htm"]',
    `a named HTML root of a related group (${disposition}) is the text: ` + JSON.stringify([m.html, m.images.map(i => i.cid), m.files]));
}
// The files of a message without the parts of a message it carries, which Yahoo lists as well
{
  const f = (partId, filename, type = "text", subtype = "plain") => ({ partId, filename, type, subtype });
  const list = [f("2", "a.pdf", "application", "pdf"), f("18", "fwd.eml", "message", "rfc822"), f("18.2", "agenda.txt"), f("180", "b.txt"), f("22", "agenda.txt")];
  ok(JSON.stringify(ownFiles(list).map(a => a.partId)) === '["2","18","180","22"]', "an attached message's parts are left out, and nothing else: " + JSON.stringify(ownFiles(list).map(a => a.partId)));
  const plain = [f("2", "a.txt"), f("3", "b.txt")];
  ok(ownFiles(plain) === plain, "a list with no attached message is the same list");
}
console.log(fail ? `${fail} FAIL` : "PASS");
process.exit(fail ? 1 : 0);
