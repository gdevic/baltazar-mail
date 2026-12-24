# Security review, 24 December 2026

An independent review of commit 1fd021e, the state after version 0.26.1, covering both editions, the one for Yahoo Mail™ and the one for Gmail™, and the supply chain. It was done by two AI agents that had no part in writing the code, one for each edition, each given the source, the threat model below, the surfaces changed since the last reviewed commit (773aa29) and the instruction to break the claims of SECURITY.md and PRIVACY.md. Every finding was shown by a script running hostile mail or a hostile file through the real built extension against a mocked Yahoo™ or Gmail, or, for the supply chain, by a script in a throw-away clone. Each script was then run again, and its finding checked against the code.

No finding was critical. Two are fixed and not listed here: a sender could change what a reply, a forward or a rule's forward carried from what the composer showed, and the rules of an imported file came in switched on. Each has a scenario in tools/review.js, which the tests run on every push and before every release. The findings listed keep the numbers they were given. A finding whose details would help an attacker is left out until it is fixed.

## Threat model

Anyone who can send the user mail (body HTML and CSS, plain text, subject, display names, addresses, From included, Reply-To and References, attachments of any type, file names, the MIME structure itself; Gmail hands over the sender's HTML unfiltered), a web page open in the same browser, a file the user is persuaded to import (a rules file or a Contacts file), a compromised bundled library, and anyone who can influence a build or release. Assets: the Yahoo session and the Google™ access token, the mail, the ability to act as the user (rules that send by themselves included), Contacts, and the user's privacy.

## Findings

| # | Finding | Edition | Severity | Outcome |
|---|---|---|---|---|
| 5 | A bundled attachment library that was tampered with could send out the file it is given, over WebRTC, which the Content Security Policy does not govern, or by a link, which the extension opens without asking for a click | both | Medium | Open; SECURITY.md says so |
| 6 | A message's style sheet can still pick an image by what the message says: some crafted rules get past the screen of selectors, and a container query can compare an attribute's value or the width of a text | both | Low; Medium in Gmail | Open; SECURITY.md and PRIVACY.md say so |
| 7 | A crafted style sheet can lay a printed message over its printed header | both | Low | Open; SECURITY.md says so |
| 8 | A rule's automatic reply carries the subject of the message it answers and the display name its sender wrote, so a stranger can have both sent to an address they put in From | both | Low | Open; SECURITY.md and PRIVACY.md say so |
| 9 | Signing in as another account in an open tab leaves the messages waiting to be sent, and the composer's address and signature, as the first account's, and they go out through the second | Gmail | Low | Open; SECURITY.md says to reload |
| 10 | An attached message (.eml) of 2 KB can freeze the mail tab when it is opened: the viewer reads `$` patterns in the type its sender gave a picture, and the page doubles with each | both | Low | Open |
| 11 | A tracking picture stays when its size is given in other units than pixels, by a style sheet or not at all, or when it is loaded through a `srcset`, a `<source>`, an SVG image, a poster or a background | both | Low, as an ordinary picture tells its sender the same | Kept; SECURITY.md and PRIVACY.md say which are removed |
| 12 | A message's images can also tell their server that the message was printed, how long it was open, that it was scrolled to its end, which of some fonts are installed and that a reply was begun | Gmail | Low | Kept; SECURITY.md and PRIVACY.md say so |

Kept from the review of 8 December 2026:

- A `v*` tag pushed on any commit is built, attested and published as a release; only a release started by hand must run from main. Not relevant while only the owner can push.
- The comparison of the bundled libraries takes each source from `vendor.json` in the same commit, so a commit can name a source of its own.
- The Yahoo edition's rule sends carry no `Auto-Submitted` header, so a ring of three accounts forwarding to one another is held only by the send limits.
- A rule read from the mailbox through Keep in mailbox comes in with the switch the draft has, unless it forwards or replies.

## Hardening left

None of these was shown to be exploitable.

Rules:

- All rule sends share one budget of 10 an hour and 50 a day, so mail that sets off a reply rule can use it up and hold back the user's forwards; and a send is known as done by the Message-ID its sender wrote.
- In the Gmail edition a header that is repeated is read by its first value, so a rule can answer automatic mail that gives `Auto-Submitted` twice. Mail with an empty Return-Path is answered too.
- A condition on From matches any address there, while the checks of a reply or a forward look at the first; and it matches an address written in styled or fullwidth letters, which is another mailbox.
- A rule made from a message matches its List-Id as part of a longer one, so a short List-Id makes a broad rule.
- An empty "is" condition written out as text reads back as one that matches every message. A rule with either cannot be switched on.
- A regular expression in a rule is bounded in length and not in time.
- Rules at Yahoo follow the date the sender wrote, so mail dated well in the past may not be looked at. Not tried.

Reading and writing mail:

- The quote styles of a reply, a forward or a rule's send bound only the selectors that match, so a style sheet of many costly selectors that match nothing can slow the tab.
- Yahoo's image proxy fetches any address it is given, and the Gmail app page may load images from any `https:` host, which its reader frame inherits; an HTML injection into an app page could use either to reach any host, and none was found.
- The reader's frame, and the viewer's for an HTML file or an attached message, keep `allow-same-origin`, safe only while they have no `allow-scripts` and their policies stay strict.
- Some links to a place within a message load the app's page, without script, inside the reader's or the viewer's frame, and a middle click on one opens a second mail tab.
- Quoted HTML can cover the user's own text inside the composer's editor, and nothing outside it.
- Names in the From, To and Cc of received mail can give an address a false name in the suggestions.
- In the Gmail edition a file with the name and size of an older one stands for both in a folder's attachments.
- The Yahoo adapter fetches the text and thumbnail addresses Yahoo supplies with the session, without the shape check inline parts get.
- The Gmail writer of outgoing mail lets control characters through in an address and in a message id, which a reply takes from the mail it answers. No header line or recipient can be added by them. A subject or name that looks like an encoded word is sent as it is.
- After Sign out in one tab, the hidden page of another keeps the message it had open until it is reloaded.

Build and release:

- The release job builds, and unpacks the packages it compares with, while it holds write permissions and the checkout's credentials; and a release started by hand creates its tag after the check.
- The build takes in a committed `gmail/local.json`, a link in `ext/` and a new file there without naming them, and reads `VERSION` less strictly than the release check does.
- The docs workflow accepts a branch or tag name that git reads as an option or a folder; only someone who may start workflows can give one. Its Python packages, and the Playwright of the test workflow, have versions and no hashes.
- A release's notes end with the titles of merged pull requests, which others may have written.
- CodeQL does not scan `tools/`, where releases are built and checked.

## Checked and found sound

- No message, attachment, file name or rule name ran script in any extension page: the reader, the composer, the print page, the attachment frames and the attachment sandbox, with 24,460 random nestings of hostile markup among the tries.
- Markup in names, addresses, subjects, snippets, file and folder names, List-Id and Message-ID was text in every view walked, 21 of them.
- Images held back stayed held, in about 60 ways of asking for one, while the message was read, printed, answered, saved, sent and opened again.
- An action's request names the message and folder it was made for, also when the list is switched, a request is refused or an action is undone while others wait.
- A quote cannot cover the composer's controls or the app.
- A ZIP listing, a workbook, a Contacts file and the answer to the update check show or take hostile content as plain text, and a file with a false name or type is never opened as a document.
- Outgoing Gmail mail cannot carry an added header or recipient: 40,000 random messages.
- The Google token stays in session storage and the request's header: it was in no address, console line, page, copied report or other stored data, also when Gmail answered with errors. A silent renewal for another account is refused, as is an answer with another state.
- A rule's reply goes to From alone and once to each sender, and an address in a display name does not pass for the sender. A rule with a faulty, unknown or missing condition is off, and never becomes a wider one.
- Mail to Inbox with the subject of the Keep in mailbox draft is listed as any other.
- Cleaning links of tracking never gave an address other than http, https or mailto.
- No tag, version, changelog text or branch name reached a shell as a command in the workflows, every action they use is named by a commit, and the built folders hold the repository's files byte for byte, but for the manifest's version.

## Not covered

- The real Yahoo and Gmail servers. What Yahoo removes from the HTML it stores bears on findings 6 and 7.
- Microsoft Edge: the scripts ran in Playwright's Chromium.
- PDF.js, docx-preview and SheetJS against malformed files.
- The network: the libraries were compared with local copies of their packages, and the lookup of known vulnerabilities and the build of the docs site were not run.
- The sign-in window of the Yahoo edition and the merge of rules between computers, which were read and not attacked, and parts of the interface code.
- GitHub's settings, except that only the owner can push and that the workflows' own token can only read by default.

## Earlier reviews

- **8 December 2026**, commit 773aa29 (version 0.25.0), both editions and the supply chain: what was kept is above; the others are fixed.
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
