// The draft Keep in mailbox keeps (kept.js), through the adapter: found in Drafts by its subject
// (every list leaves it out of its messages and names it in hidden, see adapter.js), read from its
// source, saved as a draft whose one file is the document, and deleted.
import * as api from "./api.js";
import { listParts, extract } from "./mime.js";

const FILE = "baltazar-settings.json";

// drafts(): the id of the mailbox's Drafts folder, or null.
export function create({ drafts }) {
  let from = null;
  const folder = () => { const id = drafts(); if (!id) throw new Error("there is no Drafts folder"); return id; };
  // the draft is the primary address's, as a draft the user writes is
  async function sender() {
    if (from) return from;
    const list = (await api.accounts()).accounts || [];
    const a = list.find(x => x.isPrimary) || list[0];
    if (!a?.email) throw new Error("no address to keep the draft under");
    return (from = { name: a.sendingName || "", email: a.email });
  }
  return {
    // the kept drafts, newest first
    async find() {
      const r = await api.searchScoped(`subject:"${api.KEPT_SUBJECT}"`, { include: { ids: [folder()] } }, 20, 0);
      return (r.hidden || []).slice().sort((a, b) => Number(b.headers?.date || 0) - Number(a.headers?.date || 0));
    },
    // the draft's document as text, or null for a draft without it
    async read(row) {
      const raw = await api.rawMessage(row.id);
      try { return new TextDecoder().decode(extract(listParts(raw), "", FILE).bytes); } catch { return null; }
    },
    // the document saved: as the draft row in place of the one it was, or as a new draft (row null)
    async save(text, row, note) {
      // a new draft's csid is a time, as the composer gives its drafts
      const f = await sender(), csid = row?.csid || String(Date.now());
      const r = await api.saveDraft({ csid, from: f, replyTo: f, to: [], cc: [], bcc: [], subject: api.KEPT_SUBJECT, html: null, text: note,
        inline: [], files: [new File([text], FILE, { type: "application/json" })], refs: [], ownRefs: false, inReplyTo: null, draftFolderId: folder() });
      return { id: r.message?.id || null, csid: r.message?.csid || csid };
    },
    remove: rows => api.deleteForever(rows.map(r => r.id)),
  };
}
