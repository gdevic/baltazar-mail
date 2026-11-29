// Golden values for display text from mail in ext/text.js, and for inertHtml (ext/inert.js).
import assert from "node:assert/strict";
import { esc, inertHtml, noBidi } from "../ext/text.js";

assert.equal(noBidi("inv‮fdp.exe"), "invfdp.exe");
assert.equal(noBidi("‪‫‬‭‮⁦⁧⁨⁩"), "");
assert.equal(noBidi("שלום ‏abc"), "שלום ‏abc");      // letters and marks stay
assert.equal(noBidi(null), "");
assert.equal(esc(`<a href="x">&'‮</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");

// inertHtml: [given, golden value]; each on... attribute of a tag is renamed, and nothing else changes
const INERT = [
  ['<div onclick="a()">x</div>', '<div x-onclick="a()">x</div>'],
  ["<img src=x onerror=a()>", "<img src=x x-onerror=a()>"],
  [`<IMG SRC="x" OnError='a()'>`, `<IMG SRC="x" x-OnError='a()'>`],
  ["<body onload=a onunload=b>", "<body x-onload=a x-onunload=b>"],
  ["<a/onclick=x>", "<a/x-onclick=x>"],                                          // a / parts attributes as a space does
  ['<a href="x"onclick=y>', '<a href="x"x-onclick=y>'],                          // as does the end of a quoted value
  ["<a title='x' onmouseover>", "<a title='x' x-onmouseover>"],                  // no value
  ["<a\n\tonclick\n=\n'x'>", "<a\n\tx-onclick\n=\n'x'>"],
  ['<div data-on="x" on="z" =onclick=y>', '<div data-on="x" x-on="z" =onclick=y>'], // "=onclick" is a name of its own
  ['<!DOCTYPE html><body onload="x">', '<!DOCTYPE html><body x-onload="x">'],
  ['<div onclick="x', '<div x-onclick="x'],                                      // the input ends in the tag
  // in a value or in text, an on...= is no attribute
  ['<a title="b onclick=c >">t onclick=d</a>', '<a title="b onclick=c >">t onclick=d</a>'],
  ["a < b onclick=c, 1<2 onclick=x", "a < b onclick=c, 1<2 onclick=x"],
  // comments, bogus comments and raw text hold no tags
  ["<!-- <a onclick=x> --><b onclick=y>", "<!-- <a onclick=x> --><b x-onclick=y>"],
  ["<!-- a --!><b onclick=y>", "<!-- a --!><b x-onclick=y>"],
  ["<!--><a onclick=x>", "<!--><a x-onclick=x>"],
  ["<!---><a onclick=x>", "<!---><a x-onclick=x>"],
  ["<!-- <a onclick=x>", "<!-- <a onclick=x>"],
  ["<?x <a onclick=x>?><b onclick=y>", "<?x <a onclick=x>?><b x-onclick=y>"],
  ["</ <a onclick=x>><b onclick=y>", "</ <a onclick=x>><b x-onclick=y>"],
  [`<script>if (a<b && "<i onclick=x>") {}</script><i onclick=y>`, `<script>if (a<b && "<i onclick=x>") {}</script><i x-onclick=y>`],
  [`<STYLE>p:after{content:"<b onclick=x>"}</style ><b onclick=y>`, `<STYLE>p:after{content:"<b onclick=x>"}</style ><b x-onclick=y>`],
  ["<textarea><i onclick=x></textarea><title><i onclick=x></title><i onclick=y>", "<textarea><i onclick=x></textarea><title><i onclick=x></title><i x-onclick=y>"],
  ["<script><i onclick=x>", "<script><i onclick=x>"],
  ["<plaintext><b onclick=x>", "<plaintext><b onclick=x>"],
  ["<noscript><img onerror=x></noscript>", "<noscript><img x-onerror=x></noscript>"],   // markup where DOMPurify parses
  // in svg and math a style or title holds markup
  ["<svg><style><img src onerror=x></style></svg><style><i onclick=x></style>", "<svg><style><img src x-onerror=x></style></svg><style><i onclick=x></style>"],
  ["<svg/><style><i onclick=x></style>", "<svg/><style><i onclick=x></style>"],
  ["<math><title><i onclick=x></title></math>", "<math><title><i x-onclick=x></title></math>"],
  ["", ""], ["plain text, based on nothing", "plain text, based on nothing"],
];
for (const [given, golden] of INERT) assert.equal(inertHtml(given), golden, JSON.stringify(given));
assert.equal(inertHtml(null), "");
assert.equal(inertHtml(undefined), "");
// a long message is read in one pass
const long = '<p class="x" onclick="y">text</p>'.repeat(50000);
const t0 = Date.now();
assert.equal(inertHtml(long), '<p class="x" x-onclick="y">text</p>'.repeat(50000));
assert.ok(Date.now() - t0 < 1000, "inertHtml takes " + (Date.now() - t0) + " ms for 1.6 MB");
console.log("text: PASS");
