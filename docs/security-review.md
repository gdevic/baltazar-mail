# Security review, 8 December 2026

An independent review of commit 773aa29 (version 0.25.0), the first since rules, Keep in mailbox and the quote styles of replies were added, covering both editions, the one for Yahoo Mail™ and the one for Gmail™, and the supply chain. It was done by two AI agents that had no part in writing the code, one for each edition, each given the source, the threat model below, the surfaces changed since the last reviewed commit (3934a9d) and the instruction to break the claims of SECURITY.md and PRIVACY.md. Every finding was shown by a script running hostile mail through the real built extension against a mocked Yahoo™ or Gmail, or, for the supply chain, by a script over the workflows and build in a throw-away clone, then checked against the code, and fixed or decided. The findings that were fixed are not listed here; each has a scenario in tools/review.js, which the tests run on every push and before every release.

## Threat model

Anyone who can send the user mail (body HTML and CSS, plain text, subject, display names, addresses, From included, Reply-To and References, attachments of any type, file names, the MIME structure itself; Gmail hands over the sender's HTML unfiltered), a web page open in the same browser, a file the user is persuaded to import (a rules file or a Contacts file), a compromised bundled library, and anyone who can influence a build or release. Assets: the Yahoo session and the Google™ access token, the mail, the ability to act as the user (rules that send by themselves included), Contacts, and the user's privacy.

## Findings

| # | Finding | Edition | Severity | Outcome |
|---|---|---|---|---|
| 1 | A tracking picture that names its address in a `srcset` or a picture's `<source>`, or is sized by a style sheet or not at all, stays in the message: only an image's `src` and its size in attributes or inline style are judged | both | Medium | Kept |
| 2 | A message's style sheet can still pick an image by values the message holds, through `:lang()` or through `attr()` with a container query, which the screen of selectors does not catch | Gmail | Low | Kept |
| 3 | A `v*` tag pushed on any commit is built, attested and published as a release; only a release started by hand must run from main | supply chain | Medium | Not relevant |
| 4 | The comparison of the bundled libraries with their published originals takes each source from `vendor.json` in the same commit, so a commit can name a source of its own | supply chain | Low | Kept |
| 5 | The Yahoo edition's rule sends carry no `Auto-Submitted` header, so a ring of three accounts forwarding to one another is held only by the send limits | Yahoo | Low | Kept; SECURITY.md says only the Gmail edition marks what a rule sends |
| 6 | A rule read from a rules file, or from the mailbox through Keep in mailbox, comes in switched on unless it forwards or replies, so a shared file or a planted draft could bring in a rule that deletes mail | both | Low | Kept: forward and reply rules come in off, the others as the file or the draft has them |

## Hardening left

- All rule sends share one budget of 10 an hour and 50 a day, so mail that sets off a reply rule can use it up and hold back the user's forwards; and a send is known as done by the Message-ID its sender wrote.
- The quote styles of a reply, a forward or a rule's send bound only the selectors that match, so a style sheet of many costly selectors that match nothing can slow the tab.
- Yahoo's image proxy fetches any address it is given, and the Gmail app page may load images from any `https:` host, which its reader frame inherits; an HTML injection into an app page could use either to reach any host, and none was found.
- The release job keeps its write credentials while the comparison with published originals unpacks downloaded packages, and a release started by hand creates its tag after the check.
- The test workflow installs Playwright without a pinned integrity, and compares the bundled libraries with their recorded hashes only; the library workflow and every release compare them with their published originals.
- The Gmail writer of outgoing mail lets control characters through in an address; none was found to reach it from mail.
- Names in the To and Cc of received mail can give an address a false name in the suggestions.
- A rule made from a message matches its List-Id as part of a longer one, so a short List-Id makes a broad rule.
- The Yahoo adapter fetches the text and thumbnail addresses Yahoo supplies with the session, without the shape check inline parts get.
- The viewer builds a string replacement from the sender's Content-Type, where `$` patterns are read; cleaning follows, so nothing comes of it.
- The reader frame keeps `allow-same-origin`, safe only while it has no `allow-scripts` and its policy stays strict; no test fails if either changes.

## Checked and found sound

- No message, attachment, file name or rule name ran script in any extension page: the reader, the composer, the print page, the attachment frames, the attachment sandbox and the frame that works out quote styles. Each `on...` attribute is renamed before parsing, and DOMPurify, the frame sandboxes and the policies held.
- Markup in headers, names, addresses, subjects, snippets and folder, file and rule names was escaped in every view walked, from the list and the reader to Rules, Activity, Notify me, Contacts, search and the composer.
- No request with a body, and no readable answer, went to a third party; no extension page loaded an image from Yahoo's mail hosts; images were asked for without a referrer, and the quote-style frame loads nothing.
- The header rule (declarativeNetRequest) changes only the extension's own requests, and with no web-accessible resources and no external messaging, a web page cannot reach the extension.
- Inline parts are fetched with the session only for the message's own parts, and only as images.
- The attachment sandbox has an opaque origin, checks every message both ways, shows SVG pictures as bitmaps, types files by their names and opens only inert types in a tab; ZIP file names are flattened and MIME parsing is bounded.
- Gmail sign-in keeps the token in session storage only, sends it only in a header or the revoke body, renews it only for the account signed in and checks the state; the setup guide links only fixed addresses of Google's console.
- Outgoing Gmail mail cannot carry an injected header or recipient through names, subjects, file names, types or threading values.
- A rule's reply goes to From alone, never to Reply-To, and passes over lists, bulk and automatic mail, addresses that take no answer, delivery notices and the user's own mail. A condition that reads as nothing keeps a rule off, a folder named from another account is found only by its kind or name, forward and reply rules from a file or Keep in mailbox come in off, and Keep in mailbox takes only a draft with its exact subject, so outside mail cannot plant rules.
- Every action the workflows use is named by a commit, and the hash check covers every bundled file.

## Earlier reviews

- **21 November 2026**, commit 3934a9d, both editions and the supply chain: one finding kept, in the Gmail edition a message's styles can pick an image by what they see of the page, which SECURITY.md and PRIVACY.md describe; the others are fixed.
- **31 October and 1 November 2026**, the Yahoo edition: every finding is fixed.

## How a review is done

A review is done by AI agents that had no part in writing the code, so that it looks where the code's authors would not. It is repeated before each minor release, and whenever a new surface lands: an edition, a parser of mail or files, a permission, or a change to a Content Security Policy.

- **Reviewers.** Two work at once, one for each edition: one takes the shared code with the Yahoo edition, the other the Gmail edition and the supply chain (the workflows, the build and the bundled libraries). Each drives only its own edition's build, which the harness writes to a folder of its own.
- **What each is given.** The source at one commit, the threat model above, and the instruction to break the claims of SECURITY.md and PRIVACY.md, not to confirm them. It is told which surfaces changed since the last reviewed commit (`git diff --stat <commit>..HEAD`), but not what earlier reviews found.
- **Blind until done.** A reviewer reads neither this file, the Reviews paragraph of SECURITY.md, BUGS.md, the history of earlier fixes, nor tools/review.js until its own findings are written; then it says which of them repeat an earlier finding or get past its fix.
- **Shown in the real extension.** A finding counts only when a script shows it: the reviewer plants hostile mail in the mocked Yahoo of tools/harness.js (`launch()`) or the mocked Gmail of tools/gmail-mock.js (`launch({ provider: "gmail" })`) and runs the real built extension against it, never against a real host; outgoing mail and sign-in can also be shown with Node scripts over their modules, and the supply chain with scripts in a throw-away clone. Anything not shown goes under hardening. Every confirming script is kept until the findings are decided.
- **Severity.** Critical: script runs in an extension page, or the session, the token or mail is readable by a third party. High: the user can be acted for, or mail content leaks without a click, or a release can be made to ship altered code. Medium: one plausible action of the user is needed, or what leaks identifies the user or the moment of reading. Low: unlikely conditions are needed.
- **The report.** The threat model as applied; each finding with its place in the code, its severity, the exact hostile input, what the script showed, why the defence missed it and a fix; the hardening items; and one line for each claim of SECURITY.md that was attacked and held.
- **Afterwards.** Each finding is checked against the code and fixed or decided, the reviewer's scripts are run again against the fixes, and each fix becomes a scenario of tools/review.js, which the tests run on every push and before every release. This file is then rewritten as the latest review, and the Reviews paragraph of SECURITY.md gives it one line.
