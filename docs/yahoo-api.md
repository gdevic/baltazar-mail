# Yahoo Mail™ ws/v3 protocol, as used by the n8 web client

Derived from a captured Edge session on 2026-10-30. Everything here is undocumented and may change without notice; keep all of it behind one adapter module.

## Transport

All mailbox operations go through one endpoint: `POST https://mail.yahoo.com/c/ws/v3/batch`. The `/c/` prefix is a same-origin proxy in front of `apis.mail.yahoo.com`, which is what makes the calls work from the page with ordinary session cookies and no CORS.

Query parameters on every batch call: `name=<operation>` (telemetry label, see list below), `appId=<from bootstrap, YMailCLDNovation on this shard>`, `wssid=<token>`, `ymreqid=<uuid>`, `nonblocking=true`. The web UI also sends `hash=<8 hex>`, stable per operation template; verified unnecessary, calls without it succeed.

Body: `multipart/form-data` with a single field `batchJson` containing the JSON envelope below. Auth is the browser session cookies plus `wssid`, an anti-CSRF token tied to the session. Attachment previews and downloads go directly to `https://cloud-apis.mail.yahoo.com/ws/v3/mailboxes/@.id==<mailboxId>/messages/@.id==<msgId>/content/parts/@.id==<partId>/thumbnail?size=552w&pid=<partId>&downloadWhenThumbnailFails=true&appid=YMailNorrin`, and `.../refresh` answers 307 with a signed URL.

A `wssid` expires. A batch call sent with an expired one answers HTTP 400 with a top-level error `{"code":"EC-4003","details":{"wssid":"<token>"},"requestId":"<uuid>"}`, seen on the first call from a tab that had sat open overnight while the computer slept. What the token in `details` is (a replacement, or the one sent) is not verified; reading `mailWssid` from the mail.yahoo.com page again gives one that works. A session Yahoo™ no longer accepts answers a top-level `EC-4008`, and the same re-read recovers it unless the browser is signed out.

Yahoo now and then asks to confirm a sign-in by sending requests through its sign-in site and back, the mail API's among them (seen 2026-12-01: requests failed as though offline until mail.yahoo.com was opened in a tab, and worked right after; the browser reported a blocked connection to `https://login.yahoo.com/?.src=ym&...&.done=https://mail.yahoo.com/c/n/?reason=n8_cloud`, whose return address is on the API's `/c/` path). A page follows that detour; a request of the extension may not leave mail.yahoo.com, so the browser stops it, and fetch fails with `Failed to fetch`, as when the network is down. So a batch is sent with `redirect: "manual"`: it is answered with JSON, and a redirect (`opaqueredirect`) means Yahoo wants the detour, so it fails at once as `NotSignedIn` with code `renew`, and the browser has no blocked address to report. Any other Yahoo request that fails that way (the session page, a message's source) is asked once more at its own address, as a GET with `redirect: "manual"`: a redirect is the same detour, and no answer leaves it to the lost-connection handling below; when the address itself answers, the probe stops reading after the headers. Only a page of Yahoo's own can confirm the sign-in: the sign-in button opens `https://mail.yahoo.com/` in a small popup window (`chrome.windows.create`, which needs no permission), tries the session each time a page of mail.yahoo.com finishes loading there or in any tab (`chrome.tabs.onUpdated`, whose `url` the host permission reveals for mail.yahoo.com only), and closes the window once a fresh read of the session page is followed by a folder list the API answers, since the page can read while the API's requests are still being sent on. The client keeps the mailbox on screen meanwhile, with a notice that holds the button; a mail check that finds the session working clears it. Whether the start page is sent on as well is not known, so the tests cover both.

A batch whose requests only read (every one `GET`, no files) may be asked twice, as may the sign-in page and a message's source. Such a request is given up when no answer has begun within 12 seconds (`TIMEOUTS.first`) and asked once more with the whole deadline, so one that went down a dead connection (a computer back from sleep, a network that changed) costs seconds and not the minute. One the browser could not make at all (`Failed to fetch`) is asked again while nothing gets through, as soon as the network is back, for up to a minute from when the connection was lost; past that, and for a change at once, it fails as `Offline`, which the client tells as the connection's doing. A change is never asked again, since it may have been made though its answer was lost. A send that timed out, or failed so while the browser counts itself online, carries `mayHaveSent` for that reason: the client says it may have gone, and a rule keeps its record of it.

## Batch envelope

```json
{
  "requests": [
    {
      "id": "GetMessageGroupList",
      "uri": "/ws/v3/mailboxes/@.id==<mailboxId>/messages/@.select==q?q=...",
      "method": "GET",
      "payloadType": "embedded",
      "payload": { },
      "suppressResponse": false,
      "filters": { "select": { "<alias>": "$.path.in.response" } },
      "requests": [ ]
    }
  ],
  "responseType": "json"
}
```

Inner requests may carry nested `requests` that run after the parent, with `filters.select` extracting values from the parent response and `payload` referencing them as `$..`-style placeholders. The UI uses this to chain "save draft, then move to Sent, then set answered flag" in one round trip. `payloadType` is `embedded` for inline JSON and `multipart` for `payloadParts` (used by save/send).

Response:

```json
{
  "result": {
    "responses": [ { "id": "...", "httpCode": 200, "headers": [ ], "response": { "result": { } } } ],
    "status": { "failedRequests": [ ], "successRequests": [ { "id": "...", "httpCode": 200, "latency": 0.0 } ] }
  },
  "error": null
}
```

Mutations return `httpCode` and an empty `responseString` rather than a `response` object.

## Operations observed

| name | inner method and URI | payload | median ms |
|---|---|---|---|
| `mailbox.sync` | GET `.../mailboxes/@.id==<mb>/folders` (verified: returns the same folders array) | none | 164 |
| `messageGroups.getList` | GET `.../messages/@.select==q?q=<query>` | none | 318 |
| `messages.prefetchGetBodiesFull` | GET `.../messages/@.id==<msg>/content/simplebody/full` | none | 328 |
| `messages.readFlagUpdate` | POST `.../messages/@.select==q?q=id:(<msg>)` | `{"message":{"flags":{"read":bool}}}` | 259 |
| `messages.starFlagUpdate` | POST same | `{"message":{"flags":{"flagged":bool}}}` | 293 |
| `messages.move` | POST same | `{"message":{"folder":{"id":"<folderId>"}}}` | 373 |
| `messages.delete` | DELETE `.../messages/@.select==q?q=id:(<msg>)` | none | 271 |
| `messages.saveV3` | POST `.../messages?totalAttachments=0&uploadCount=0`, multipart | message + simpleBody.html | 632 |
| `messages.saveAndSend` | same as save, plus chained move-to-Sent and `answered`/`forwarded` flag update | same | 3556 |
| `unseenCount.reset` | POST `.../decos/@.id==<decoId>` | `{"id":"...","counts":[{"accountId":"1","unseen":0}]}` | 166 |

Multiple ids can go in one `q=id:(a,b,c)` selector; the UI numbers inner requests `UnifiedUpdateMessage_0`, `_1` and so on when it fans out instead.

`messages.move` takes any folder, Sent included, as Yahoo's own client lets a message be dragged there; the adapter's `NO_MOVE_INTO` names only Drafts, the one folder the client offers no move into.

## List query language

Boolean behaviour (measured 2026-10-31 with set arithmetic on live results): several `keyword:` terms are always ORed, with or without `AND`, `OR` or parentheses (two words with 126 and 50 hits and 27 in common: `keyword:a keyword:b` returns all 149). A quoted keyword is an exact adjacent phrase (`keyword:"first last"` matched 49 messages, `keyword:"last first"` none). Field filters AND with each other and with the keyword group: `from:("x")`, `to:("x")` (the To field only), `cc:("x")` (the Cc field), `subject:"x"`, `has:attachment`, `is:flagged`, `is:unread`, `is:read`, `after:YYYY-MM-DD`, `before:YYYY-MM-DD`, `folderId:`, and `id:(a OR b ...)`. Negation works only for `-has:attachment`, `-is:flagged`, `-is:read`, `-folderId:`; `-keyword:`, `NOT keyword:`, `-from:`, `-subject:` fail with ET-5006. `after:` needs dashes (slashes give EC-4001); `subject:("x")` does not filter. `id:(...)` with a keyword returns exactly the intersection, also with 500 ids (17 KB query, about 350 ms), which is how the client evaluates AND and NOT (`ext/query.js`).

Folder sets: `folderId:(a OR b OR c)` selects several folders (verified with 217 ids, about 450 ms). Exclusion needs one term per folder, `-folderId:a -folderId:b`; `-folderId:(a OR b)` and `NOT (...)` do not exclude.

`is:flagged` selects starred messages across all folders; `-folderType:(TRASH)-folderType:(BULK)` excludes Trash and Spam (verified 2026-10-31); the client adds it to every search not limited to chosen folders (all mail, other folders, contact history).

`conversationId:<id>` selects the messages of one conversation, by the `conversationId` every message carries, which is digits: in a read-only probe of the live mailbox on 2026-11-22 it found all 19 messages of a test conversation in one request, in about 200 ms. Show conversation asks it through `search()` (so outside Trash and Spam) with the hidden folders left out as well, `-folderType:(SYNC)-folderType:(INVISIBLE)`, for at most 300 rows (`conversation()`), and refuses an id that is not digits. The client arranges the rows by the `messageIdRfc822`, `inReplyTo` and `referenceList` headers each one carries (`refsOf()`, `ext/thread.js`).

`q=folderId:<id> -folderType:(SYNC)-folderType:(INVISIBLE) count:100 offset:0 -sort:date`

`-sort:date` is descending. Paging is by `offset`. Free-text search uses the same endpoint with `keyword:<term>` and no `folderId` (`count:20 offset:0 -sort:date keyword:Z80`, response `query.type` is `S` instead of `L`); a `folderId:` can be added to scope it. The response carries `query.token` and `query.nextModSeq`, which allow incremental refresh of an already-loaded list instead of re-fetching it.

## Data model

Message (as returned in lists and bodies): `id` (27-char opaque, the handle for every mutation), `immutableid`, `uid`, `conversationId`, `csid`, `modSeq`, `size`, `snippet` (about 500 chars of body text, enough for a preview pane without a body fetch), `attachmentCount`, `attachments[]`, `flags {read, flagged, ham, recent, answered, forwarded}`, `headers {subject, from[], to[], cc[], bcc[], replyTo[], date (epoch seconds as string), mimeDate, internalDate, messageIdRfc822, inReplyTo, referenceList[], mimeType}`, `folder {id, name, types[], unread, total, highestModSeq}`, `decos[] {id, type}` (classification tags, also where ads and "smart view" markers live), `inReplyTo {replied, messageReference.id}`.

List rows' `attachments[]` (verified 2026-11-20) carry for each part `partId`, `filename`, `size`, `type`, `subtype`, `disposition`, `downloadUrl`, `thumbnailUrl`, `documentId`, `objectId`, `dataIds`, `bidi` and `virus`: enough to list a folder's attachments from a `has:attachment` search without fetching a body (`ext/files.js`). The body's entries add `contentId` and `textExtractionUrl`. `objectId` is 44 base64 characters, the same for a part in its row and in its body; the list takes two parts with the same `objectId` for one attachment, though whether a file sent in two messages gets the same one is not yet verified. `has:attachment` also matches mail whose only parts are images in the text (`disposition` `inline`), such as a sender's logos, so such a message adds no file to the list.

Body: `simpleBody.html` (server-sanitised HTML, remote images rewritten through Yahoo's proxy), `simpleBody.htmlAnnotations[]`, `simpleBody.attachments[] {partId, filename, size, type, subtype, contentId, disposition, downloadUrl, thumbnailUrl, textExtractionUrl}`.

Image proxy (verified live 2026-11-22): a remote image's address becomes `https://<host>.yusercontent.com/mail?url=<the sender's address>&...`, which keeps the sender's address in its `url` parameter. `imageOrigin()` reads it back, so the client tells a tracking picture by its sender's address (`ext/pixels.js`); any other address is given back as it is.

Folder: `id` (small decimal string; 1 Inbox, 3 Sent, 4 Trash and 371 seen in this capture; the rest to be read from the folder list), `name`, `types[]` (`INBOX`, `SENT`, `TRASH`, `SYNC`, `INVISIBLE`, custom), `unread`, `total`, `size`, `uidNext`, `uidValidity`, `highestModSeq`, `acctId`. The captured mailbox reports 217 folders, most of which carry `SYNC` or `INVISIBLE` types and are filtered out of the list query.

## Folders (verified 2026-11-02, from the web client)

A folder's `name` is its whole path, segments joined with `/`. Subfolders of a system folder use its name as the first segment (`Inbox/Receipts`, type `USER`); Yahoo's client offers Inbox as a parent.

- Create: `folders.create`, PUT `.../mailboxes/@.id==<mb>/folders`, payload `{"folder":{"types":["USER"],"acctId":"1","name":"Parent/New"}}`. HTTP 201; the result is the new folder (`id`, `name`, `types`, `unread`, `total`, `acctId`, ...).
- Rename and move are one call: `folders.rename`, POST `.../folders/<id>` (no `@.id==`), inner id `RenameFolders00_<id>`, payload `{"folder":{"name":"<new path>"}}`. HTTP 200 with the updated folder. Moving to the top level drops the parent segments.
- Mark a folder read: `messages.readFlagUpdate`, POST `.../messages/@.select==q?q=folderId:<id> count:<unread> offset:0 is:unread acctId:<acct>&async=true`, payload `{"message":{"flags":{"read":true}}}`. HTTP 202 with `result.task` (`id` like `t182533`, `status` `PENDING`); `task.status`, GET `.../tasks/@.id==<taskId>`, reports `PENDING` until `COMPLETED`.
- Delete a folder: `folders.delete`, DELETE `.../folders/@.id==<id>`, inner id `DeleteFolders`. HTTP 204. Yahoo's client deletes a subfolder before its parent. A folder that is already gone answers HTTP 400 `EC-4001` with `validationErrors: ["ID"]`; Yahoo's own folder list lagged a deletion in testing, and its client sent the same delete again and got that error.
- Empty a folder (Trash, Spam): `messages.delete`, DELETE `.../messages/@.select==q?q=folderId:<id> count:<total> acctId:<acct>&async=true`. HTTP 202 with a task, followed with `task.status` as above (270 messages took about 5 s).
- Folder ids are decimal strings; new folders got five-digit ids (33003 and up).

## Linked accounts (verified live 2026-12-25, with a Gmail account)

A mailbox the user added to the Yahoo account is an account of type `IMAPIN` in the accounts list: `id` (`190024` in this capture), `email`, `serverUri` (`imaps://gmail.com`), `provider`, `authType` `OAUTH2`, `isSending` true and an empty `description`. The accounts of type `ALIAS` and `DEA` have no folders.

The linked account's folders come in the one folder list, each with the account's id as `acctId` (the primary account's is `1`). They are an Inbox, Draft, Sent, Spam (`BULK`) and Trash of its own, an Archive of the types `ARCHIVE` and `EXTERNAL_ALL` (Gmail's All Mail), the account's own folders as `USER`, and hidden ones (`INVISIBLE`, `SYNC`). `extAcctFolderName` holds the folder's name at the other service (`[Gmail]/Sent Mail`).

`messages.move` of a linked account's message to a folder of the primary account fails with HTTP 403. A move to a folder of its own account succeeds, with the query `id:(<id>)` alone, and so does the move back.

`SaveMessage` takes a message only when its Draft folder (`message.folder.id`), its From address (`message.headers.from.email`) and the message it answers (`message.inReplyTo.messageReference.id`) are of one account. Otherwise it fails with HTTP 400, `EC-4001`, and `validationErrors` names the fields: a reply to a linked account's message saved into the primary account's Draft folder gives `message.inReplyTo.messageReference.id` and `message.folder.id`, and a From address of another account than the folder gives `message.headers.from.email` and `message.folder.id`. A draft stays in the account of its first save: a later save with the same `csid` into another account's Draft folder fails the same way, with `message.folder.id` alone. Attachments referenced from a message of another account (`messageReference` in `attachments`) are copied: a forward of a primary account's message with 20 attachments was saved whole in the linked account's Draft folder. A new message and a reply from the linked address are saved in the linked account's Draft folder, and a reply to a linked account's message from the primary address is saved in the primary account's Draft folder when it names no `inReplyTo`. A reply and a forward sent from the linked address go out from that address (2026-12-26). Not verified: that their copies are in the linked account's Sent folder.

A search of all mail and the Starred query return the messages of every account, each with its own folder's id.

The client takes the account of folder `1` for the primary account, and account `1` where no such folder names one; every other `acctId` is a linked account (`ofPrimary`, `acctOf`, `ext/state.js`). It keeps a linked account's mail within its folders: Delete, Archive, Spam, Not spam and Undelete go to the folder of that type in the message's account, a move to another account's folder is not asked for, and neither is a move of a selection that holds mail of more than one account (`doMove`, `ext/actions.js`). The folder pane shows each linked account as a section named by its `description` or `email`, or by the user (`renderFolders`, `ext/folders.js`). The composer saves a message in the Draft folder of the account its From address belongs to and sends it into that account's Sent folder; an address without folders of its own (`ALIAS`, `DEA`) belongs to the primary account (`collect`, `homeOf`, `folderOf`, `ext/compose.js`). A reply or forward of a linked account's mail starts from that account's address when `isSending` is true (`openNow`), and so does a new message started while the folder pane shows one of that account's folders, or its attachments, as open (`viewAcct`, `startCompose`, `ext/writing.js`). In a search, Starred and every other view, a new message starts from the primary address. It names the message it answers only while its From address is of that message's account, and from another account it is saved as a message of its own. When the From address changes account after a save, the next save makes a new draft with a new `csid` in the other account, with every file uploaded, and deletes the copy it leaves (`saveNow`); a send runs that save first (`send`). The rules get the primary account's folders only, with the ids of the linked accounts' folders beside them, so that a stored reference to a linked folder resolves to no folder (`ruleFolders`, `ext/mail.js`; `resolve`, `ext/rules.js`), and a run drops a linked account's messages (`runNow`, `ext/rulerun.js`).

## New-mail detection

No push channel exists. The UI calls `mailbox.sync` periodically (10 calls in a short session) and compares each folder's `highestModSeq` and `unread` to the last seen values; on a change it re-runs `messageGroups.getList` for the visible folder. At 164 ms per poll this is cheap enough to run every 15 to 30 s.

## Bootstrap

Verified: `GET https://mail.yahoo.com/` with session cookies returns about 1.5 MB of HTML (1.1 s) containing an inline `window.AppBootstrapData = {...}` object. Three regexes give everything needed: `"mailWssid":"<wssid>"`, `"appId":"<appId>"`, and `"primaryMailbox":{..."id":"<mailboxId>"...}`. The mailbox id is a 90-character opaque string. A signed-out session returns the marketing landing page instead (no `AppBootstrapData`), which is the signal to send the user to sign in. On a 401 or 403 from batch, re-run bootstrap; if that fails the session has expired, and the sign-in button opens mail.yahoo.com in a window of its own for the user to sign in (see Transport).

## Measured latencies (from inside the page, 2026-10-30)

Folder list 161 ms, inbox list of 100 messages 227 ms, full body 150 ms, whole-mailbox search 229 ms, flag update 264 ms (HTTP 204). Search returns subjects with `^_term^_` markers around hits.

## Open items

- Incremental list refresh using `query.token` / `nextModSeq`.

## Compose, drafts and send (verified live 2026-10-30, from the client bundle)

Accounts: `GET /ws/v3/mailboxes/@.id==<mb>/accounts` returns the primary account, its send-as aliases and the linked accounts: `id`, `email`, `description`, `sendingName`, `isPrimary`, `isSending`, `type` (FREE, ALIAS, DEA, IMAPIN), `signature`, `signatureActive`, `replyToAddress`.

Save (draft) and send are one inner request, `SaveMessage`, with `payloadType: "multipart"`:

```json
{ "id": "SaveMessage", "method": "POST", "payloadType": "multipart",
  "uri": "/ws/v3/mailboxes/@.id==<mb>/messages?uploadCount=<files>&totalAttachments=<attachments>",
  "payloadParts": [
    { "partName": "jsonString", "contentType": "application/json", "payload": {
      "actions": { "responseMessage": true },
      "message": { "csid": "<client id, ms epoch>", "newMessage": true,
        "headers": { "subject": "", "from": [{"name":"","email":""}], "replyTo": [..], "to": [..], "cc": [], "bcc": [] },
        "folder": { "id": "<Draft folder id>" }, "flags": { "spam": "false", "read": "true" },
        "inReplyTo": { "messageReference": { "id": "<orig id>" }, "replied": true, "forwarded": false },
        "attachments": [ { "disposition": "attachment", "multipartName": "multipart://<encoded filename>" } ] },
      "simpleBody": { "html": "<div>...</div>" } } },
    { "contentType": "<mime>", "partName": "<encoded filename>", "payloadReference": "multipart://<encoded filename>" }
  ] }
```

`newMessage` is `true` unless replying or forwarding (then `inReplyTo` is set). Plain text goes in `simpleBody.text` instead of `html`. `from` and `replyTo` are arrays; passing an object yields HTTP 500 `ET-5016`. The draft is identified by `csid`; saving again with the same `csid` replaces it. Files travel in the same multipart form as `batchJson`, each as a form field named `encodeURIComponent(filename)`, matching the `multipart://` references. Operation name `messages.saveV3` for a draft save.

Send chains two more requests under the save, using the batch's filter/placeholder mechanism, under operation name `messages.saveAndSend`:

```json
"filters": { "select": { "messageId": "$..message.immutableid", "csid": "$..message.csid", "cid": "$..message.conversationId" } },
"requests": [
  { "id": "GetSimpleBody", "method": "GET", "payloadType": "embedded", "uri": "/ws/v3/mailboxes/@.id==<mb>/messages/@.id==$(messageId)/content/simplebody/full" },
  { "id": "SendMessage", "method": "POST", "payloadType": "embedded", "uri": "/ws/v3/mailboxes/@.id==<mb>/messages/@.id==$(messageId)/send",
    "payload": { "csid": "$(csid)", "destinationFolder": { "id": "<Sent folder id>" } },
    "requests": [ { "id": "UpdateMessages", "method": "POST", "payloadType": "embedded", "uri": "/ws/v3/mailboxes/@.id==<mb>/messages/@.select==q?q=id:(<orig id>)", "payload": { "message": { "flags": { "answered": true, "forwarded": false } } } } ] }
]
```

The `UpdateMessages` child is only added for replies and forwards. Measured: 829 ms without attachment, 812 ms with a 22-byte one. Search syntax for header fields: `subject:"test message"`.

Keep in mailbox (`ext/kept.js`, `ext/keptbox.js`) keeps the rules in an ordinary draft saved as above, with the subject `do-not-delete-baltazar-settings` (`KEPT_SUBJECT`), no recipients, plain text and the document as its one file. `list`, `listAll`, `search` (and so `conversation`) and `query` (and so `searchScoped`) leave a row with that subject in a folder of type `DRAFT` out of `messages` and name it in `hidden` (`hideKept`, `ext/adapter.js`), and `listed()` counts it, so a page that held it still tells the client that more may follow; Yahoo's search cannot leave it out itself, as `-subject:` fails (ET-5006). The client finds it with `folderId:<Drafts> subject:"do-not-delete-baltazar-settings"`, reads the file from the message source, saves it again with the same `csid`, which replaces it (a new one gets a time, as the composer's drafts do), and deletes extra copies with `messages.delete`. A computer with Keep in mailbox unchecked asks for none of it. Verified live 2026-12-06: the subject search finds the draft, and marks the words it matched in the row's subject (`^_do^_-^_not^_-...`), so the subject is compared without its marks; the message source of the draft carries its file.

## Spam, forwarded attachments, person search (verified 2026-10-30)

Spam and not spam in Yahoo's client are plain moves: to the folder of type BULK, and back to INBOX. No flag update accompanies them; the server learns from the move.

An attachment of another message is forwarded by reference, copied server-side without a download: `{ "disposition": "attachment", "contentId": "<cid>", "messageReference": { "id": "<orig message id>", "pid": "<partId>" } }`, counted in `totalAttachments` but not `uploadCount`. The save answers HTTP 206 when some referenced parts were dropped: inline parts referenced this way become plain attachments and the body's `cid:` links do not resolve, so inline images of a quoted original are re-uploaded as new inline parts instead. A send chained under a save would go without the parts the save dropped, so the client saves a message that forwards attachments alone first and sends it only when that save holds them all; one left out then fails the send, naming it, and one dropped by the send's own save is reported after the send.

Draft saves refer to the parts of the draft's previous save the same way (`messageReference` to the previous draft id), so a large attachment is uploaded once rather than on every autosave. Not yet verified live: whether a save that replaces draft X may copy parts out of X. The client treats an error or HTTP 206 on such a save as a refusal and saves again with every file uploaded; sends always upload.

Not yet verified: what `simplebody/full` returns for a message saved as plain text (whether `simpleBody.text` is set and `html` empty, and the value of `headers.mimeType`). The client reads either as a sign of a plain-text draft, after its own record of the format (by `csid`) for drafts it saved.

Not yet verified: that the HTML `simplebody/full` returns for a draft or a sent message keeps the `data-held` attributes the composer writes on a picture it held back (`releaseImages` in `ext/compose.js`), by which the reader and a reopened draft hold that picture again; Yahoo cleans the HTML it stores, and without them the picture loads as any other.

`GET .../content/simplebody/full` returns attachment metadata on `message.attachments`; `simpleBody.attachments` is present only for some messages. Each entry has `partId`, `filename`, `size`, `type`, `subtype`, `disposition`, `contentId`, `downloadUrl`, `thumbnailUrl` (server-rendered previews for images and PDFs, cookie-authenticated). The strip under a message lists the entries that have an https `downloadUrl` (`isListed`), which Download falls back on when the bytes cannot be cut out of the message source.

An attached message (`message/rfc822`) brings its own parts into those entries, in a body and in a list row alike: part `18.2` is a part of the attached message `18`. They are that message's files, not this one's, so `ownFiles()` (`ext/mime.js`) leaves them out of `body()` and of the list of a folder's attachments. The body also has the attached message's text after its own, so when a draft that carries a message is reopened, its own text is read from the message source (`draftBody()` in `ext/writing.js`).

Person search: `(from:("addr") OR to:("addr") OR cc:("addr"))`; `fromEmail:(...)` also exists. Measured 2026-11-20 on messages where an address is in Cc and not in To: `to:("addr")` finds none of them, `cc:("addr")` finds each (also one of a Cc of 23), and the three-way OR finds the union. Nothing finds a Bcc recipient of sent mail: `bcc:("addr")` matches nothing, and neither do `to:` or `cc:`. `ccEmail:` and `recipient:` give EC-4001, `toEmail:(addr)` matched nothing, and `keyword:"addr"` finds an address in a header only sometimes.

All mail: a list query with no `folderId:` and no search term, `-folderType:(TRASH)-folderType:(BULK) -folderType:(SYNC)-folderType:(INVISIBLE) count:100 offset:N -sort:date`, returns every message outside Trash and Spam, newest first across folders (`query.type` is `S`), each row with its `folder` and its full `to` and `cc` lists. It pages by `offset` to the end of a mailbox of 17,000 messages in 211 folders, about 400 ms a page (measured 2026-11-20). With `-folderId:2 -folderId:1 -folderId:3` added it lists the mail of the other folders alone: 8,526 rows of 203 folders, exactly the sum of those folders' `total` (leaving out the folders of type TRASH, BULK, SYNC and INVISIBLE), which is how the client knows beforehand how much there is to read (`countAll`). The address book's first build reads Sent, Inbox and then that (`listAll`), with a pause of `LIMITS.scanGap` (a second) between pages, since Yahoo names no limit for these requests: 16,700 messages are 169 requests and about four minutes.

Attachment text: `textExtractionUrl` (`.../content/parts/@.id==<pid>/text?appid=...`) returns `{"result":{"textExtractResult":"..."}}`, the plain text of PDFs, Word documents, HTML and similar. PDF attachments carry no `thumbnailUrl`. `downloadUrl` (`.../parts/@.id==<pid>/refresh`) answers 307 to the file but cannot be fetched by script (`Failed to fetch`, also same-origin); only a top-level navigation follows it. `.../parts/@.id==<pid>/raw` answers 403 (EC-4020).

## Attachment bytes and document preview (verified 2026-10-31)

Message source: `GET https://apis.mail.yahoo.com/ws/v3/mailboxes/@.id==<mb>/messages/@.id==<msg>/content/rawplaintext?appId=<appId>&wssid=<wssid>&ymreqid=<uuid>` returns the full RFC 822 message as `text/plain` (it is what Yahoo's "View raw message" opens). Attachment `partId` values are IMAP body-part numbers (`2`, `3`, `1.2`) into this MIME tree; decoded sizes match the metadata `size` byte for byte. This is the only fetchable source of attachment bytes, so the client fetches it once per message and cuts parts out of it (`ext/mime.js`). A ZIP download of attachments from several messages fetches their sources one after another, with a pause of `LIMITS.fetchGap` (100 ms) between them. A rule that needs a message's headers (List-Id, a header it names) reads the source only up to the blank line that ends them and then cancels the stream (`headers(m)`), keeping the newest few in memory; whether cancelling stops Yahoo's server from sending the rest is not yet checked against the live service, nor whether a row's `headers.date`, which the rules' bookmarks of new mail use, is the time the message arrived rather than its own Date header.

Document converter: attachment metadata carries `documentId` (on `message.attachments` in the `simplebody/full` response and in list results). `POST /c/ws/v3/batch?name=document.fetch` with HTTP header `docs-document-id: <documentId>` and inner request `{id:"FetchDocument", uri:"/ws/docpreview/v2/fetch", method:"POST", payloadType:"embedded", payload:{start_page, end_page, retryCount}}` returns `{code, statuscode, info:{num_pages, dimension:{w,h}, sheetInfo?}, pages:{pageN:{html, css, statuscode, pdfEmbed}}}`. `code` 800 is success, 605/612/621/814 mean still converting (retry with `retryCount` incremented), 813 unsupported type, 816 password protected. A file the converter does not take can also be refused with HTTP 400 to the inner request (seen 2026-11-22 for a winmail.dat), which `docPages()` answers as code 813; the viewer then says only that there is no preview. Page `statuscode` 700 means ready. `html` is entity-encoded (`&#60;div...`). PDF pages come back as one JPEG `data:` image per page at 96 dpi; Word, Excel and other Office files come back as HTML and CSS (`.aps-page` root), one sheet per page for spreadsheets.
