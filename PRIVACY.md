# Privacy

Baltazar Mail (the Yahoo Mail™ edition) and Baltazar Mail for Gmail™ are browser extensions that show your mail. They have no server, no user accounts, no analytics and no telemetry. Their author receives nothing about you or your mail. The two extensions share their code and differ only in the mail service they talk to; this page covers both, and says where they differ.

## Where your data goes

Each extension talks to its mail service and, when loaded with Load unpacked (a release ZIP or a copy built from the source), to GitHub for one thing:

| Host | Used for |
|---|---|
| `api.github.com` (both) | only for a copy loaded with Load unpacked (a release ZIP or a copy built from the source), which cannot update itself: once a day, a request for the latest release number of this project, so the app can say when an update is available. It carries no cookies, no account or mail data and no identifier; GitHub sees only what any web request shows (IP address and browser). The answer is used only for the version comparison; nothing is downloaded or installed. An install from a browser store is updated by the browser and never contacts GitHub |

Baltazar Mail (the Yahoo Mail edition), using the Yahoo™ sign-in already in your browser:

| Host | Used for |
|---|---|
| `mail.yahoo.com` | reading the session values Yahoo's own web page uses, and every mailbox operation: folders, lists, search, reading, moving, deleting, drafts, sending |
| `apis.mail.yahoo.com` | the raw source of a message, from which attachments are taken for preview and download |
| `cloud-apis.mail.yahoo.com` | attachment thumbnails, images embedded in messages, and Yahoo's text extraction for documents |
| `*.yusercontent.com` | images in messages, which Yahoo routes through this proxy; Yahoo fetches each from its sender's server, so a picture shown can still tell the sender that, and when, the message was read, though not your IP address |

When Yahoo asks you to confirm your sign-in, or the browser has no Yahoo session, the Sign in button opens Yahoo's own page at `mail.yahoo.com` in a small separate window, where Yahoo's pages work as in any tab and you sign in to Yahoo itself. The extension cannot read that window or what you type there; it closes the window once your Yahoo session works again, and never opens it by itself.

When a document format has no viewer in the extension (for example PowerPoint), the Yahoo extension's preview asks Yahoo's own document converter to render it. The file is already stored at Yahoo; nothing is sent elsewhere.

Baltazar Mail for Gmail, with the Google™ sign-in you give it:

| Host | Used for |
|---|---|
| `accounts.google.com` | Google's own sign-in page, opened in a separate window when you click Sign in with Google, and used silently to renew the sign-in while the browser keeps your Google session |
| `gmail.googleapis.com` | every mailbox operation through the Gmail API: labels, lists, search, reading, attachments, moving, deleting, drafts, sending |
| `oauth2.googleapis.com` | revoking the sign-in when you click Sign out in Settings; the token goes in the request's body |
| the senders' own servers | images in messages, when the setting lets them load: Gmail's API hands over the message as the sender wrote it, so each image is fetched from wherever the sender put it, which tells that server your IP address and that the message was opened, and, through the message's styles, such things as how wide your window is, whether you read in a dark theme or with a mouse, which parts of the message the pointer went over, whether you printed it, how long it stayed open, whether you scrolled to its end, that you began a reply, and whether some fonts are on your computer. The default is to load them automatically except in Spam and Trash; Settings can limit that to when you ask |

The setup guide on the Gmail extension's sign-in page links to pages of the Google Cloud™ console (`console.cloud.google.com`), where you make the Google client the extension signs in through. Each opens in a new tab when you click it, like any link; the extension itself sends nothing there.

The extension's Content Security Policy (in its `manifest.json`) makes the browser block any other destination for the extension's own requests, so mail and everything else the extension sends goes only to these hosts. The Yahoo extension's pages may load images only from Yahoo's image proxy. The Gmail extension's pages may load images (including those a message's styles name) from any `https:` host, which is what lets a message's images load from their senders' servers. Such a request is made by the message's own HTML and styles, so it can tell that server what the message itself is able to: that it was opened and when, your IP address and browser, and what the message's styles can see of the page it is shown in (the window's width, a dark or light theme, the kind of pointer, where the pointer is, a printed copy, how long it is open, how far it is scrolled, a reply begun, some of the fonts installed), never what other messages or the rest of the app hold. A crafted style can also test a guess about the text of that message, such as whether it holds a certain link, or how wide a word is. It carries no referrer and never your Google sign-in.

Both extensions take the usual tracking pictures, those one pixel large or less and those at a known tracking address, out of every message before it is shown, printed or quoted, whatever the image setting. One made in another way stays, and any picture that loads can tell its sender the same; to stop them all, set Settings to load images only when asked.

A rule that forwards or replies sends that mail through your mail service, as you would: a forward to the addresses you put in the rule, a reply to the sender of the message it answers (its From address alone, never a Reply-To address), with the rule's text and your signature alone, not the message it answers, but under that message's subject and with the name its sender gave. It does so only once you have switched the rule on (a rule that comes from a rules file, from another account in the same browser or new from your other computer through Keep in mailbox, or changed there in what it does, comes in switched off), and at most 10 times an hour and 50 a day; a reply never goes to a mailing list, an automated sender or your own mail, and a forward never to the address the message came from. Every other rule only files and marks your mail where it is, at your mail service.

## What is stored on your computer

| Data | Where | Why |
|---|---|---|
| Settings: layout, theme, palettes and contrast, text and row size, the message zoom and the zoom of a contact's recent messages, pane sizes, expanded folders, the name you gave the section of a mailbox added to your Yahoo account and whether that section is closed, writing font and size, the line typed in Settings to try them, HTML or plain text, whether a picture made smaller is sent at the size shown, when images load, whether links in messages are cleaned of tracking, whether dark mode shows messages in their original colours, the new-mail check, mark-read and undo-send intervals, and whether the tab is kept awake in the background | the extension's local storage | so your choices persist |
| The address of the account, and each folder's unread count and how many of those were new, as the mail tab last saw them | the extension's local storage, kept until the extension is removed | so a tab that opens in the background shows the new-mail dot for mail that arrived while the browser was closed |
| When the browser put the mail tab to sleep in the last 7 days and for how long (at most 50 times kept), and that the note about a long sleep was shown | the extension's local storage | so Settings can say whether mail checks in the background were interrupted, and the note appears once |
| The latest release number and when it was checked | the extension's local storage | to ask GitHub once a day, or an hour later after a failed check |
| For each draft saved here, whether it was written in HTML or plain text (keyed by the draft's id, removed when it is sent or discarded, at most 200 kept) | the extension's local storage | to reopen the draft in the same format |
| Contacts: names, addresses, the last date mail went either way and the last date you wrote to each, whether mail was copied to it (Cc or Bcc), whether you hid it, when you pinned it, the name you gave it and whether you added it or deleted it in Contacts (the address of a contact you deleted is kept, so that it stays out until you rebuild Contacts), with the address of the account it belongs to and how far its first build has come | the extension's IndexedDB; an address is forgotten once no mail with it is left outside Spam and Trash, unless you pinned, hid, named or added it or mail was copied to it; written to a text file only when you choose Export, where you save it (the names, addresses, pins and hides, which names are your own, the days you last wrote to each contact and of the last mail with it, and, in its first line, the account's address and the day of the export), and read from one only when you choose Import; built anew by Rebuild in Settings, keeping only your pins and the names you gave, and once, keeping all you chose, by an update that changes what it records, unless you stopped its first build in Settings, which keeps it as it is; started afresh when another account signs in, and cleared by Sign out (Gmail) | the Contacts list, and address suggestions while writing and in the search box; built from the headers of your own mail, in every folder but Spam, Trash and Drafts |
| Up to 16 text symbols (such as ½ or ™) found in the mail you open from people you have written to and in your own sent mail, or pasted alone into the composer | the extension's local storage, removed by Sign out (Gmail) | so the composer's symbol picker offers them |
| Yahoo: the session values and the mailbox id | the extension's session storage, cleared when the browser closes | to call Yahoo without reloading its page |
| Gmail: the access token Google gave the extension, with its expiry and your address | the extension's session storage, cleared when the browser closes; revoked at Google by Sign out | to call the Gmail API; it is renewed silently an hour at a time |
| Gmail: the address of the Google account you signed in with | the extension's local storage, removed by Sign out | so a silent renewal asks Google for that account only, and refuses a token for any other |
| Gmail: when the first build of Contacts may start, two minutes after the mailbox first opened | the extension's local storage, removed by Sign out | so the build waits while you try the app, also across reloads |
| Gmail: the Client ID of the Google client you set up and, while the setup is under way, the step its guide is at | the extension's local storage; the Client ID is kept through Sign out until you use a different one, and the step is removed by the first sign-in | so the sign-in goes through your own client, and a tab closed during the setup carries on at the same step |
| A message being printed | session storage, removed as soon as the print page reads it | to hand it to the print page |
| Rules: their names, conditions and actions, which can hold words to look for, addresses to forward to and the text of a reply, and the folders they name, with the address of the account they belong to and when you last changed them | the extension's local storage, a file only when you export them, and a draft in your mailbox while Keep in mailbox is checked (see below) | so your rules run in every session |
| Keep in mailbox: whether it is checked on this computer and for which account, when the rules last changed here and when this computer last saw them edited, a fingerprint of them, how many of its drafts it last found and the id of the one it last wrote | the extension's local storage, cleared by unchecking it, by Sign out (Gmail) and when another account signs in | to tell which copy of the rules is newer, this computer's or the draft's |
| What the rules did, the newest 1,000 actions: when, which rule, what it did and where to, and the message's id, sender's name and subject | the extension's local storage, removed by Sign out (Gmail) | so Rules › Activity can say where a message went, and its undo can strike it out |
| The messages a rule's Notify me caught, the newest 100: when, which rule, the message's id and folder, and its sender's name and address and subject | the extension's local storage, until you close the green bar that lists them, and removed by Sign out (Gmail) | so the bar can list them in every mail tab, and after a reload |
| What the rules keep between sessions: for each folder they watch, the newest time and the ids of the messages already looked at; when each rule last ran and what it did; for 2 days, the ids of the messages moved or labelled, by you or by a rule; for 90 days, the ids of the messages a rule forwarded or replied to; for a year, the addresses a rule replied to and when; the times of the last day's rule sends | the extension's local storage, removed by Sign out (Gmail) | so a rule never takes the same message twice, never answers one twice, and keeps to its limits |

Message contents are not stored, beyond the symbols, names, addresses and subjects listed above; they are fetched from the mail service the first time you open a message in the mail tab, and kept only in that tab's memory, so that opening it again needs no request, until the tab closes or reloads. Removing an extension from the browser deletes all of the above for it.

## What is kept in your mailbox

Nothing, unless you check Keep in mailbox (at the end of the Rules menu, or Keep the rules in mailbox in Settings). While it is checked, your rules, as listed above, are kept in one draft in your mailbox's Drafts, with the subject `do-not-delete-baltazar-settings` and the rules attached as a file (`baltazar-settings.json`), so that the extension on your other computers with Keep in mailbox checked uses the same rules. The draft stays at your mail service like any other draft, and goes nowhere else; Baltazar Mail leaves it out of every list, on every computer, while other mail programs show it among your drafts. Unchecking Keep in mailbox stops this computer keeping or taking the rules and leaves the draft for your other computers; to remove it, uncheck it on every computer and delete the draft in your mail service's own web page. Removing the extension does not delete it.

## Permissions

Baltazar Mail (the Yahoo Mail edition):

| Permission | Why |
|---|---|
| Access to `mail.yahoo.com` and `*.mail.yahoo.com` | to call Yahoo Mail with your existing sign-in |
| `storage` | settings, the release check, the session values and print hand-off described above |
| `declarativeNetRequest` | Yahoo's servers only accept requests that come from `mail.yahoo.com`; one rule sets the `Origin` and `Referer` headers on the extension's own requests to Yahoo |

Baltazar Mail for Gmail:

| Permission | Why |
|---|---|
| Access to `gmail.googleapis.com` and `oauth2.googleapis.com` | to call the Gmail API, and to revoke the sign-in |
| `identity` | to open Google's sign-in window and receive the token it answers with |
| `storage` | settings, the release check, the token, the account address, the Client ID and print hand-off described above |
| The Gmail permission you grant at sign-in (`https://mail.google.com/`) | the one that lets the extension read, write and permanently delete mail, which Empty Trash, Empty Spam and Delete in Trash need; it can be withdrawn at any time in your Google account's security settings |

## Contact

Questions about privacy can be raised as an issue on GitHub: https://github.com/gdevic/baltazar-mail/issues. Baltazar Mail is an independent project by Baltazar Studios. Yahoo and Yahoo Mail are trademarks of Yahoo Inc., and Gmail and Google are trademarks of Google LLC. Baltazar Mail and Baltazar Mail for Gmail are not created by, affiliated with, or endorsed by Yahoo Inc. or Google LLC.
