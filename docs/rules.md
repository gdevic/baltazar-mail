# Rules

A rule is made of five parts, filled in from the top down, and each choice decides what the next one offers: a condition's field decides its operators, and its operator decides what value it takes. This page lists every choice, as Simple shows it and as Advanced writes it. In the app, the **?** beside If lists the written form with examples to click.

```
Rule
├── When ──── In ──── one or more folders
│        ├─── (•) As new mail arrives
│        └─── ( ) Only when you run it
├── If ────── one or more conditions, all or any of them
│        └─── a condition ──── field ──── operator ──── value
├── Except if ── conditions, as in If
├── Then ──── one or more actions, each with what it needs
└── Stop running the rules below on a message this rule matches
```

## When

- **In:** the rule's folders (**+ folder**); you can list any folder, Sent included. Run looks in all of them; Test looks in the first, or in the folder you pick beside Look in.
- **As new mail arrives:** the rule acts by itself on the new mail of its folders, and whenever you run it. With no folder yet, choosing this puts in Inbox.
- **Only when you run it:** the rule acts only when you run it, on its folders. One with no folder asks for one when you run it; right-click a folder or messages › Run rules runs it there too.

Run now in a rule runs that rule, and Run rules runs those that are on. Both say first what they would do, and ask before they change anything.

In the Yahoo™ edition, rules act on the mail of your Yahoo account only. The folders of a mailbox you added to it, such as a Gmail™ address, cannot be chosen in a rule, and the rules do not run on its mail. A rule that names such a folder is switched off and says why: choose a folder of your Yahoo account for it, then switch it on.

A rule with Sent among its folders cannot forward or reply. A rule set to As new mail arrives that asks for mail older than new mail can be (older than 14 days, or from before then) finds nothing on new mail; the editor says so under If, and that it should be Only when you run it.

## If and Except if

Each rule is shown in Simple or Advanced, the switch beside If, and keeps the one you chose for it; it applies to If and Except if together.

A rule says which messages it acts on: its If has one condition at least. For every message, give one that every message meets, as Size larger than 0 KB (`larger:0`).

In **Simple**, each condition is a row of three choices: the field, the operator and the value. With two rows or more, **Match all / any of these** says how they combine. Except if is a second list of the same rows: the rule leaves alone a message that meets it.

In **Advanced**, the conditions are written as text. Terms side by side are all needed, `or` gives a choice, `-` or `not` before a term negates it, and parentheses group to any depth: `(from:boss or to:boss) -is:read`. Conditions with groups show in Simple as an outline, and are changed in Advanced. A line under the text says how it reads, and F1 in the text opens the same help as the **?** beside If.

Text is compared in any case, and styled letters (the bold, italic, fullwidth or circled ones spam uses to slip past filters) read as the plain ones. A regular expression reads the text as it is, in any case only when written with `i`.

### Fields

| Field | Group | Advanced | Operators | Note |
|---|---|---|---|---|
| From | People | `from:` | address | |
| To | People | `to:` | address, and is only me | |
| Cc | People | `cc:` | address, and is only me | |
| To or Cc | People | `tocc:` | address, and is only me | |
| Any recipient | People | `recipient:` | address, and is only me | To, Cc and Bcc |
| Reply-To | People | `replyto:` | address | |
| Sender in Contacts | People | `sender:` | a choice | |
| Anywhere | Content | a word alone | some text | the subject, names, addresses and file names, then the text |
| Subject | Content | `subject:` | text | |
| Message text | Content | `text:` | some text | reads each message's text |
| Header | Content | `header:NAME:` | text | reads each message's headers |
| Mailing list | Content | `list:` | text | its List-Id; reads each message's headers |
| Attachment name | Content | `attachment:` | text | can read each message whole |
| Attachment type | Content | `filetype:` | text, but exists | can read each message whole |
| Status | Message | `is:` | a choice | |
| Size | Message | `larger:` `smaller:` | a measure | |
| Age | Message | `older:` `newer:` | a measure | |
| Date | Message | `before:` `after:` | a measure | |
| Folder | Message | `folder:` | a choice | |

### Address operators

From, To, Cc, To or Cc, Any recipient and Reply-To offer these, each with its negation. In Advanced, `-` before a term negates it: `-from:alex`.

| Operator | Then you give | Advanced |
|---|---|---|
| contains / does not contain | a name or part of an address | `from:alex` |
| is / is not | a whole address, or a whole name | `from:ana@x.com`, `from:="Ana Lee"` |
| starts with / does not start with | its start | `from:ana*` |
| ends with / does not end with | its end | `from:*.org` |
| matches pattern / does not match pattern | a pattern, `*` for any run of characters | `from:ana*@*.org` |
| matches expression / does not match expression | a regular expression, and whether in any case | `from:/^ana\d+@/i` |
| is any of / is none of | a list, separated by commas | `from:{ana@x.com @b.org boss}` |
| is at domain / is not at domain | a domain, its subdomains included | `from:@github.com` |
| exists / does not exist | nothing | `cc:*`, `-cc:*` |
| is me / is not me | nothing | `to:me`, `-from:me` |
| is only me / is not only me | nothing (To, Cc, To or Cc and Any recipient) | `tocc:=me`, `to:=me` |

- **contains** looks in the name and the address; a regular expression is matched against `Name <address>`.
- **is any of:** an item with `@` in it is that whole address, `@b.org` is that domain, and any other is contained in the name or the address.
- **is me:** one of your addresses is there (for From, the mail is your own). **is only me:** every address there is yours, so `tocc:=me` is mail addressed to you alone.

### Text operators

Subject, Header, Mailing list and Attachment name offer all of these, each with its negation; Attachment type all but exists; Anywhere and Message text offer contains, matches pattern, matches expression and is any of.

| Operator | Then you give | Advanced |
|---|---|---|
| contains / does not contain | some text | `subject:invoice` |
| is / is not | the whole text | `subject:=Hello` |
| starts with / does not start with | its start | `subject:Re*` |
| ends with / does not end with | its end | `attachment:*.pdf` |
| matches pattern / does not match pattern | a pattern, `*` for any run of characters | `subject:"Build * failed"` |
| matches expression / does not match expression | a regular expression, and whether in any case | `subject:/^\[JIRA-\d+\]/i` |
| is any of / is none of | a list, separated by commas: it holds any of them | `subject:{invoice receipt}` |
| exists / does not exist | nothing | `subject:*`, `list:*`, `has:attachment` |

- **Header** asks first for the header's name (as List-Id), written between colons in Advanced: `header:x-priority:1`, `header:x-spam-flag:*`.
- **Mailing list** looks at the List-Id; it exists when the message has a List-Id or a List-Unsubscribe.
- **Attachment type** is the file's type or its extension: `filetype:pdf`, `filetype:image/png`.
- **Anywhere** is a word written alone in Advanced: `invoice`. Quote a phrase (`"quarterly review"`), and the words `and`, `or` and `not` to look for them (`"or"`).

### Choices

| Field | Operator | Then you choose | Advanced |
|---|---|---|---|
| Sender in Contacts | is / is not | someone you have written to, a pinned contact, in Others, hidden, not in Contacts | `sender:people`, `sender:pinned`, `sender:others`, `sender:hidden`, `sender:unknown` |
| Status | is / is not | unread, read, starred | `is:unread`, `-is:starred` |
| Folder | is / is not | a folder (for Gmail, a label too) | `folder:inbox`, `folder:"Projects/FPGA"` |

In Advanced, the system folders are the words `inbox`, `sent`, `drafts`, `archive`, `spam` and `trash`; any other folder is its full name.

### Measures

| Field | Operator | Then you give | Advanced |
|---|---|---|---|
| Size | larger than / not larger than | a number, in KB or MB | `larger:2MB`, `-larger:2MB` (B, KB, MB or GB) |
| Size | smaller than / not smaller than | a number, in KB or MB | `smaller:100KB`, `-smaller:100KB` |
| Age | older than / not older than | a number of hours, days, weeks, months or years | `older:30d`, `-older:30d` (h, d, w, m or y) |
| Age | newer than / not newer than | a number of hours, days, weeks, months or years | `newer:2h`, `-newer:2h` |
| Date | before / not before | a date | `before:2026-06-30`, `-before:2026-06-30` |
| Date | on or after / not on or after | a date | `after:2026-01-31`, `-after:2026-01-31` |

## Then

| Action | Then you choose |
|---|---|
| Move to | a folder (not Sent or Drafts) |
| Add label | one of your labels (the Gmail edition only) |
| Archive | nothing |
| Delete (to Trash) | nothing |
| Mark as spam | nothing |
| Mark read or unread | read or unread |
| Star or unstar | star or unstar |
| Forward to | the addresses (up to 20), whether with its attachments, and a note above the forwarded message if you like |
| Reply with | the reply's text, sent with your signature and nothing of the message it answers, and how many days at least between replies to one sender (1 to 365, 4 at first) |
| Notify me | nothing: the message is listed in a green bar above the message list, in every Baltazar Mail tab, until you close it |

A rule files a message one way at most: Move to, Archive, Delete and Mark as spam exclude each other. A rule that forwards or replies asks before it is switched on, sends through the undo-send queue, at most 10 messages an hour and 50 a day, and never replies to a mailing list, automated mail or your own.

## On and off

Only you switch a rule on, and only once it can run: a rule that still needs something (the **!** on its row says what) cannot be switched on. Every rule starts off, a copy too, and so does a rule you import from a file, unless you already have the same rule on. A change to what a rule that is on does switches it off, so that you read it before it runs again; a new name, Simple or Advanced, and its place in the list leave it on. A rule whose folder is gone is switched off, and says so. Rules your other computer kept in the mailbox (Keep in mailbox) come with their switches, except that a rule that forwards or replies keeps the switch it has here, and comes in off where it is new or does something else, as one switched on at two computers would send twice.

## Order

The rules run from the top of the list down, and where two disagree the higher one wins:

- The first rule that files a message (move, archive, delete, spam) decides where it goes.
- The first rule that marks it read or unread decides that, and so does the first that stars or unstars it.
- Labels add up, and every forward, reply and notice is made.
- A rule with Stop ends the run for the messages it matches.

What a lower rule could not do is listed in Rules › Activity as left alone, with the reason.
