# What's new

What each release of Baltazar Mail and Baltazar Mail for Gmail changes that you will notice, newest first, so you can tell whether an update is worth installing now. A line that names one edition is for that edition alone; the others are for both. Unreleased lists what the next release will bring. The commit history holds every change, with those to the tests and the documentation.

## Unreleased

### Fixed

- A pinch on a touch screen or touchpad zooms a message more gently: it takes one step each time the distance between your fingers changes by about a sixth. It took a step for each small movement of the fingers before, which zoomed too quickly to control. The same is true of the message you write and of a contact's recent messages. Ctrl with the mouse wheel still zooms one step for each notch.
- Forward starts with the cursor in To, as a new message does, so you can type the address right away. It started in the message text before. A draft you saved without recipients also opens in To. A reply still starts in the text.
- A message you are reading stays at the same place when it is drawn again: after you load its pictures with i or Load images, switch between light and dark with t, or change a setting that affects it. If the keyboard was in the message, the arrow keys still scroll it, also after a click on Load images or the sun and moon button. Before, the message went back to the top, and the arrow keys moved through the message list.

## 0.28.1 (2026-12-28)

### Fixed

- In a search of a folder, a message you move to a folder outside it leaves the results, as it does in the folder itself, and the line under the results counts it among the matches in other folders. The message stayed in the results before, with only its new folder named after the subject. A search of all mail keeps a moved message, as before.

## 0.28.0 (2026-12-27)

### New

- Yahoo: linked mailboxes. A mailbox you added to your Yahoo account, such as a Gmail address, has its own section in the folder list, under a heading you can rename and close. A closed section's heading shows the unread count of its Inbox, and the new-mail dot when new mail came to one of its folders. Delete, Archive, Spam, Not spam, Undelete and Move work on its mail within its own folders. A reply or forward of its mail starts from that mailbox's address, and so does a new message that you start while one of its folders is open. The extension keeps a message in the Draft and Sent folders of the mailbox its From address belongs to. A search of all mail and Starred name the section before the folder of its messages.
- The sender column of the message list can be made wider or narrower: drag the border between the sender and the subject, where the mouse turns into a column resizer. Contacts and Rules have the same border after the name. Each list keeps a width for each of the two layouts. A double-click on the border gives the column its usual width again.

### Changed

- Yahoo: rules act on the mail of your Yahoo account only. A rule that names a folder of a mailbox you added is switched off, and a notice says why. Choose a folder of your Yahoo account for it and switch it on again.

### Fixed

- Yahoo: the folders of a mailbox you added to your Yahoo account no longer mix with your own under the same names, and Delete, Archive and Spam on its mail no longer fail. Yahoo keeps the mail of each mailbox within that mailbox and refuses a move to another one.
- Yahoo: a message written from the address of a mailbox you added to your Yahoo account is saved in that mailbox's Draft folder. Yahoo refused the save before, and the draft could not be saved.

## 0.27.0 (2026-12-24)

### Changed

- A folder you opened before in the same mail tab shows its messages at once, all that you had loaded, with the message that was highlighted, the selection, the open message and the place in the list, and is then brought up to date. Starred, and a search or a conversation you go back to with Esc, do the same. Trash is always loaded afresh, since Delete there deletes for good.
- When you delete, archive, move, mark or star messages, or mark them as spam, the list shows the change at once, and the next action no longer waits for the mail service to answer the one before. A second Delete pressed quickly deletes the next message instead of saying "busy". The requests still go one at a time, in the order you made them. The tab puts back a change the mail service refuses, and a notice says why. Closing the tab while a change is still to be sent asks first.
- When the pointer is on a row's trash icon, an outline shows the whole area that deletes on a click. When the row is one of several selected rows, the outline shows on every selected row, since the click deletes them all.
- A Word document (.docx) in the attachment viewer opens with its pages as wide as the viewer, as a PDF does, and has the zoom buttons a PDF has: + and - zoom it, and Fit makes its pages as wide as the viewer again. The keys +, - and 0 do the same. A page wider than the viewer scrolls sideways to both of its edges, where its left part was cut off.
- The attachment viewer's notice for a file it cannot preview, or one too large to preview, has no Download button, since Download is in the viewer's bar.
- Any file the attachment viewer cannot preview, whatever its size, can be viewed as binary: a hex dump of its first 1 MB. A file of 100 KB or less that is text can also be viewed as text.
- A window too narrow for three columns, about 900 pixels at the normal text size, shows the messages above the preview, so the list keeps its subjects and dates. It shows three columns again once it is wide enough, and your choice in Settings stays as it is.
- The count above the message list says what it counts: "1 unread of 57", or "57 messages" when nothing is unread. In a folder it covers all the mail there, where it counted only the messages loaded so far, such as "100+", and while there is more to load it says how many are loaded: "8,135 messages · 100 loaded", as the status line does. A search or a conversation shows how many messages it found.
- The undo history says what was done before it names the message, as in `mark as spam: "Budget report" from Alex`, so a long subject no longer hides it. The tooltips of Undo and Redo and the status line say it the same way.
- The keyboard help (`?`) lists the shortcuts in groups, such as Message list, Actions, Go to and Rules, each with a short line, in two columns where the window has room. Its long paragraphs about attachments, Contacts, rules and a slow mail service are in the user guide, which the help links to.
- A search in one folder no longer writes that folder's name on every match, as the heading above the list already names it. A match in one of its subfolders names the subfolder alone, `Buy` instead of `Shopping/Buy`, and a search of all mail names the folder of every match.
- Trash and Spam are never bold in the folder list, and the number beside each is always the total of its messages. It was the number of unread messages when there were any, so deleting a message without opening it turned Trash bold and could make its number drop to 1.
- Find all from in a message's menu names the sender, as in `Find all from Alex Morgan`, and Find all to, for mail you sent, names the recipient.
- Rules you import from a file come in switched off, and a notice says how many, so you can read them before you switch them on. A rule you already have on stays on if the file's copy does the same. Before, only rules that forward or reply came in switched off.

### Fixed

- In the attachment viewer, Esc, ← and → work after a click inside an HTML file or an attached message (.eml).
- A draft that carries an attached message, opened again from Drafts, took that message's text into your own text, and in the Yahoo edition its files as the draft's own, so the sent message showed the text twice and listed those files again. A reopened draft now holds only your own text and files.
- In the Yahoo edition, the attachments under a message listed the files inside an attached message as well. They are left out, as the attached message's preview names them.
- A picture that its sender's mail program put into the text without a usable address, as iPhone Mail can, no longer shows a broken-image icon. The text its sender gave it, often its file name, shows in its place, and the picture itself is among the attachments under the message.
- In a narrow window, the buttons above a message no longer break inside words, its addresses stay beside From, To and Cc, and the app's name and New message stay on one line. A narrow message list gives the subject more room and the sender less.
- A large picture opened in the attachment viewer showed an empty checkerboard until the browser had decoded it. The viewer now says that it is loading, with the file's size, until the picture is ready.
- A sender could write a message so that your reply or forward of it, or a rule's forward, went out with a different link, picture or text than the composer showed you. It now goes out as shown.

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
