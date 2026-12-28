// Contacts and rules to a file and from one, and Keep in mailbox (keeper).
import * as api from "./api.js";
import * as contacts from "./contacts.js";
import * as people from "./people.js";
import * as rules from "./rules.js";
import * as rulerun from "./rulerun.js";
import * as ruleview from "./ruleview.js";
import * as contactsFile from "./contactsfile.js";
import { noBidi, plural } from "./text.js";
import * as kept from "./kept.js";
import * as keptbox from "./keptbox.js";
import { $, folderByType, state } from "./state.js";
import { handleError, notify, status, statusQuietly } from "./notices.js";
import { pushUndo } from "./undo.js";
import { openMenu } from "./menus.js";
import { renderContactsRow } from "./checks.js";

// ---------- Contacts to a file and from one ----------
// The sidebar's Contacts row has a menu of its own: Export writes every contact to a text file
// (contactsfile.js), and the two imports read one back. Import and merge takes what the file says
// and leaves the rest; Import and replace makes the list what the file says, taking out every
// contact that is not in it, so it asks first and refuses a file with a line it cannot read, which
// would take that line's contact out. Both can be undone as one step.
const IMPORT_MAX = 8 * 1048576;
// text downloaded as the file name, of type type.
function saveFile(name, text, type) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
// A file the user picks, of the types accept names, handed to use(file, named) with its name as
// the page may show it. One larger than IMPORT_MAX is refused with tooLarge(named); an error is
// reported as a failed import.
function pickFile(accept, tooLarge, use) {
  const pick = Object.assign(document.createElement("input"), { type: "file", accept });
  pick.onchange = async () => {
    const file = pick.files[0]; if (!file) return;
    const named = noBidi(file.name);
    try {
      if (file.size > IMPORT_MAX) { notify(tooLarge(named), { info: true }); return; }
      await use(file, named);
    } catch (e) { handleError(e, "import"); }
  };
  pick.click();
}
async function exportContacts() {
  try {
    const rows = await contacts.all(), date = rules.ymd(Date.now()), name = `baltazar-contacts-${date}.txt`;
    const text = contactsFile.format(rows, { account: $("account").textContent, date, eol: /win/i.test(navigator.platform) ? "\r\n" : "\n" });
    saveFile(name, text, "text/plain;charset=utf-8");
    const n = contactsFile.parse(text).entries.length, out = rows.length - n;
    status(`exported ${n.toLocaleString()} contact${n === 1 ? "" : "s"} to ${name}${out > 0 ? `; ${out.toLocaleString()} could not be written` : ""}`);
  } catch (e) { handleError(e, "export"); }
}
function importContacts(replace) {
  pickFile(".txt,text/plain", named => `${named} is too large to be a list of contacts.`, async (file, named) => {
    const { entries, errors, fatal } = contactsFile.parse(await file.text());
    if (fatal) { notify(`${named} was not imported: ${fatal}.`, { info: true }); return; }
    const unread = errors.length ? `${plural(errors.length, "line")} could not be read: ${errors.slice(0, 3).map(x => `line ${x.line}, ${x.why}`).join("; ")}${errors.length > 3 ? `; and ${errors.length - 3} more` : ""}.` : "";
    if (!entries.length) { notify(`No contacts were found in ${named}. ${unread}`.trim(), { info: true }); return; }
    if (replace && errors.length) { notify(`Contacts were not replaced, since a line that cannot be read would take its contact out: in ${named}, ${unread}`, { info: true }); return; }
    // a build under way would put back, one by one, what a replacement has just taken out
    if (replace && !(await contacts.isBuilt())) { notify("Contacts are still being built from your mail; replace them once that is done, or stop the build in Settings › Contacts.", { info: true }); return; }
    if (replace && !confirm(`Replace Contacts with the ${plural(entries.length, "contact")} in ${named}? Every contact that is not in the file is removed; the mail brings one back when it names it again. Undo (z) puts the list back as it is now.`)) return;
    const opts = { replace };
    let done = await contacts.importList(entries, opts);
    const c = done.counts, said = [[c.removed, "removed"], [c.added, "added"], [c.renamed, "renamed"], [c.pinned, "pinned"], [c.unpinned, "unpinned"], [c.hidden, "hidden"], [c.shown, "unhidden"], [c.restored, "restored"]].filter(x => x[0]).map(x => `${x[0].toLocaleString()} ${x[1]}`).join(", ");
    // the import touches every contact it changed; done again, the ones it changes then
    const touched = d => [...d.undo.before.map(e => e.email), ...d.undo.created].map(e => `c:${e}`);
    const entry = { label: `${replace ? "replace Contacts with" : "merge"} ${named}`, count: done.changed, touches: touched(done),
      undo: () => contacts.undoImport(done.undo), redo: async () => { done = await contacts.importList(entries, opts); entry.touches = touched(done); } };
    if (done.changed) pushUndo(entry);
    const what = `${replace ? "replaced Contacts with" : "merged"} ${named}: ${said || "nothing to change, Contacts already say what it says"}`;
    if (errors.length) notify(`${what[0].toUpperCase()}${what.slice(1)}. ${unread}`, { info: true }); else status(what);
    if (people.isShown()) people.reload();
    renderContactsRow();
  });
}
// ---------- Rules to a file and from one ----------
// The sidebar's Rules row has the same menu: Export writes the rules to a JSON file (rules.js), a
// backup the user is not expected to read; Import and merge takes the file's rules in place of
// those with the same id and adds the rest; Import and replace makes the list the file's, so it asks
// first. Each can be undone as one step. A rule comes in off unless the same rule is on here
// (rulerun.js, importText). The rules selected in Rules can be exported on their own (ids).
export async function exportRules(ids = null) {
  try {
    const text = await rulerun.exportText(ids), name = `baltazar-rules-${rules.ymd(Date.now())}.json`;
    saveFile(name, text, "application/json;charset=utf-8");
    const n = ids ? ids.length : (await rulerun.list()).length;
    status(`exported ${plural(n, "rule")} to ${name}`);
  } catch (e) { handleError(e, "export"); }
}
function importRules(replace) {
  pickFile(".json,application/json", named => `${named} is too large to be a rules file.`, async (file, named) => {
    const text = await file.text(), read = rules.parseFile(text);
    if (read.fatal) { notify(`${named} was not imported: ${read.fatal}.`, { info: true }); return; }
    if (replace && !confirm(`Replace your ${plural((await rulerun.list()).length, "rule")} with the ${plural(read.rules.length, "rule")} in ${named}? Rules that are not in the file are removed. Undo (z) puts the list back as it is now.`)) return;
    const r = await rulerun.importText(text, { replace, name: named });
    if (r.fatal) { notify(`${named} was not imported: ${r.fatal}.`, { info: true }); return; }
    if (r.entry) pushUndo(r.entry);
    const c = r.counts, said = [[c.added, "added"], [c.changed, "changed"], [c.removed, "removed"]].filter(x => x[0]).map(x => `${x[0].toLocaleString()} ${x[1]}`).join(", ");
    const what = `${replace ? "replaced the rules with" : "merged"} ${named}: ${said || "nothing to change, the rules already say what it says"}`;
    const extra = [r.off ? `${plural(r.off, "rule")} came in switched off: ${r.off === 1 ? "it needs" : "they need"} something fixed first (as a folder not here), which the ! on ${r.off === 1 ? "its row" : "each row"} says; then switch ${r.off === 1 ? "it" : "them"} on.` : "",
      r.waits ? `${plural(r.waits, "rule")} came in switched off, as only you switch a rule on: switch ${r.waits === 1 ? "it" : "them"} on in Rules once ${r.waits === 1 ? "it says" : "they say"} what you want.` : "",
      r.errors.length ? `${plural(r.errors.length, "entry")} could not be read.` : ""].filter(Boolean).join(" ");
    if (extra) notify(`${what[0].toUpperCase()}${what.slice(1)}. ${extra}`, { info: true }); else status(what);
    if (ruleview.isShown()) ruleview.reload();
  });
}
// Keep in mailbox, for the rules: the Rules menu's check and Settings' box are the same switch.
const KEEP_TITLE = "Keep the rules in Draft folder in your mailbox, in a draft that Baltazar Mail does not show, so Baltazar Mail on your other computers with this checked uses the same rules. Checking it takes the rules the draft holds, if there is one, in place of this computer's. Unchecked, this computer no longer keeps or takes them, and the draft stays for your other computers.";
export function syncKeepBox() { $("keep-rules").checked = keeper.isOn("rules"); }
// What a click on the switch did is said in the notice bar, as what the rules taken from the
// mailbox are (kept.js); a take says so itself.
export async function keepInMailbox(on) {
  const say = text => notify(text, { info: true, key: "kept" });
  if (on && !folderByType("DRAFT")) { say(`Keep in mailbox needs a Drafts folder, and ${api.PROVIDER.name} shows none here.`); syncKeepBox(); return; }
  if (on) status("keeping rules in the mailbox...");
  try {
    const here = await keeper.setOn("rules", on);
    if (on) status("");
    if (here !== "took") say(!on ? "Keep in mailbox is off on this computer; the draft stays for your other computers." : here ? "Keep in mailbox is on." : "Keep in mailbox is on: the mail tab that runs the rules keeps them.");
  } catch (e) { handleError(e, "keep in mailbox"); }
  syncKeepBox();
}
$("rules-link").oncontextmenu = e => {
  e.preventDefault();
  openMenu(e.clientX, e.clientY, [["export", "Export...", "", "Write every rule to a file, to keep as a backup"], null,
    ["merge", "Import and merge...", "", "Take a file's rules in place of the same ones here, and add its others"],
    ["replace", "Import and replace...", "", "Make the rules what a file says: rules that are not in it are removed"], null,
    ["keep", "Keep in mailbox", "", KEEP_TITLE, false, keeper.isOn("rules")]],
  a => a === "export" ? exportRules() : a === "keep" ? keepInMailbox(!keeper.isOn("rules")) : importRules(a === "replace"));
};
$("contacts-link").oncontextmenu = e => {
  e.preventDefault();
  openMenu(e.clientX, e.clientY, [["export", "Export...", "", "Write every contact to a text file, a contact a line"], null,
    ["merge", "Import and merge...", "", "Take the names, pins and hides a file says, and add its new addresses"],
    ["replace", "Import and replace...", "", "Make the list what a file says: contacts that are not in it are removed"]],
  a => a === "export" ? exportContacts() : importContacts(a === "replace"));
};
// Keep in mailbox (kept.js): the rules kept in a draft of the mailbox, for the user's other
// computers, by the tab that runs the rules, once the folders are known.
const KEPT = "kept";
export const keeper = kept.create({
  storage: {
    get: async () => (await chrome.storage.local.get(KEPT))[KEPT] ?? null,
    set: v => chrome.storage.local.set({ [KEPT]: v }),
    watch: fn => chrome.storage.onChanged?.addListener((c, area) => { if (area === "local" && c[KEPT]) fn(c[KEPT].newValue ?? null); }),
  },
  box: keptbox.create({ drafts: () => folderByType("DRAFT")?.id ?? null }),
  sections: [kept.rulesSection(rulerun)],
  account: () => $("account").textContent,
  who: async () => (await api.bootstrap()).email,
  ready: () => state.signedIn && state.folders.length > 0 && rulerun.holds() && !!folderByType("DRAFT"),
  undoable: pushUndo,
  said: (text, { notice = false } = {}) => notice ? notify(text.replace(/^./, c => c.toUpperCase()), { info: true, key: "kept" }) : statusQuietly(text),
  failed: e => handleError(e, "keep in mailbox", { quiet: true }),
  changed: () => syncKeepBox(),
});
