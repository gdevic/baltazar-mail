# Known bugs and problems

Found on 21 November 2026 at commit 3934a9d by six agents that each searched one area of the code and two independent security reviewers, one for each edition; the most serious findings were checked again against the code, and the security findings rerun in the real extension. Confidence: **reproduced** means a script showed the failure with the real source or in the real built extension; **confirmed** means the failing code path was read end to end; **likely** means the code path is confirmed but depends on Yahoo™ or Gmail™ behaviour that docs/yahoo-api.md and docs/gmail-api.md do not record.

## Summary

No critical, high or medium finding is open. What is left is low: rare cases, small faults and missing tests.

## Low

### CORE-9. While a message's inline images load, its header sits over the previous message's body
`renderMessage` in `ext/mail.js` fills the header and shows the old frame before it awaits `inlineImages`. Fix: show a blank frame, or the body without its inline images, first. Confirmed.

### VIEWER-6. Esc and the arrows stop once an HTML attachment has focus
Left as it is: `ext/viewer.js` shows an HTML attachment in a frame with an empty sandbox, which runs no script and so cannot pass its keys on; letting it would take `allow-same-origin`, which the attachment's frame is kept without. A click on the viewer's bar gives the keys back. Confirmed.

### RENDER-1. The JSON preview shows one value of a key the file gives twice
`ext/render.js` lays a .json file out again through `JSON.parse`, which keeps the last of two equal keys. Fix: lay it out from the text itself. Confirmed.

### ADPT-4. Gmail: a draft save answered 5xx after Gmail stored it can leave a second draft
`gmail/api.js` (`saveDraft` through `call`, which asks again after a server error). When Gmail stores a new draft and its answer is a 5xx, the save is asked again and a second draft is made. Fix: ask a first save again only for a rate limit, and look for the draft by its Message-ID before making another. Likely.

### ADPT-5. Gmail: the Starred count includes starred mail in Trash
`gmail/api.js` (`starredCount`) reads the count Gmail keeps for its STARRED label, which takes in starred mail moved to Trash, so the count is higher than the Starred view. Fix: count with `messages.list`, which leaves Spam and Trash out, at five units a time instead of one. Likely.

### CONT-5. Mail the user files out of Inbox during the first build, before Contacts reads it, is never learned
Left as it is: catching it would take a pass over all mail after the first build, which costs requests. Mail a rule files out of Inbox or Sent is handed to Contacts as it is moved (`ext/rulerun.js`, `apply`), so this is mail the user moves by hand. The refresh after a poll reads Sent and Inbox down to its bookmark (`ext/contacts.js`, `sync`), and the build's last pass skips Inbox rows, so a new correspondent's message that arrives after the Inbox pass and is archived or filed before the build ends stays out of Contacts until a Rebuild. Reproduced.

### ADPT-10. Yahoo: a save answered 206 still sends, without the forwarded attachments it dropped
`send` and `saveResult` in `yahoo/api.js`: SendMessage is chained under SaveMessage and `partial` is ignored. Fix: report the attachments left out, or send only after a whole save. Likely.

### TOOL-1. tools/review.js passes a scenario whatever the Content Security Policy blocked
The scenario runner at the end of `tools/review.js` fails a scenario on a request to the real network or a console error, but the harness files every CSP violation under `cspViolations` (the console handler in `launch`, `tools/harness.js`), which the runner never reads; only two scenarios read it, for the violations they provoke, so a scenario whose page the policy broke can still pass. Fix: fail on a violation the scenario does not expect, with a pattern per scenario for those it provokes on purpose. Confirmed.

### TOOL-6. The Contacts page's own zoom has no test
`settings.contactZoom` (`zoomContact` and `applyLayout` in `ext/mail.js`): Ctrl+wheel and + - 0 over a contact's recent messages. Confirmed.
