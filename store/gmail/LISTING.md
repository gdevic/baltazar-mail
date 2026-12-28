# Baltazar Mail for Gmail™: store submission kit

Everything to paste into Microsoft Partner Center and the Chrome Web Store Developer Dashboard for Baltazar Mail for Gmail. It is published as [Baltazar Mail for Gmail on Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail-for-gmail/ipbakmoadhbaoocbgbalhgkohiigbpng) (`ipbakmoadhbaoocbgbalhgkohiigbpng`) and [Baltazar Mail for Gmail on the Chrome Web Store](https://chromewebstore.google.com/detail/baltazar-mail-for-gmail/bffamcbmkagdgmjnfjlpmnahpagehana) (`bffamcbmkagdgmjnfjlpmnahpagehana`), items separate from the Yahoo Mail™ edition's (whose kit is in `store/yahoo`). An update uploads the new package to those items, which keeps their ids, so installed copies keep their settings, Contacts and redirect address, and with it the user's Google™ client. The package is the release's `baltazar-mail-gmail-<version>-store.zip`, the built extension with `manifest.json` at the top level as the stores require; an update's version must be higher than the one published. It carries no OAuth client, so a store copy opens, like a ZIP copy, with the setup guide, where each user makes their own free Google client (Personal mode), and the guide shows that copy's redirect address. A package that signs in with one click instead needs a shared client that Google has verified for the restricted Gmail scope, built in with `gmail/local.json` (`node tools/build.js gmail --store`, then zip the contents of `dist/baltazar-mail-gmail`); see `docs/google-setup.md`. The extension's name and short description come from the manifest. Images are in this folder; `node tools/screenshots.js --store gmail` regenerates them.

## Account

Individual account, publisher display name "Goran Devic".

## Availability

Visibility: Public. Markets: all.

## Properties

- Category: Communication if offered, otherwise Productivity.
- Website, the Homepage URL on the Chrome Web Store: https://baltazarstudios.com/baltazar-mail/
- Support contact, the Support URL on the Chrome Web Store: https://github.com/gdevic/baltazar-mail/issues
- Mature content: not checked.

## Privacy

Single purpose description:

> Baltazar Mail for Gmail™ is an alternative reading and writing interface for the user's own Gmail account. It shows the user's labels and messages, previews attachments, and sends mail, through the Gmail API with a Google™ sign-in the user grants in the extension.

Permission justifications:

- `identity`: Opens Google™'s own sign-in page in a window when the user clicks Sign in with Google, through the OAuth client the user set up, and receives the access token Google answers with. The extension never sees a password. The token is renewed silently while the browser keeps the user's Google session, and Sign out in Settings revokes it.
- `storage`: Keeps the user's settings (layout, theme, fonts, intervals) on this computer, and, for the browser session only, the Google™ access token, so the extension does not ask Google for every request.
- Host permissions: All mailbox operations (labels, message lists, search, reading, attachments, moving, deleting, drafts and sending) go to the Gmail™ API on gmail.googleapis.com, with the token from the user's sign-in. Host permission https://oauth2.googleapis.com/*: revoking the token when the user signs out.
- OAuth scope `https://mail.google.com/`: The extension reads, writes and sends mail, and permanently deletes messages when the user empties Trash or Spam or deletes a message already in Trash; the narrower Gmail™ scopes do not allow permanent deletion.

Remote code: No.

Data usage: none checked.

Certify: data is not sold, not used for purposes unrelated to the single purpose, and not used for creditworthiness or lending. No analytics, telemetry or advertising.

Privacy policy URL: https://github.com/gdevic/baltazar-mail/blob/main/PRIVACY.md

## Store listing (English)

The description names features in sentences, not lists: the Chrome Web Store rejects runs of format or product names as keyword spam.

Extension name: Baltazar Mail for Gmail™ (from the manifest)

Short description (from the manifest): A fast, ad-free client for Gmail™ that signs in with your Google™ account after a guided setup. Not affiliated with Google.

Description:

> Baltazar Mail for Gmail™ is a fast, clean, ad-free way to read and write your Gmail. It opens in its own tab, where the first time a short guide helps you make your own free Google™ client, on Google's own pages; then click Sign in with Google, Google asks which account and what permission, and the extension keeps you signed in while the browser does.
>
> Reading: a three-column or stacked layout with resizable panes, sixteen light and dark palettes in different hues with a contrast slider, an adjustable text size, and a dark reading pane that darkens messages to match while keeping their hues and leaving images untouched. Your labels are the folders, nested as you named them, and a Starred view collects starred mail from every one of them but Spam and Trash. A message's whole conversation can be listed from all your labels, each reply beneath the message it answers. The usual tracking pictures are taken out of every message, and links can be cleaned of tracking tags and of redirects that carry their destination.
>
> Mailbox: mark messages read or unread, star, archive, move, delete or report them as spam, one at a time or as a selection, with multi-level undo and redo and an undo history where you can undo an older action and keep the newer ones. Labels can be created, renamed, moved and nested, empty ones deleted, and Trash and Spam emptied, all from a right-click menu.
>
> Search: the open label and the ones nested under it, or all mail with Shift+Enter, with a count of matches in other labels below. Words can be combined with AND, OR, NOT and parentheses, and narrowed with from:, to:, subject:, has:attachment, is:unread and dates. Typing a name offers people from Contacts, and picking one lists all mail with that person.
>
> Writing: new messages, replies that keep their thread, and forwards that keep the original's attachments, rich text, with a picker for common symbols and your own, or plain text, inline images that can be resized, automatic drafts and undo-send. A reply or forward quotes the original as you read it. Several selected messages can be answered in one reply, or forwarded in one message, each attached whole.
>
> Contacts: everyone in your own mail, learned from the message headers and suggested as you write, with automated senders left out. Pin, hide, rename or delete people, see the recent mail with each, write to several at once, and export the list to a text file you can edit and import back, also on another computer in place of building it there.
>
> Rules: file, label, mark, forward or answer mail as it arrives, or when you run them. Test shows what a rule would catch before anything changes, and each run can be undone. A rule that forwards or replies does so only once you switch it on, and at most 10 times an hour and 50 a day. Keep in mailbox keeps the rules in a draft in your mailbox, so the extension on your other computers uses the same rules.
>
> Attachments open in place: documents, spreadsheets, images and media are previewed without downloading; documents are read inside an isolated sandbox with no access to your session. A label's attachments can be listed in one place, with those of the labels nested under it if you like, and several files downloaded together as one ZIP file.
>
> Privacy: no server, no analytics, no ads. Your mail goes only between your browser and Google; pictures in a message load from the sender's own server, when your setting lets them. The source code is public at github.com/gdevic/baltazar-mail.
>
> Baltazar Mail for Gmail is an independent project, with its home page at baltazarstudios.com/baltazar-mail. Gmail and Google are trademarks of Google LLC. Baltazar Mail for Gmail is not created by, affiliated with, or endorsed by Google LLC.

Logo: `logo-300.png`

Small promotional tile (440 x 280): `promo-small.png`

Large promotional tile (1400 x 560): `promo-large.png`

Screenshots (1280 x 800), in this order: `screenshots/light.png`, `screenshots/rules.png`, `screenshots/dark.png`, `screenshots/contacts.png`, `screenshots/attachments.png`, `screenshots/settings.png`, `screenshots/setup.png` (the page a new install opens with). Microsoft Edge Add-ons takes six at most: leave out `screenshots/settings.png` there. The Chrome Web Store takes five at most: leave out `screenshots/contacts.png` and `screenshots/settings.png` there.

Video, in the YouTube video URL field on Edge and the promo video field on the Chrome Web Store: https://www.youtube.com/watch?v=LhY4IClnhJk

Microsoft requires ads to be turned off on the video. It is the same video for both editions, and it shows the Yahoo Mail™ edition.

Search terms (7 terms, 14 words): gmail; gmail client; email client; webmail; ad-free email; dark mode email; pdf attachment viewer

## Notes for certification

Partner Center takes at most 2,000 characters here.

> To test: the extension opens its tab when installed (afterwards, click the Baltazar Mail for Gmail™ toolbar button). Its sign-in page guides the reviewer through making a Google™ client on Google's own Personal mode page: copy the redirect address the page shows, create a client of type Web application with it, paste its Client ID, switch on the Gmail API, then Sign in with Google with the same account (the reviewer's own, or a test account; nothing in the account changes unless the reviewer moves, deletes or sends mail, switches on or runs a rule, or checks Keep in mailbox, which saves one draft in Drafts). Things to try: open a label and a message, search (the ? beside the box explains the syntax), open an attachment under a message, right-click a label for Show attachments, open Contacts and Rules at the bottom of the folder list, write to yourself with New message, and open Settings (gear button), where Sign out revokes the sign-in.
>
> How it works: the extension uses the Gmail API (gmail.googleapis.com) with an OAuth 2.0 token obtained through chrome.identity's web auth flow from Google's own sign-in page, through the user's own OAuth client; it never sees or stores the password, and uses no client secret. The token lives in session storage and is renewed silently; the extension opens Google's window only when the sign-in button is clicked.
>
> No remote code. No analytics or third-party services: a store install talks only to Google, apart from images in messages, which load from the senders' own servers when the user's setting allows. (A copy from GitHub, loaded unpacked, also asks GitHub once a day for a newer version; a store install never does.)
>
> Attachments are parsed by bundled open-source libraries (PDF.js, docx-preview, SheetJS, JSZip, DOMPurify) inside a manifest sandbox page with an opaque origin and no extension APIs. Source, security notes and a privacy policy: https://github.com/gdevic/baltazar-mail

## Test instructions

The field takes at most 500 characters.

> The extension opens its tab when installed (later, its toolbar button does). Its sign-in page guides the reviewer through making a Google™ client on Google's Personal mode page: copy the redirect address it shows, create a Web application client with it, paste its Client ID, switch on the Gmail API, then Sign in with Google. Then open a label, a message and an attachment, search, and open Contacts, Rules and Settings. Nothing in the account changes unless mail is moved, deleted or sent.
