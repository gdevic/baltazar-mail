# Features

What Baltazar Mail does, in full. The two editions, for Yahoo Mail™ and for Gmail™, share all of it; the last section says what differs in the Gmail edition. Everything works with the mouse; press `?` in the app for the keyboard shortcuts.

## Reading

- Three-column or stacked layout with resizable panes. A window too narrow for three columns shows the stacked layout until it is wide enough again.
- The sender column of the message list can be made wider or narrower: drag the border between the sender and the subject, where the mouse turns into a column resizer. Contacts and Rules have the same border after the name, and each list keeps a width for each of the two layouts. A double-click on the border gives the column its usual width again.
- Sixteen palettes, eight light and eight dark in a range of hues and mostly in light and dark pairs (two of them plain black and white), and a contrast slider.
- One text size setting that scales the whole interface and the message, and a row height setting.
- A zoom for the message pane alone, in the reader and the composer, shown for a moment over the pane (+, - and 0, Ctrl+= / Ctrl+- / Ctrl+0 in the composer, or Ctrl+wheel over it). In Contacts these zoom the person's recent messages, which keep a size of their own.
- A Starred view across all folders but Spam and Trash.
- Remote images loaded automatically except in Spam and Trash.
- A picture that cannot load, because its sender's server no longer has it or its sender's mail program gave it no usable address (it is then among the attachments under the message), shows in its place the text its sender wrote for it (its alt text), styled as the sender styled it, or nothing when it has none, never a broken-image icon. A reply or forward still carries the picture itself.
- A message opened again in the same tab shows at once, without asking the mail service, from the messages the tab has opened; drafts, and mail in Spam and Trash, are fetched each time. Reloading the tab starts afresh.
- A folder opened again in the same tab shows the messages it showed last at once, with the highlighted message, the selection, the open message and the place in the list. The tab then brings the list up to date: it adds new mail and leaves the rest of the list in place. Starred, and a search or a conversation you go back to with Esc, do the same. The tab keeps the newest 30 views this way, in its memory only. Trash is always loaded afresh, since Delete there deletes for good.

In a dark theme messages are darkened to match, keeping their colours' hues and leaving images alone; the ☀ button in the message header shows them in their original colours instead.

## Links

Settings › Links in messages can remove tracking from the links in mail (off by default). Tags such as `utm_source`, `fbclid`, `mc_eid` and `_hsenc` are dropped, and a redirect that carries its destination (Google™, YouTube, Facebook, Instagram, Outlook SafeLinks, Substack) is replaced by that destination, also cleaned.

It applies to the reader, printing, HTML attachments and the quote in a reply or forward, so a forwarded newsletter does not hand on your subscriber id; links you paste into your own message are left as they are.

It is done without any request, so a link through a mailing service's own click tracker (Mailchimp, SendGrid and most others), whose destination is not in the link, stays as it is: finding out where it goes would mean visiting it, which is the click it records. Changing the setting redraws the open message, so a link the cleaning broke can be had as the sender wrote it.

## Tracking pictures

The usual invisible pictures that tell a sender you opened a message, one pixel large or less or at a known tracking address, are taken out of every message. A sender can disguise one, and any image that loads can tell its sender the same; Settings can have images load only when you ask.

## Mailbox actions

Read/unread, star, archive, move, delete, spam and not spam, on one message or a selection (click, Shift-click for a range, Ctrl-click for single rows), with multi-level undo and redo. Each action shows at once, and the next one can follow without waiting. The requests go to the mail service one at a time, in the order you made them. The tab puts back what the service refuses where it was, and a notice says why. Closing the tab while a change is still to be sent asks first. A trash icon beside each row's date deletes it without opening it; on one of several selected rows it deletes them all, and while the pointer is on it an outline shows on every row it would delete. The reader has its own Delete button, for the open message alone; for a message in Trash it reads Undelete and moves it to Inbox without asking.

`v` or Move asks for the folder, and you can also drag rows onto a folder. Mark read marks the selected messages unread when all of them are read, and star takes the stars off when all of them have one.

Right-click a message for these and for Reply, Reply all, Forward, Print, Show conversation and Find all from, which names the sender (for mail you sent, Find all to and its recipient), with each shortcut shown, and in Trash for Undelete, which moves it to Inbox. A draft has Edit there instead, and is not archived, moved or marked as spam; deleting the draft you are writing saves what you typed first and closes it, so undo brings it back as you left it. Delete in Trash is for good, and asks first.

With several selected, Reply and Reply all write one message to all their senders or to everyone on them, and Forward attaches them all.

## Undo

`z` undoes the last action and Shift+Z redoes it, back through the last 50 actions until the page is reloaded or closed: moving, archiving, deleting, spam and not spam, read and unread, stars, in Contacts pinning, hiding, renaming, deleting, forgetting and importing, and in Rules each change to a rule, each import, each take of the rules kept in the mailbox and each run of the rules.

Undo and Redo at the right of the status bar do the same in every view, Contacts included, and their tooltips say what each would take; ▾ beside them, or `y`, opens the undo history above them, twelve entries tall and scrolling for the rest.

The history names each action, what it did to which messages or contacts and when (`delete "Budget report" from Alex`, `move to Projects: "Meeting notes" from Alex`, `archive 3 messages: "Budget report", "Lunch?", ...`), newest first, each with Undo; an action undone stays in its place, struck through, with Redo (↓ and ↑ and Enter, or a click). Any of them can be taken back or done again alone, out of order, unless a later action changed the same thing since (a message's folder, its read flag or its star, or a contact as a whole): its Undo or Redo is greyed out then, and its tooltip names the one to take first.

Messages waiting to be sent are listed on top, each with Cancel. A new action of yours clears what could be redone; Contacts forgetting an address by itself clears only an undone change to that same address.

## Folders

The number beside a folder counts its unread mail, in bold, or all its messages when none is unread. Trash and Spam are never bold and always show their total. The count above the message list covers all the mail of the open folder, as in `1 unread of 57`, and while there is more to load it says how many messages are loaded, as in `8,135 messages · 100 loaded`. For a search or a conversation it is the number of messages found.

Right-click a folder to show its attachments (first, since it only looks), mark it all read, create a subfolder, rename, move or delete it (only when it and its subfolders are empty); right-click Trash or Spam to empty it. What cannot apply is greyed out, with the reason as its tooltip: Run rules while no rule is on, Mark all read when nothing is unread, Delete while the folder or a subfolder holds mail, Empty when there is nothing to empty.

The Folders heading above your own folders creates top-level folders and opens or closes the first level of subfolders; a double click opens or closes one folder. Subfolders of Inbox are shown under Inbox, as Yahoo™ files them.

## Linked mailboxes

In the Yahoo™ edition, a mailbox you added to your Yahoo account, such as a Gmail™ address, has a section of its own in the folder list, between the main folders of your Yahoo account and the Folders heading. The section has a heading with the mailbox's name at Yahoo, or its address when it has no name, followed by its Inbox, Draft, Sent, Archive, Spam and Trash and its own folders. Click the heading to close or open the section. A closed section's heading shows the unread count of its Inbox, in bold, and the new-mail dot when new mail came to one of its folders. Right-click the heading to give the section a name of your own; an empty name brings the first name back. The folder filter lists the folders of your Yahoo account first, then each section that has a matching folder.

You read, mark, star, archive, delete and move the mail of an added mailbox as you do your other mail, with undo. Its mail stays in its own folders, since Yahoo refuses a move between mailboxes: Delete moves a message to that mailbox's Trash, Archive and Spam move it to that mailbox's Archive and Spam, Not spam and Undelete move it to that mailbox's Inbox, and Move offers that mailbox's folders only. A folder of another mailbox does not take a message you drag onto it, and the status line says so. A search of all mail and Starred list the mail of every mailbox, and name the section before the folder of an added mailbox's message. When a selection holds mail of more than one mailbox, the extension moves nothing and asks you to select one mailbox's mail at a time.

A reply or forward of an added mailbox's message starts from that mailbox's address, with its signature, when Yahoo can send from that address. So does a new message that you start while one of that mailbox's folders is open in the folder list. In every other view, such as a folder of your Yahoo account, Starred or a search, a new message starts from your Yahoo address. You can choose any of your addresses in From. The extension saves a message in the Draft folder of the mailbox its From address belongs to and sends it into that mailbox's Sent folder, since Yahoo keeps a message and its From address in the same mailbox. When you choose an address of another mailbox after the message was saved, the extension saves the message in that mailbox's Draft folder and deletes the copy in the first one. Yahoo links a reply to its original only within one mailbox: a reply you send from an address of another mailbox goes as a new message with the same subject and quoted text, and the original is not marked as answered.

Rules act on the mail of your Yahoo account only. The folders and messages of an added mailbox have no Run rules and no Create rule, a rule cannot name one of its folders, and a search inside one of its folders does not offer to become a rule. A rule that already names such a folder is switched off, and a notice says why.

## Search

Search is scoped to the open folder and its subfolders, listing only their matches; one line below them counts the matches in other folders (Spam and Trash aside) and searches all mail with a click, as the scope chip does. A match in a subfolder names that subfolder after its subject, and a search of all mail names the folder of every match; a match in the folder you searched names none, as the heading above the list does. A sender or subject the column cuts short, in any list of messages, shows whole when the pointer rests on it, with the folder on a line of its own.

Words must all match; `AND`, `OR`, `NOT` (or a leading `-`), parentheses, quoted phrases and the fields `from:` `to:` `subject:` `has:attachment` `is:starred` `is:read` `is:unread` `after:` `before:` refine it. The `?` in the search box explains the syntax.

## Conversations

Right-click a message › Show conversation, or `w`, lists its conversation in place of the folder: its messages in every folder but Spam and Trash.

## Writing

- New message, reply, reply all and forward (with the original's attachments), and drafts saved automatically.
- Rich-text or plain-text editing with fonts (each listed in its own face, and the default one shown in Settings › Writing on a line you can type over), sizes and colours.
- A symbol picker in the rich-text toolbar (Ω: sixteen common symbols such as 👍 ☐ ☑ € → °, and under a line up to sixteen of your own, newest first, kept between sessions: the text symbols found in the mail you open from people you write to and in your own sent mail, and any symbol you paste on its own into the composer; never colour emoji).
- Pasted or dropped inline images, attachments, and undo-send.

Formatted text pasted or dropped in from another app or a web page is cleaned like any other text the composer holds, and keeps only the pictures the composer can show: any other gives way to its alternative text, so an emoji that a chat app or web page draws as a picture arrives as the character itself, and what you see is what is sent.

A reply or forward quotes the original as the reader shows it. Baltazar Mail has no signature of its own: it adds the one saved in your Yahoo Mail or Gmail settings, when there is one, to new messages, replies and forwards, and to what a rule sends.

Click a picture in the message to size it (Small, Medium, Large, Original, or drag its corner) or delete it (Ctrl+Z brings it back). A picture made smaller is sent whole, as Gmail and Outlook do, so it can be opened at full size; Settings › Writing can send it at the size shown instead, for a smaller message (twice the shown width, so it stays sharp on high-density screens; GIFs go whole to keep their animation, and drafts always keep the whole picture).

## Contacts

Every address in your own mail, learned from the message headers (never the messages themselves): at first from every folder but Spam, Trash and Drafts, then from new mail in Inbox and Sent.

Contacts, at the bottom of the folder list (or `g c`), lists them under **People** (whom you have written to, or pinned), **Others** and **Hidden** (never suggested; automated senders start there); type to filter. A person's page has Write, All mail, Mail from and Mail to, and their latest messages.

Right-click a person, or several, to write to them, copy their addresses, create a rule for their mail, pin, hide or delete them, or rename one; `z` undoes each. An address is forgotten once no mail with it is left outside Spam and Trash, unless you pinned, hid, renamed or added it, or mail was copied to it.

Right-click Contacts to export them to a text file you can edit, or to import one; Settings › Contacts rebuilds them from your mail, keeping your pins and names. While the first build runs, Stop there ends it and keeps what it learned, so a file exported on another computer, which carries when you last wrote to each contact and the last mail with them, can be imported in its place.

## Address suggestions

While writing, and in the search box: the address typed first, then the ones that complete what was typed, then those that merely contain it, each with pinned contacts on top and otherwise ranked by how recently you wrote to or heard from the person. A click in an empty To, Cc or Bcc field lists the people you most recently exchanged mail with. While writing, Enter, Tab or a comma takes the first suggestion only when it completes what was typed; once a whole address is typed, they keep that address, and Ctrl+Enter always sends what was typed.

A name typed in the search box offers the people it could mean: picking one shows all mail with them, or completes the address after `from:` or `to:`, while Enter alone still searches for what was typed.

Automated senders you never wrote to (noreply, notifications, bulk-mail domains) start out hidden, so they are not suggested until you unhide them in Contacts, and × beside a suggestion while writing hides that address.

## Rules

Rules, under Contacts in the folder list (or `g r`), sort, mark and answer mail by themselves. A rule says When it runs (as new mail arrives in its folders, or only when you run it, on them), If and Except if (conditions on the people, the content and the message), and Then what it does: move, label (Gmail), archive, delete to Trash, mark as spam, mark read or unread, star or unstar, forward, reply, notify you, and stop the rules below.

Conditions are picked as rows in Simple or written in Advanced, in the search language with more, and each rule keeps the one you chose for it; the **?** beside If lists the language with examples, and [rules.md](rules.md) maps every choice. The rules run from the top down, and where two disagree the higher one wins.

Each rule says what it does in a sentence; Test lists what it would act on, changing nothing; Rules › Activity lists what the rules did; and each run can be undone. New rule starts one from a common case. Right-click a message › Create rule from message starts one for mail like it, or, with several selected, for mail from any of their senders. Right-click a contact › Create rule starts one for mail from them, and Make a rule above a search's results starts one from the search. A rule started from mail in Spam watches Spam, where such mail arrives, and deletes what it matches.

Rules run while Baltazar Mail is open, and a tab that opens checks the mail that came meanwhile (the newest 500 messages, 200 in the Gmail edition, 14 days at most). On server, a link at the right of the Rules toolbar, opens Gmail's or Yahoo's own filters, which run whether Baltazar Mail is open or not.

Only you switch a rule on, once it can run: every rule starts off, and a change to what it does switches it off. One that forwards or replies sends at most 10 messages an hour and 50 a day. Several rules, selected as messages are, can be switched, run, moved, exported and deleted together.

Right-click Rules to export them to a file or import one. Imported rules come in switched off, except those you already have on. Keep in mailbox, at the end of that menu (in Settings, Keep the rules in mailbox), keeps the rules in a draft of your mailbox that Baltazar Mail does not show, so your other computers with it checked take them up; checking it takes the rules the draft holds, if there is one, and unchecked, the draft stays for the others.

## Attachments

Attachments are listed under the message and previewed in place: PDF with selectable text and zoom, Word with zoom, Excel and other spreadsheets, PowerPoint, older Word, RTF and OpenDocument text and slides through Yahoo's converter, images, text and code, CSV, HTML, attached messages (.eml: their sender, recipients, date and subject over their text), audio, video and ZIP listings. Anything else can be viewed as binary, as a hex dump of its first 1 MB, and a file of 100 KB or less that is text can also be viewed as text.

A picture opens whole on a grey checkerboard, as in an image editor, with its size and zoom in the title bar: the mouse wheel zooms it about the pointer (+, - and 0 work too), stopping at its own size on the way, and while it is larger than the pane, dragging moves it.

In a dark theme the viewers take the app's colours: text, code, hex dumps, CSV, spreadsheets and ZIP listings are drawn in the palette, the pages of a PDF, a Word document or a converted one stay white on its background, and an HTML attachment is darkened as a message is (☀ in the message header shows both in their original colours).

Right-click an attachment to preview or download it, or to download them all in one ZIP file, or Ctrl-click some of them first (a plain click still previews) and choose Download selected. A ZIP file holds at most 100 files and 100 MB by the sizes listed, and more is refused with the advice to select fewer. Its files are stored as they are, uncompressed and side by side with no folders, each dated with its message, and a name that repeats gets " (2)", " (3)" and so on. The files are fetched one message at a time while the status bar counts them, and Esc stops it; one that cannot be fetched is left out and named in a notice. A single file is saved as itself.

## Attachments of a folder

Right-click a folder (or Starred) › Show attachments lists every file attached to its mail in place of its messages, newest first, with its type, name, sender (the recipient for your own sent mail), size and date. An attachment sent again is listed once (on Yahoo when Yahoo names its content the same, on Gmail by the same name and size), and pictures built into a message's text or a sender's nameless logos are left out. The list is built from the search results alone, 100 messages at a time on Yahoo and 30 on Gmail (Load more, or n), so no message is opened to build it.

Click an attachment to see its message in the reader, which has no Delete button here, since deleting the message would take its attachments with it; a click on its type badge (PDF, IMG and so on, outlined under the mouse), Enter or a double click also opens the attachment, as a badge under a message does, and the viewer's arrows step through the whole list; right-click for Preview, Download, Download all, Download selected and Show the message in its folder.

Ctrl-click, Shift-click, x and Ctrl+A select attachments as they select messages in a folder, and the two ZIP downloads work as under a message, named after the folder; all is every attachment listed so far. A folder with subfolders has a Subfolders box that adds their attachments, each named with its subfolder. Nothing is added to the folder tree: the list stays until you open a folder, search or press Esc, which goes back to the folder's messages.

## Without the mouse

← and → move the keyboard between the folders, the list and the open message, Tab also stops at each attachment, and the arrow keys scroll the help, Settings and whatever else opens over the view.

Esc goes back one step at a time. It closes the composer (keeping its draft), the attachment viewer, a dialog, a menu or a contact card, stops a ZIP download or a run of the rules, clears the search and then the selection, and leaves a folder's attachments, a conversation, Contacts or Rules for the view you opened them from.

## When something cannot be done

The status bar says why, and blinks three times so that it is seen.

## When the mail service is slow

The status bar says what the app is waiting for and for how long: an answer that has not come yet, with the seconds passed, and in the Gmail edition also Gmail's limit on requests, with the seconds until it lets the next one through, the sign-in being renewed, or a request being asked again. An action tried meanwhile says the same in place of doing nothing.

In the Gmail edition, the numbers just before the time at the right end of the status bar are the quota units the last minute's requests cost, of the 6,000 Gmail allows a user a minute (amber as the app nears the pace it keeps under that, red while Gmail refuses). The time at the right end of the status bar is how long the last request took; a click on it copies this session's requests and waits (when, how long, and how each ended) under the version and the browser, to paste into a report when the app seems slow. That list holds no message, address or subject.

## When the connection drops

A computer back from sleep, or a network that changes, is waited out rather than reported. What the app was loading is asked again as soon as the network is back, while the status bar says there is no connection, for up to a minute. Past that, one notice says plainly that it is the connection and not the app, counts down to a try every 15 seconds (or Try now), and goes once a try gets through; the message list and the open message then load by themselves. Meanwhile the messages already opened in the tab can still be read.

An action that could not be sent says so in the same notice, to be done again: only reads are asked again, since a change may have been made though its answer was lost. Opened with no connection, the start page says the same at once. When Yahoo asks to confirm your sign-in, a notice says so, and its Sign in opens Yahoo's page in a small window that closes itself.

## Also

- New mail dots the folder it came to (Inbox, or where a filter or rule filed it) unless you were looking at it, until you open that folder, and the tab icon and toolbar button when it comes while you are in another app or tab, until you are back (handy for a pinned tab).
- Contact cards (right-click a message › About sender..., or hover an address in the message header) with the person's recent messages, each opening in its folder, and a link to the person in Contacts.
- Printing: the open message, or all the selected messages as one document. The print dialog opens in a tab of its own, which closes when you print or cancel; until then the mail tab says it is paused, since the browser holds it while the dialog is open.
- Anything that failed is shown in a bar under the top bar, with details to copy for a bug report.
- All settings are kept between sessions, with links at the top of Settings to Baltazar Mail's home page (its name) and to Gmail's or Yahoo's own.
- A copy installed from a release ZIP shows an Update button beside the gear when a newer release is out.

## One tab

The app is made to run in one tab, which the toolbar button brings back. A second one works as well as it can, and a setting changed in one applies to all.

## Gmail: what differs

The Gmail edition has the same interface and the same features, with these differences that come from Gmail itself:

- There are no linked mailboxes: a Google account's mail is one mailbox in Gmail's API.
- Gmail's labels are the folders: a message with no label is in All Mail, and Archive moves it there.
- A move takes the message out of the folder it is shown in and keeps its other labels, also in Trash and Spam, and undo puts back exactly what the move changed.
- Spam and Trash are Gmail's; Mark all read, Empty Trash and Empty Spam work on the label, 100,000 messages at a time.
- Renaming a folder renames the labels nested under it.
- There is no document converter, so PowerPoint, Keynote, older Word, RTF and OpenDocument text and slides have no preview: they can be downloaded, or viewed as binary or text like any other file without one. PDF, Word .docx, spreadsheets of every kind, images, text and ZIP files are previewed as in the Yahoo edition.
- Images in messages load straight from the senders' servers when the setting allows, since Gmail's API hands over the message as the sender wrote it (see [PRIVACY.md](https://github.com/gdevic/baltazar-mail/blob/main/PRIVACY.md)).

Gmail's API has a quota per user (by default 6,000 units a minute, where a page of 100 messages costs about 2,000 the first time it is seen and 5 after), so the extension paces its requests and builds Contacts over time: starting two minutes after the mailbox first opens, it reads the newest 2,000 messages of each of Sent, Inbox and All Mail a little at a time, only once you have left the app alone for a minute (or its tab is in the background), which adds up to an hour at most and carries on across sessions; until it is done, address suggestions come from what has been read so far. How the adapter maps Gmail onto the client is in `gmail-api.md`.
