// A message cleaned before it is shown: what DOMPurify removes, the style rules a message loses,
// the tracking pictures taken out, and the pictures it carries put in place (cleanHtml,
// inlineImages).
import * as api from "./api.js";
import { inertHtml } from "./text.js";
import { cleanLink } from "./links.js";
import { isTracker } from "./pixels.js";
import { settings } from "./state.js";

// DOMPurify (vendor/purify.min.js) removes anything in a message that could run, navigate or
// submit, whatever the sender wrote and whether or not the provider cleaned it first. Links (HTML
// and SVG <a>, image-map <area>) open in a new tab, since the reader frame cannot navigate.
// The reader shrinks wide images with height:auto, which would otherwise follow the picture's own
// shape; an image's width and height attributes set its proportions instead, as mail clients
// honour them (a 640x1 spacer built from a 1x1 PNG stays one pixel tall, not a 640px square). A
// height attribute alone caps the height, so a spacer given its width in CSS stays flat too; a
// cap, not a height, so a narrow column still shrinks a picture in proportion.
const purify = globalThis.DOMPurify;
// A link's target resolves against the app's page, so only absolute web, mail and phone links keep
// theirs: a relative one would open an extension page. An in-message anchor scrolls the message
// (see setFrame). With the links setting at "clean", a web link loses its tracking (see links.js),
// and so does its text when that is the link written out, as in plain-text mail. A tracking
// picture (see pixels.js) leaves the message whatever the settings, so it loads nowhere: not in
// the reader, a printed copy, an HTML attachment or the quote of a reply or forward. Only mail is
// cleaned this way (cleanHtml); HTML pasted into the composer, which shares this hook, is not.
const LINK_OK = /^(https?:\/\/|mailto:|tel:)/i;
// While cleanHtml runs: whether links are cleaned, and the api.body result the HTML belongs to.
let cleaning = null;
// The message's own parts come from the mailbox, not from the sender, so none is a tracker.
const trackingPicture = img => {
  const src = (img.getAttribute("src") || "").trim();
  return !api.isInlineRef(src, cleaning.body) && isTracker({ src: api.imageOrigin(src), width: img.getAttribute("width"), height: img.getAttribute("height"), style: img.style });
};
purify.addHook("afterSanitizeAttributes", node => {
  if ((node.localName === "a" || node.localName === "area") && (node.hasAttribute("href") || node.hasAttribute("xlink:href"))) {
    const href = (node.getAttribute("href") ?? node.getAttribute("xlink:href") ?? "").trim();
    if (/^#[^#]*$/.test(href) && node.localName === "a") { node.removeAttribute("target"); return; }
    if (!LINK_OK.test(href)) { node.removeAttribute("href"); node.removeAttribute("xlink:href"); node.removeAttribute("target"); return; }
    const clean = cleaning?.links ? cleanLink(href) : href;
    if (clean !== href) {
      node.setAttribute(node.hasAttribute("href") ? "href" : "xlink:href", clean);
      const t = node.firstChild;
      if (node.childNodes.length === 1 && t.nodeType === Node.TEXT_NODE && t.data.trim() === href) t.data = t.data.replace(href, clean);
    }
    node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer");
  }
  if (node.tagName === "IMG" && cleaning && trackingPicture(node)) { node.remove(); return; }
  if (node.tagName === "IMG" && !node.style.aspectRatio) {
    const w = Number(node.getAttribute("width")), h = Number(node.getAttribute("height"));
    if (w > 0 && h > 0) node.style.aspectRatio = `${w} / ${h}`;
    else if (h > 0 && !node.style.maxHeight) node.style.maxHeight = `${h}px`;
  }
});
// A message's own style sheets may not depend on what the message says. An attribute selector
// matches on values (a link's address, with the token in it) and :has() on what an element holds,
// so with images loading, a rule under either can fetch an address picked by the content and so
// tell a server what the message says. A provider may hand over the sender's CSS as written, so
// every sheet is read by the browser's own parser and loses the rules such a selector applies or
// sits in the condition of. A rule for :host goes too: in a printed copy, where each message is
// in a shadow root, it would style the message's own box and could move it over the header. A
// sheet with none of them keeps its text as written, less the @import rules it begins with
// (withoutImports); the text read is the text kept, so no rule goes through unread.
const READS_CONTENT = /\[|:has\(|:host/i;
function pruneRules(owner) {
  let cut = 0;
  for (let i = owner.cssRules.length - 1; i >= 0; i--) {
    const rule = owner.cssRules[i], text = rule.cssText, brace = text.indexOf("{");
    if (READS_CONTENT.test(rule.selectorText ?? (brace < 0 ? "" : text.slice(0, brace)))) { owner.deleteRule(i); cut++; }
    else if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) cut += pruneRules(rule);
  }
  return cut;
}
// The @import rules a sheet begins with (after its @charset and @layer statements, between
// comments), the only ones CSS honours. A sheet made by script refuses them and the browser says
// so in the console, as an error of the extension; what shows cleaned HTML never loads them anyway.
// Each ends at its semicolon outside quotes, brackets and comments, as a web font's address holds
// semicolons of its own.
function withoutImports(css) {
  const n = css.length;
  // just past the statement that begins at i; -1 when a block opens first, where rules begin
  const statementEnd = i => {
    for (let depth = 0; i < n; i++) {
      const c = css[i];
      if (c === "\\") i++;
      else if (c === '"' || c === "'") { for (i++; i < n && css[i] !== c; i++) if (css[i] === "\\") i++; }
      else if (c === "/" && css[i + 1] === "*") { const e = css.indexOf("*/", i + 2); i = e < 0 ? n : e + 1; }
      else if (c === "(") depth++;
      else if (c === ")") depth = Math.max(0, depth - 1);
      else if (!depth && c === ";") return i + 1;
      else if (!depth && c === "{") return -1;
    }
    return n;
  };
  const blank = /\s+|\/\*[\s\S]*?(?:\*\/|$)/y, statement = /@(import|charset|layer)\b/iy;
  let out = "", at = 0;
  for (;;) {
    blank.lastIndex = statement.lastIndex = at;
    const b = blank.exec(css);
    if (b) { out += b[0]; at = blank.lastIndex; continue; }
    const s = statement.exec(css), stop = s ? statementEnd(at) : -1;
    if (stop < 0) return out + css.slice(at);
    if (s[1].toLowerCase() !== "import") out += css.slice(at, stop);
    at = stop;
  }
}
function contentBlindCss(css) {
  css = withoutImports(css);
  const sheet = new CSSStyleSheet();
  try { sheet.replaceSync(css); } catch { return ""; }
  if (!pruneRules(sheet)) return css;
  // As the browser writes a sheet back, a string in it may spell the end of the style element,
  // which the text as written never can; the escape keeps the string and ends nothing.
  return [...sheet.cssRules].map(r => r.cssText).join("\n").replace(/<(?=\/style)/gi, "\\3c ");
}
purify.addHook("afterSanitizeAttributes", node => {
  if (node.localName === "style") node.textContent = contentBlindCss(node.textContent);
});
// body: the api.body result the HTML belongs to, none for an HTML attachment.
export function cleanHtml(html, body = null) {
  cleaning = { links: settings.links === "clean", body };
  try { return purify.sanitize(inertHtml(html), { FORCE_BODY: true, FORBID_TAGS: ["form", "input", "button", "textarea", "select", "option"], FORBID_ATTR: ["ping"], ADD_ATTR: ["target"] }); }
  finally { cleaning = null; }
}

// Inline images (cid parts of the message) cannot be loaded by the sandboxed frame, which has no
// session; the provider fetches them here (api.inlineSource) and they go to the frame as data:
// URLs. body: the api.body result the HTML belongs to. Only sources the provider recognises as
// references to that message's own parts are asked for, at most max per message (60 to read
// one), so references to anything else take none of them.
const ownImages = (root, body) => [...root.querySelectorAll("img[src]")].filter(img => api.isInlineRef(img.getAttribute("src"), body));
export async function inlineImages(html, body, max = 60) {
  const tpl = document.createElement("template");      // inert: nothing in it loads
  tpl.innerHTML = html;
  const imgs = ownImages(tpl.content, body);
  if (!imgs.length) return html;
  const srcs = [...new Set(imgs.map(img => img.getAttribute("src")))].slice(0, max);
  const got = new Map(await Promise.all(srcs.map(async s => [s, await api.inlineSource(s, body).catch(() => null)])));
  for (const img of imgs) { const d = got.get(img.getAttribute("src")); if (typeof d === "string") img.setAttribute("src", d); }
  return tpl.innerHTML;
}
// How many of the message's own inline pictures its HTML still refers to, after inlineImages:
// those that could not be fetched.
export function imagesLeft(html, body) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return new Set(ownImages(tpl.content, body).map(img => img.getAttribute("src"))).size;
}
