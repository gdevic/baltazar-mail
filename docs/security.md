# Security

A mail client holds the keys to your mailbox, so Baltazar Mail is built with security first. This page says, in plain terms, how it keeps your mail and your account safe. The technical detail, every protection and how it is checked, is in [SECURITY.md](https://github.com/gdevic/baltazar-mail/blob/main/SECURITY.md).

## Your mail goes only to your mail service

Baltazar Mail has no server of its own. Each extension talks only to its mail service, Yahoo Mail™ or Gmail™, and the browser itself enforces it: the extension's security policy lets its pages connect to no other address. There are two exceptions: a copy installed from a ZIP asks GitHub once a day whether a newer release exists, sending nothing about you or your mail, and in the Gmail edition the images in a message load from their senders' servers when your setting allows. The [privacy statement](https://github.com/gdevic/baltazar-mail/blob/main/PRIVACY.md) lists every address it talks to and everything it keeps on your computer.

## Your password and sign-in

- **Yahoo:** the extension uses the Yahoo sign-in already in your browser and never sees your password. When Yahoo asks you to confirm your sign-in, you do it on Yahoo's own page, which the extension cannot read.
- **Gmail:** you sign in on Google™'s own page, through a Google client you made yourself, so no one else's app stands between you and your mail. The extension never sees your password: it holds only a token that lasts an hour, kept until the browser closes and renewed for your account alone. Sign out withdraws it at Google.

## Mail cannot attack you

Anyone can send you mail, so every message is treated as hostile:

- A message is cleaned before it is shown, and shown in a sealed frame where no script can run.
- The usual tracking pictures, the invisible images that tell a sender you opened a message, are taken out of every message. A sender can disguise one, and any image that loads can tell its sender the same, so you can also have images load only when you ask.
- PDFs, Office documents, text and ZIP files are opened in an isolated sandbox with no access to your mail or your sign-in, under a policy that blocks requests to the network.
- An HTML attachment or an attached message is cleaned and shown in a sealed frame, as a message is, and loads nothing from the network.

## Rules cannot run away

- Every rule you make starts switched off, and a change to what it does switches it off again: only you switch a rule on. A rule you import from a file arrives switched off too, unless you already have the same rule on, and so does one from another computer that forwards or replies.
- A rule that deletes moves mail to Trash; no rule deletes for good. Every run of the rules can be undone.
- A rule that forwards or replies sends at most 10 messages an hour and 50 a day. A reply goes only to the sender, never quotes the text of the message it answers, and never answers a mailing list, an automated sender or your own mail.

## What you install is what was reviewed

- The code is plain, readable JavaScript, not minified or compiled: what is in the [repository](https://github.com/gdevic/baltazar-mail) is exactly what runs in your browser.
- The few third-party libraries are their published releases, compared with the originals and looked up in the database of known vulnerabilities, on every change and every week.
- Release ZIPs are built by GitHub from the published source, never on a personal computer, and GitHub signs a record of each build that anyone can verify.
- Every change is scanned by GitHub's code analysis, and the extensions are reviewed for security regularly by reviewers that had no part in writing the code, with every finding shown on the real extension. [The latest review](https://github.com/gdevic/baltazar-mail/blob/main/docs/security-review.md) says what was checked and what was found.

## Reporting a security problem

Please report it privately, not in a public issue: on GitHub, open [Report a vulnerability](https://github.com/gdevic/baltazar-mail/security/advisories/new). Say what you found, how to reproduce it, and which edition and version you used. Only the latest release receives fixes, so keep Baltazar Mail up to date; a store keeps it so by itself.
