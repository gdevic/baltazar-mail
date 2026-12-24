# Security

## Reporting a vulnerability

Report security problems privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** (https://github.com/gdevic/baltazar-mail/security/advisories/new). Please do not open a public issue. Say what you found, how to reproduce it, and which extension (Yahoo™ or Gmail™) and version you used.

This is a one-person project. Expect an acknowledgement within a few days and a fix as fast as its severity warrants. Reports are credited in the release notes unless you prefer otherwise.

## Supported versions

Only the latest release receives fixes. Store installs are updated by the browser. For a ZIP install, put the new release's files into the same folder and click Reload on the extensions page (`docs/install.md` explains how).

## What is in scope

Baltazar Mail runs with your Yahoo Mail™ session, and Baltazar Mail for Gmail with a Google™ sign-in that can read, write and delete your mail. The most important problems are anything that lets a message, an attachment or a web page read your mail, act as you, or send data anywhere other than your mail service. Problems in Yahoo's or Google's own services are out of scope; report those to them.

## How the extensions are protected

The two extensions are the same code with one module swapped: the adapter that talks to the mail service. Everything below applies to both unless it names one.

### Network

- Each extension's Content Security Policy (in `manifest.json`) lets its pages connect only to its mail service (`mail.yahoo.com` and its subdomains; `gmail.googleapis.com` and `oauth2.googleapis.com`), and to `api.github.com` for the daily release check of ZIP installs. The browser enforces this, so a fault in the code cannot send a request with a body to a third party, or read an answer from one. The policy governs neither a tab that is opened nor a WebRTC connection, so it would not stop code planted in the extension or in a bundled library from sending data out by one of those.
- Host permissions are limited to the same hosts.
- Images are the exception. The Yahoo extension loads them only from Yahoo's image proxy, never from Yahoo's mail hosts. The Gmail extension's pages (the app, the reader frame and the print page) may load an image from any `https:` host, because Gmail's API hands over the sender's HTML with its original image addresses.
- An image request can carry data in its address, so in the Gmail extension a message, or code running in the app, could reach any host that way. The protections below keep script from running in messages, and PRIVACY.md says what a loaded image tells its sender.

### Sign-in

Yahoo:

- The extension reuses the browser's Yahoo session and never sees a password.
- When Yahoo asks to confirm the sign-in, or there is no session, the Sign in button opens Yahoo's own page in a window of its own. The extension cannot read that window (it has no permission to run scripts in pages), closes it once the session works, and never opens it by itself.

Gmail:

- The extension signs in through Google's own page, with an OAuth client of your own, whose Client ID the sign-in page keeps (a build may carry one instead). No client secret is used or stored; the implicit grant needs none.
- The setup guide links only to fixed addresses of Google's console, with at most the digits of the Client ID's project number added.
- The extension holds only an access token, in session storage. It lasts an hour and is renewed silently, for the signed-in account only: Google is told which account, and a token for any other is refused.
- The token never appears in a URL the extension requests.
- Sign out revokes the token at Google, which withdraws the permission, and forgets the token, the account you signed in with and Contacts. PRIVACY.md says what stays. When Google does not confirm the revocation, you are told and stay signed in.
- Reload every open mail tab after you sign in as another account. Until then a message waiting to be sent, and the composer's address and signature, are still the first account's, and go out through the second.
- Google's window opens only when the sign-in button is clicked.

### Message content

- Message HTML is cleaned with DOMPurify, whether or not the service cleaned it first (Yahoo does, Gmail does not).
- Before any HTML from outside is parsed (a message, pasted text, a converted attachment, what an assistant writes), every `on...` attribute is renamed `x-on...`, so no event handler is ever parsed as one.
- A message is shown in a sandboxed frame where scripts cannot run, both by the sandbox and by the frame's own Content Security Policy. The frame shares the app's origin only so that keyboard shortcuts work while a message has focus.
- The frame loads images only from where the extension allows (Yahoo's image proxy, or for Gmail any `https:` host) and from data: URLs. Images are asked for without a referrer.
- No extension page may load an image from Yahoo's mail hosts, so mail cannot make a request that carries your Yahoo cookies.
- Tracking pictures are removed before a message is shown, printed or quoted, whatever the image setting: a remote picture whose `src` is one pixel or none by its attributes or inline style, or one at a known open-tracking address (at Yahoo, the original address the image proxy carries). A size counts when it is given in pixels, or as zero. A message's own inline parts are never taken for one.
- Other tracking pictures stay: one sized in other units, by a style sheet or not at all, and one loaded through a `srcset`, a `<source>`, an SVG image, a poster or a background. Any picture that loads can tell its sender the same.

Remote images held back:

- Where the reader holds back remote images (Spam, Trash, or the setting), quotes in replies and forwards, and printed copies, hold them back too.
- A picture held back while a reply or forward was written stays held in its saved draft and in its copy in Sent, until you click Load images. Its recipients still get it. This is not yet verified for Yahoo, whose servers clean the HTML they store and may drop the mark that holds it.
- What a rule sends is put together where nothing loads.

Styles:

- A message's own style sheets lose the rules with an attribute selector or `:has()`, which could pick an image by what the message says. Some crafted rules still can: they get past that screen, or compare an attribute's value or the width of a text in a container query. Each such image tests one guess about that message, never about another message or the rest of the app.
- A style can still pick an image by what it sees of the page it is shown in: the window's width, a dark or light theme, the kind of pointer, what the pointer is over, the direction of the text and the message's own structure. It can also tell that the message was printed, how long it was open, that it was scrolled to its end, that a reply was begun, and which of the fonts it asks for are installed. In the Gmail extension such an image comes from the sender's server, which learns that much (PRIVACY.md says so).
- A printed message is kept in its own section, so that its styles do not change the printed header. A crafted style sheet can still lay the message over it.
- A reply or forward carries none of the sender's style sheets, which would otherwise apply to your own text too. What they give the quoted message is written into its elements, worked out in a frame that runs and loads nothing.
- The composer keeps the pictures it holds back under attribute names of its own. Those names are dropped from any message, paste or draft put into it, so a sender cannot use them to change a link, a picture or a style as the message is sent.

### Attachments

- Attachment files are parsed (PDF.js, docx-preview, SheetJS, ZIP listings, text) in `render.html`, a sandbox page with an opaque origin, no cookies, no extension APIs and a policy that blocks every request but those for its own files. What that policy does not govern is under Network.
- Links and keys the sandbox reports back are checked before the extension acts on them: a link must be a web or mail address. That you clicked it is not checked.
- An HTML attachment and an attached message (.eml) are cleaned as a message is, and shown in a sandboxed frame where scripts cannot run, both by the sandbox and by the frame's own Content Security Policy. The frame loads nothing from the network, only pictures the file itself holds, and shares the app's origin only so that Esc and the arrow keys work while it has focus.
- An SVG picture is shown as a bitmap drawn from it, so a picture opened in a tab from the viewer is never a document of the sender's under the extension's address.

### Outgoing mail (Gmail)

The Gmail extension builds what it sends with its own RFC 822 writer, from the composer's fields.

- Display names, subjects and file names are encoded, so no header can be injected through them.
- An address is written only when it is a single address, without white space or the characters that separate addresses, so none can add a recipient or a header line. An address header read from a message gives only such addresses.
- A reply's threading headers carry message ids only, a bounded number of them.

### Rules

- A rule acts through the app's own actions: each run is one entry of the undo history and is listed in Rules › Activity.
- Delete moves to Trash; no rule deletes for good.
- A rule is on only if it can run. Every rule you create starts off, and a change to what a rule does switches it off. A rule read from a rules file comes in off, unless the rule of that id is on already and does the same.
- A condition that does not read, or reads as nothing, and a rule with no condition at all, keep the rule off; none becomes a rule for every message.
- A rule's regular expressions, and every text they are matched against, are bounded in length.
- A folder a rule names is found by its id only in the account the rule was made in. From another account, or a rules file of another, it is found only by its kind (Inbox, Spam) or its name, so a rule never files mail into an unrelated folder that happens to have the same id.

Rules that forward or reply:

- Only you switch one on. One read from a rules file, kept from another account in the same browser, or new or changed in what it does on another computer through Keep in mailbox, comes in off.
- It sends through the undo-send queue, at least 10 seconds after it is queued: at most once for each message, at most 10 times an hour and 50 a day, and a reply at most once to each sender in the days the rule says.
- A reply goes to the message's From address alone, the one these checks look at, never to a Reply-To address, which could name anyone.
- A reply's text is the rule's and your signature alone, never the message it answers. Its subject is that message's subject after `Re:`, and it is addressed with the name the sender gave, so those two can hold a stranger's words. A sender writes From as freely as Reply-To, so a quote would let anyone have your address send their text, links and pictures to a person of their choosing.
- A reply never answers a mailing list, bulk mail, mail sent automatically, an address that takes no answer, a delivery notice or your own mail, which could start a loop. In the Gmail extension a header that a message repeats is read by its first value.
- A forward never goes back to the address the message came from, so two accounts forwarding to each other stop at once. Mail sent automatically (`Auto-Submitted`) and delivery notices are never forwarded.
- The Gmail extension marks what a rule sends with `Auto-Submitted` (RFC 3834), so the recipient's own automatic replies and rules leave it alone. The Yahoo extension's sends carry no such mark, so a ring of three or more accounts forwarding to one another through it is held only by the limits above.

### Bundled libraries and releases

- Every third-party file is recorded with its source and SHA-256 in `ext/vendor/vendor.json`.
- GitHub Actions compares each file with its published original, and looks up known vulnerabilities in the OSV database, on every change to the libraries, weekly and before each release. The tests check the recorded hashes on every push to main and on pull requests.
- CodeQL scans the extensions and the workflows on every push to main, on pull requests and weekly.
- Release ZIPs are built by GitHub Actions from a tagged commit, never on a personal machine, and carry a signed build provenance. Verify one with `gh attestation verify baltazar-mail-yahoo-<version>.zip -R gdevic/baltazar-mail` (or `baltazar-mail-gmail-<version>.zip`).
- The workflows name every action they use by a commit, not by a tag that could be moved.

## Reviews

The latest independent review, on 24 December 2026, covered both extensions after version 0.26.1 and the supply chain. It found no way for mail, attachments or a web page to run script or reach your session or token. Two of its findings are fixed: a sender could change what a reply or forward carried from what the composer showed, and the rules of an imported file came in switched on. [docs/security-review.md](docs/security-review.md) lists the others, except for any whose details would help an attacker, which are left out until they are fixed, and says how a review is done.

Earlier reviews, on 8 December and 21 November 2026 of both extensions and on 31 October and 1 November 2026 of the Yahoo extension, are summarised there too.

## Known limits

Each extension acts with your mail session. The protections above are against mail, attachments, files and web pages. They could not stop the extension's own code, or a bundled library, if it were compromised: it could misuse the mail service itself, such as by sending mail as you, or send data out by the ways the policy does not govern (see Network).

That is why the extensions' own code is plain, unminified JavaScript, and the bundled libraries are their published releases, compared with the originals: what is in this repository is exactly what runs. Each extension is assembled by copying the shared files and its edition's files with no transformation; only the manifest is written, to add the version and, for a Gmail build given one, the OAuth client id.
