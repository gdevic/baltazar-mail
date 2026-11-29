// HTML from outside (a message, pasted text, a converted attachment, what an assistant writes)
// without its event handler attributes, given to every first parse of it. Edge checks the page's
// Content Security Policy as an on... attribute is parsed, even into a document that is never
// shown (as DOMPurify parses what it cleans), and reports each one as a blocked inline handler;
// marketing mail carries many. None of them could run: the policy blocks them, and DOMPurify
// removes them. Here each attribute of a tag whose name starts with "on" gets "x-" before its
// name, which no browser takes for a handler and DOMPurify drops as an attribute it does not know.
// Only those two characters are added, never a < > = or quote, so the result parses to the same
// elements as the original, those attributes renamed. Text, attribute values, comments and the
// contents of script, style and the other raw-text elements are left as they are, found the way an
// HTML parser finds them.
// Loaded as a classic script by the sandboxed render.html and as a module through text.js: it
// sets globalThis.inertHtml and nothing else.
"use strict";
(() => {
  const WS = "\\t\\n\\f\\r ";
  // a tag's start: < and a letter, then the rest of its name; </ and a letter is an end tag
  const TAG = new RegExp(`<(/?)[a-zA-Z][^${WS}/>]*`, "y");
  // one attribute: what goes before it, its name, and its value if it has one
  const ATTR = new RegExp(`([${WS}/]*)(?:([^${WS}/>][^${WS}/>=]*)[${WS}]*(?:=[${WS}]*(?:"[^"]*"?|'[^']*'?|[^${WS}>]*))?)?`, "y");
  const COMMENT_END = /--!?>/g;
  // Elements whose contents are text up to their end tag, outside svg and math (in them, a style or
  // title holds markup). noscript is not one: DOMParser and DOMPurify parse with scripting off,
  // where its contents are markup.
  const RAW = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"]);
  const FOREIGN = new Set(["svg", "math"]);
  const ends = new Map();
  const endOf = name => ends.get(name) || ends.set(name, new RegExp(`</${name}[${WS}/>]`, "gi")).get(name);
  const HANDLER = new RegExp(`[${WS}/"']on`, "i");

  globalThis.inertHtml = html => {
    const s = String(html ?? "");
    if (!HANDLER.test(s)) return s;
    let out = "", from = 0, i = 0, foreign = 0;
    while ((i = s.indexOf("<", i)) !== -1) {
      if (s.startsWith("<!--", i)) {
        if (s[i + 4] === ">") { i += 5; continue; }                  // <!--> and <!---> are whole comments
        if (s.startsWith("->", i + 4)) { i += 6; continue; }
        COMMENT_END.lastIndex = i + 4;
        const e = COMMENT_END.exec(s);
        if (!e) break;
        i = e.index + e[0].length;
        continue;
      }
      TAG.lastIndex = i;
      const t = TAG.exec(s);
      if (!t) {
        // <! <? and </ before anything but a letter run to the next >; any other < is text
        if ("!?/".includes(s[i + 1] || " ")) { const e = s.indexOf(">", i + 2); if (e === -1) break; i = e + 1; }
        else i++;
        continue;
      }
      let j = TAG.lastIndex;
      while (j < s.length && s[j] !== ">") {
        ATTR.lastIndex = j;
        const a = ATTR.exec(s);
        if (a[2] && /^on/i.test(a[2])) { const at = j + a[1].length; out += s.slice(from, at) + "x-"; from = at; }
        j = Math.max(ATTR.lastIndex, j + 1);
      }
      if (j >= s.length) break;
      i = j + 1;
      const name = t[0].slice(1).toLowerCase();
      if (t[1]) { if (FOREIGN.has(name.slice(1)) && foreign) foreign--; continue; }
      if (FOREIGN.has(name)) { if (s[j - 1] !== "/") foreign++; continue; }
      if (foreign) continue;
      if (name === "plaintext") break;                                // the rest is text
      if (RAW.has(name)) {
        const end = endOf(name);
        end.lastIndex = i;
        const e = end.exec(s);
        if (!e) break;
        i = e.index;
      }
    }
    return out + s.slice(from);
  };
})();
