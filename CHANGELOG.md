# What's new

What each release of Baltazar Mail and Baltazar Mail for Gmail changes that you will notice, newest first, so you can tell whether an update is worth installing now. A line that names one edition is for that edition alone; the others are for both. Unreleased lists what the next release will bring. The commit history holds every change, with those to the tests and the documentation.

## 0.26.1 (2026-12-15)

### New

- A message opened again in the same mail tab shows at once, without asking the mail service, and still opens while the connection is lost. Drafts, and mail in Spam and Trash, are fetched each time, and reloading the tab starts afresh. In the Gmail edition this also spends less of Gmail's request quota.
- A picture that cannot load, one its sender's server no longer has for instance, shows in its place the text its sender wrote for it (its alt text), or nothing when it has none, instead of a broken-image icon.
- A sender or subject cut short in the message list shows whole when the pointer rests on it, so a search result's folder, which follows the subject, can be read in full. One shown whole has no tooltip.

### Changed

- Yahoo: a message can be moved into Sent, by dragging it there or with Move, as in Yahoo's own web mail, so a sent message filed elsewhere can go back.
- A rule made from a message in Spam (Create rule from message, or from several) watches Spam and deletes what it matches, instead of watching Inbox, where that mail never arrives, and asking for a folder to move it to.

### Fixed

- With a larger text size, the From, To, Cc and Date labels above a message are wide enough for their words, which broke across two lines.
- Rules read letters in styled Unicode fonts, such as the bold maths letters spam uses to slip past filters, as the plain letters, so a condition such as `from:Payment` matches them. A regular expression still reads the text as it is.
