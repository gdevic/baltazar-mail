// What every part of the mail tab reads: the page's constants, the settings, the folders and the
// list (state), and the helpers that only read them: folder types and names, dates and subjects.
// It imports none of the modules the mail tab's entry (mail.js) is made of, so it runs before all
// of them.
import * as api from "./api.js";
import { THEMES } from "./themes.js";
import * as compose from "./compose.js";
import { esc, noBidi } from "./text.js";

export const $ = id => document.getElementById(id);
// The name the page shows: the adapter's title where it gives one, otherwise the extension's name
// as its manifest gives it, since this client serves more than one extension.
export const APP = api.PROVIDER.title || chrome.runtime.getManifest().name || "Baltazar Mail";
export const SYSTEM_ORDER = ["INBOX", "DRAFT", "SENT", "ARCHIVE", "BULK", "TRASH"];
export const PAGE = 100;
export const DRAG_TYPE = "application/x-baltazar-mail-ids";

// ---------- settings ----------
export const DEFAULTS = { layout: "vertical", theme: "light", darkTheme: "dark", lightTheme: "light", contrast: 0, pollSec: 20, awake: true, markReadSec: 2, undoSendSec: 10, composeHtml: true, composeFont: compose.DEFAULT_FONT, composeSize: 13, fontSample: "", scaledImages: "full", images: "safe", links: "asis", readerOriginal: false, messageZoom: 100, contactZoom: 100, textPct: 100, rowPct: 100, folderW: 230, listW: 460, listH: 40, fromW: null, fromWStacked: null, nameW: null, nameWStacked: null, ruleW: null, ruleWStacked: null, expanded: [], sections: {} };
export let settings = { ...DEFAULTS };

export async function loadSettings() {
  const stored = (await chrome.storage.local.get("settings")).settings || {};
  settings = { ...DEFAULTS, ...stored };
  // Settings an older version stored give the row height in pixels at the normal text size (rowH;
  // 22 px is 100%), which becomes a percentage.
  if (stored.rowH && stored.rowPct == null) settings.rowPct = Math.min(150, Math.max(80, Math.round(stored.rowH / 22 * 20) * 5));
  delete settings.rowH;
  // A palette that is gone (renamed or dropped in an update) falls back to the default.
  for (const sel of ["darkTheme", "lightTheme"]) if (!THEMES[settings[sel]]) settings[sel] = DEFAULTS[sel];
  state.expanded = new Set(settings.expanded);
}

// Settings belong to the extension, not to one tab: what another open mail tab stores is taken
// up here at once (takeUpSettings), so no tab goes on with, or writes back, a copy older than
// what is stored. Each write names its tab, which passes over its own write coming back.
export const TAB = crypto.randomUUID();
let saveTimer = null, writes = 0;
export function saveSettings() {
  settings.expanded = [...state.expanded];
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => chrome.storage.local.set({ settings, settingsBy: `${TAB} ${++writes}` }), 150);
}

// ---------- state ----------
export const state = {
  folders: [], byId: new Map(), expanded: new Set(),
  view: { kind: "folder", folderId: null, term: "" },
  messages: [], more: false, selected: -1, openId: null, elseN: 0, loading: false,
  marked: new Set(), anchor: -1,
  scopeOff: false,             // the scope chip toggled to all mail (updateScopeChip)
  modseq: new Map(), polling: null, kbFolder: -1, listToken: 0, signedIn: false,
  acctNames: new Map(),        // account id -> what the mail service calls the account (checks.js)
};
export const folderType = f => f ? (SYSTEM_ORDER.find(t => f.types?.includes(t)) || null) : null;
// Whether messages can be moved into a folder, by dragging them there or with the move picker: the
// edition names the folder types that take none (api.NO_MOVE_INTO).
export const takesMove = f => !api.NO_MOVE_INTO.some(t => f.types?.includes(t));
// Whether a message moved to the folder dest is still in one of the folders ids, for a list that
// holds those folders' mail (a search of a folder and its subfolders): dest is one of them, or the
// edition says the message is in another of them still (api.stillIn: where a message has the
// labels of several folders, a move takes away one).
export const stillIn = (m, dest, ids) => ids.includes(dest.id) || !!api.stillIn?.(m, dest.id, ids);
// The primary account is the one whose Inbox is folder 1, as Yahoo numbers it; where no such folder
// names an account it is account 1, which is also what a provider without accounts gives every
// folder. A folder that names no account is the primary's. A folder of any other account is a linked
// account's (another mailbox added to this one), which brings an Inbox, Sent and so on of its own.
const primaryAcct = () => String(state.byId.get("1")?.acctId || "1");
export const acctOf = f => String(f?.acctId || primaryAcct());
export const ofPrimary = f => acctOf(f) === primaryAcct();
// The system folder of a type: the primary account's, or with near (a folder) the one of that
// folder's account, if it has one.
export const folderByType = (t, near = null) => { const all = state.folders.filter(f => f.types.includes(t)); return near ? all.find(f => sameAcct(f, near)) : all.find(ofPrimary) || all[0]; };
// Whether a row's folder is a linked account's. The rules are for the primary account's mail.
export const linkedRow = m => { const f = state.byId.get(m?.folder?.id); return !!f && !ofPrimary(f); };
export const inboxId = () => folderByType("INBOX")?.id ?? "1";
export const isHidden = f => f.types.some(t => t === "SYNC" || t === "INVISIBLE");
// The BULK folder type is the spam folder, shown as Spam whatever the provider calls it.
export const folderName = f => f ? (folderType(f) === "BULK" ? "Spam" : f.name) : "";

export function toDate(epoch) {
  const d = new Date(Number(epoch) * 1000);
  return isNaN(d) ? null : d;
}

export function fmtDate(epoch) {
  const d = toDate(epoch); if (!d) return "";
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: "short", day: "numeric" });
  return d.toLocaleDateString([], { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function dayLabel(epoch) {
  const d = toDate(epoch); if (!d) return "Undated";
  const now = new Date();
  const diff = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { year: "numeric", month: "long" });
}

// Subjects from search carry ^_term^_ hit markers; turn them into <mark>.
export const subjectHtml = s => esc(s || "(no subject)").replace(/\^_(.*?)\^_/g, "<mark>$1</mark>");
export const plainSubject = s => noBidi(s || "(no subject)").replace(/\^_/g, "");

// ---------- the folders the user manages ----------
// User folders can be moved, renamed, given subfolders and deleted when empty; system folders
// offer what fits them (Mark all read, Empty Trash and Spam). Folders are never moved by dragging.
// Folders are compared by id (a poll replaces every folder record) and paths only within one
// account, as a linked account can have folders of the same names.
export const managed = f => !!f && !folderType(f);
export const sameAcct = (a, b) => acctOf(a) === acctOf(b);
// What a linked account is called: at the head of its section in the folder list, and before its
// folder's name in a list that holds every account's mail. It is the name the user gave the section,
// else the one the mail service has for the account (state.acctNames), else its number.
// settings.sections keeps, by account id, the name and whether the section is closed.
export const sectionName = acct => settings.sections?.[acct]?.name || state.acctNames.get(acct) || `Mailbox ${acct}`;
// The folder a message is in, as a list that holds every account's mail names it (name: the part
// of its name to show): a linked account's has what its section is called before it, as the primary
// account has folders of the same names.
export const placeName = (m, name = m?.folder?.name || "") => linkedRow(m) ? `${sectionName(acctOf(state.byId.get(m.folder.id)))}: ${name}` : name;
// Folders may also live under Inbox.
const canParent = f => managed(f) || f.id === folderByType("INBOX")?.id;
export const leafName = f => f.name.split("/").pop();
export const parentPath = f => f.name.split("/").slice(0, -1).join("/");
export const parentOf = f => state.folders.find(p => p.name === parentPath(f) && sameAcct(p, f))?.id ?? "";
export const subfolders = f => state.folders.filter(x => x.name.startsWith(f.name + "/") && sameAcct(x, f));
// Where a folder may go: user folders and Inbox of its account, never itself or anything inside it.
export const parentChoices = f => state.folders.filter(p => canParent(p) && sameAcct(p, f) && !isHidden(p) && p.id !== f.id && !p.name.startsWith(f.name + "/"))
  .sort((a, b) => (managed(a) ? 1 : 0) - (managed(b) ? 1 : 0) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));

export const STARRED = "starred";
export const STARRED_Q = api.queries.starred();
export const STARRED_MAX = 500;
