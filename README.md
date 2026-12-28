# Baltazar Mail

[![Release](https://img.shields.io/github/v/release/gdevic/baltazar-mail)](https://github.com/gdevic/baltazar-mail/releases)
[![Yahoo: Chrome Web Store](https://img.shields.io/chrome-web-store/v/kkphbfhheikioedcgnjmeldabekdcnib?label=Yahoo%3A%20Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/baltazar-mail/kkphbfhheikioedcgnjmeldabekdcnib)
[![Yahoo: Edge Add-ons](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Ffmfafokapbejponlbknighiecagfcnai&query=%24.version&prefix=v&label=Yahoo%3A%20Edge%20Add-ons&color=ea7233)](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail/fmfafokapbejponlbknighiecagfcnai)
[![Gmail: Chrome Web Store](https://img.shields.io/chrome-web-store/v/bffamcbmkagdgmjnfjlpmnahpagehana?label=Gmail%3A%20Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/baltazar-mail-for-gmail/bffamcbmkagdgmjnfjlpmnahpagehana)
[![Gmail: Edge Add-ons](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fipbakmoadhbaoocbgbalhgkohiigbpng&query=%24.version&prefix=v&label=Gmail%3A%20Edge%20Add-ons&color=ea7233)](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail-for-gmail/ipbakmoadhbaoocbgbalhgkohiigbpng)
[![Tests](https://github.com/gdevic/baltazar-mail/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/gdevic/baltazar-mail/actions/workflows/tests.yml)
[![CodeQL](https://github.com/gdevic/baltazar-mail/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/gdevic/baltazar-mail/actions/workflows/codeql.yml)
[![Docs](https://github.com/gdevic/baltazar-mail/actions/workflows/docs.yml/badge.svg)](https://gdevic.github.io/baltazar-mail/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A fast, ad-free mail client for Yahoo Mail™ and Gmail™, as an extension for Chrome, Edge and other Chromium browsers. It comes in two editions, which can be installed side by side:

- **Baltazar Mail**, for Yahoo™, uses the Yahoo sign-in already in your browser. There is nothing to set up.
- **Baltazar Mail for Gmail** signs in with your Google™ account. Its sign-in page guides you through a one-time setup.

No server, no analytics, no ads: your mail goes only between your browser and your mail service.

Home page: [baltazarstudios.com/baltazar-mail](https://baltazarstudios.com/baltazar-mail/). User guide and FAQ: [gdevic.github.io/baltazar-mail](https://gdevic.github.io/baltazar-mail/). A blog post with a tour of the features and how the extension protects your mail: [Baltazar Mail: an ad-free mail client for Yahoo Mail and Gmail](https://baltazarstudios.com/baltazar-mail-ad-free-mail-client/).

![Baltazar Mail in the light theme: folders, two of them dotted for new mail, message list and preview, with photo attachments listed under the message](docs/screenshots/light.png)

## Features

Everything a mail client does, and:

- **Attachments open in place:** PDF, Office documents, spreadsheets, pictures and ZIP listings, without downloading. Right-click to download several at once in one ZIP file.
- **Conversation view:** right-click a message › Show conversation lists (or press 'w') the whole exchange from all your folders, each reply beneath the message it answers.
- **Linked mailboxes (Yahoo):** a mailbox you added to your Yahoo account, such as a Gmail address, has its own section in the folder list, under a heading you can rename and close. You read, delete, archive, move and answer its mail within that mailbox.
- **A folder's attachments in one list:** right-click a folder › Show attachments lists every attachment in its mail, with its subfolders' if you like, such as the tickets and itineraries of a trip.
- **Powerful email rules:** file, mark, label, forward and answer mail as it arrives or when you run them. Pick the conditions from lists (Simple) or write them in the search language with more, with `and`, `or`, `not` and parentheses (Advanced, with its grammar a click away); each rule says what it does in a sentence. Activity says where a message went, every run can be undone, and the rules back up to a file or follow you to your other computers (Keep in mailbox).
- **Contacts:** everyone in your mail, learned from the message headers and suggested as you write. Pin, hide, rename or delete them, write to several at once, and export the list to a text file you can edit and import back, also on another computer in place of building it there.
- **Sixteen light and dark palettes**, with a dark mode that darkens the messages to match.
- **Undo for everything:** several levels of undo and redo for mailbox actions and Contacts, an undo history where you can undo an older action and keep the newer ones, and undo-send.
- **The usual tracking pictures removed** from every message, and **tracking removed from links** when you switch it on.
- **A new-mail dot** on each folder new mail came to while you were looking elsewhere, until you open it, and on the tab and the toolbar button for mail that came while you were away from the tab, handy for a pinned tab.
- **Keyboard shortcuts** throughout; press `?` in the app.

[docs/features.md](docs/features.md) describes every feature, and what differs in the Gmail edition. [docs/rules.md](docs/rules.md) maps every choice a rule offers.

![Attachment viewer showing a PDF review document over the message](docs/screenshots/viewer.png)

![Rules: the rules in the order they run, each with its switch, a link to Yahoo's own filters, and one rule in the editor with its sentence, its conditions picked in Simple, an exception, its actions and what a Test on Inbox finds](docs/screenshots/rules.png)

![Dark theme: a conversation above the darkened message, each reply beneath the message it answers, and the undo history with one older action undone](docs/screenshots/dark.png)

![Contacts: the people you have written to, and one person's page with what can be done and the recent mail with them](docs/screenshots/contacts.png)

![A folder's attachments: the files in the mail of a folder and its subfolders in one list, beside the message one of them came with](docs/screenshots/attachments.png)

![Settings: a link to Yahoo's own settings, then layout, theme with palettes and contrast, size, writing with the default font shown on a line of a message, images, links, behaviour (with keeping the rules in the mailbox) and Contacts](docs/screenshots/settings.png)

All names, addresses and messages in these screenshots are invented.

## Install

**From a store**, which keeps it up to date:

- **Baltazar Mail**, for Yahoo, from the [Chrome Web Store](https://chromewebstore.google.com/detail/baltazar-mail/kkphbfhheikioedcgnjmeldabekdcnib) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail/fmfafokapbejponlbknighiecagfcnai). Be signed in to mail.yahoo.com in the same browser profile, then click the Baltazar Mail toolbar button.
- **Baltazar Mail for Gmail**, from the [Chrome Web Store](https://chromewebstore.google.com/detail/baltazar-mail-for-gmail/bffamcbmkagdgmjnfjlpmnahpagehana) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail-for-gmail/ipbakmoadhbaoocbgbalhgkohiigbpng). The extension opens its tab and guides you through the sign-in ([each step, with pictures](docs/gmail-sign-in.md)).

**Any Chromium browser (version 147 or later), from a ZIP:**

1. Download `baltazar-mail-yahoo-<version>.zip` or `baltazar-mail-gmail-<version>.zip` from the [latest release](https://github.com/gdevic/baltazar-mail/releases/latest) and unzip it into a folder you will keep.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select the `baltazar-mail-yahoo` or `baltazar-mail-gmail` folder.
4. Go on as with a store copy, above.

To update a ZIP copy, unzip the new release over the same folder and click **Reload** on the extensions page. [docs/install.md](docs/install.md) has the details, and [CHANGELOG.md](CHANGELOG.md) says what each release changes.

## Documentation

The [user guide and FAQ](https://gdevic.github.io/baltazar-mail/) are built with MkDocs and the Material theme from the pages in `docs/`, so they change with the code and each tag carries the docs of its version. `mkdocs.yml` lists the pages on the site, in the order of its menu; the notes for developers in `docs/` (the Yahoo and Gmail API notes and the security review) stay off it. To change the docs:

1. Edit the pages in `docs/`. A new page goes into `nav` in `mkdocs.yml`, or it is not on the site.
2. Preview: `node tools/docs.js` serves the site at http://127.0.0.1:8000/baltazar-mail/ and reloads it on every save. It needs Python 3 and makes its own environment in `out/docs-venv` on first use, with the versions pinned in `tools/docs-requirements.txt`, the same ones the site is published with.
3. Check: `node tools/docs.js build` builds the whole site into `out/docs-site` and fails on a broken link or a missing page, as the publishing run does.
4. Commit and push to main. Pushing publishes nothing by itself.
5. Publish: each release publishes the docs of its tag to GitHub Pages (the last job of the Release workflow, which calls `.github/workflows/docs.yml`), so the site describes the version users have. To publish a fix between releases, run the Docs workflow from the Actions tab and enter `main` as the tag or branch; left empty, it publishes the latest release tag again.

## Security and privacy

Each extension talks only to its mail service, with two exceptions: a ZIP copy asks GitHub once a day whether a newer release exists, sending nothing about you or your mail, and in the Gmail edition images in messages load from their senders' servers when your setting allows. Attachments are read in a sandbox with no access to your session. See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md).

## License

MIT, see [LICENSE](LICENSE). The bundled third-party libraries keep their own licences, listed in [`ext/vendor/README.md`](ext/vendor/README.md).

Baltazar Mail is an independent project by [Baltazar Studios](https://baltazarstudios.com). Yahoo and Yahoo Mail are trademarks of Yahoo Inc., and Gmail and Google are trademarks of Google LLC. Baltazar Mail and Baltazar Mail for Gmail are not created by, affiliated with, or endorsed by Yahoo Inc. or Google LLC.
