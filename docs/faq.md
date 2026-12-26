# Frequently asked questions

Short answers, each with a link to where the guide says more.

## General

### What is Baltazar Mail?

A mail client for Yahoo Mail™ and Gmail™ that runs as a browser extension, in a tab of its own. It reads and changes your mail at your mail service directly, with no server of its own in between. See [Features](features.md) for all it does.

### Is it free?

Yes. Baltazar Mail is free and open source under the MIT license, with no ads, no subscription and no account to make. The source is on [GitHub](https://github.com/gdevic/baltazar-mail).

### Which browsers does it run in?

Chrome, Microsoft Edge and other browsers built on Chromium, version 147 or later. It does not run in Firefox or Safari.

### Which mail services does it work with?

Yahoo Mail, in the edition called Baltazar Mail, and Gmail, in Baltazar Mail for Gmail. The two can be installed side by side. Other services, such as Outlook.com or iCloud Mail, are not supported.

### Does it show the other mailboxes I added to my Yahoo account?

Yes. Each mailbox you added in Yahoo Mail has a section of its own in the folder list, under a heading you can rename and close. You can read, mark, delete, archive and move its mail within its own folders, and a reply to its mail starts from that mailbox's address. So does a new message that you start while one of its folders is open. A message you write from its address is kept in its Draft and Sent folders. Rules act on the mail of your Yahoo account only. [Features](features.md#linked-mailboxes) has the details.

## Installing and updating

### Where do I get it?

Both editions are in the Chrome Web Store and in Microsoft Edge Add-ons: Baltazar Mail, for Yahoo ([Chrome Web Store](https://chromewebstore.google.com/detail/baltazar-mail/kkphbfhheikioedcgnjmeldabekdcnib), [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail/fmfafokapbejponlbknighiecagfcnai)), and Baltazar Mail for Gmail ([Chrome Web Store](https://chromewebstore.google.com/detail/baltazar-mail-for-gmail/bffamcbmkagdgmjnfjlpmnahpagehana), [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/baltazar-mail-for-gmail/ipbakmoadhbaoocbgbalhgkohiigbpng)). Other Chromium browsers install either edition from a ZIP on the [latest release](https://github.com/gdevic/baltazar-mail/releases/latest) page. See [Installing and updating](install.md).

### How do I update a copy installed from a ZIP?

An Update button appears beside the Settings gear when a newer release is out. Unzip the new release over the same folder, replacing the old files, then click Reload on the browser's extensions page. See [Updating a ZIP copy](install.md#updating-a-zip-copy).

### Will I lose my settings when I update?

Not when you unzip the new release over the same folder, or when a store updates it. Loading it from a different folder, or removing the extension, starts over without its settings and Contacts.

## Gmail sign-in

### Why do I have to make a Google client of my own?

Google lets an app reach Gmail only through a client registered with Google, and Baltazar Mail has no server or shared client, so a copy from a store asks for one too. Making your own is free, and the sign-in page walks you through it. See [Why a client of your own](gmail-sign-in.md#why-a-client-of-your-own).

### Can I sign in with more than one Google account?

The quick way, Google's Personal mode, lets only the account that made the client sign in with it. For several accounts, or a work or school account, use [the classic way](google-setup.md#the-classic-way-an-app-for-several-accounts).

### The sign-in fails. What now?

The sign-in page says why and what to do. [When the sign-in does not work](google-setup.md#when-the-sign-in-does-not-work) lists every error Google can show, with its fix.

## Security and privacy

### Is Baltazar Mail safe to use with my mail?

It is built for it. It sends your mail to your mail service alone, it never sees your password, messages and attachments are opened where they cannot run code, and rules that send mail stay off until you switch them on. See [Security](security.md).

### Can anyone else read my mail through Baltazar Mail?

No. Your mail goes only between your browser and your mail service. Baltazar Mail has no server, no analytics and no telemetry, and its author receives nothing about you or your mail. The [privacy statement](https://github.com/gdevic/baltazar-mail/blob/main/PRIVACY.md) lists every host it talks to and everything it stores on your computer.

### Does it stop senders from tracking me?

Mostly. The usual invisible pictures that tell a sender you opened a message are taken out of every message, but a sender can disguise one, and any image that loads can tell its sender the same. Settings can have images load only when you ask. Settings › Links in messages can also remove tracking from the links in mail. In the Gmail edition, the images in a message load from the sender's server when your image setting allows it, which the sender can see. See [Features](features.md).

## Using it

### Where are the keyboard shortcuts?

Press `?` in the app.

### How do I undo something?

Press `z` to undo and Shift+Z to redo, back through the last 50 actions, or use Undo and Redo at the right of the status bar. The ▾ beside them, or `y`, opens the undo history, where an older action can be taken back alone.

### Why does my new rule do nothing?

Every rule starts switched off, and a change to what a rule does switches it off again: only you switch it on, with its switch in Rules. Rules also run only while Baltazar Mail is open. On server, at the right of the Rules toolbar, opens your mail service's own filters, which run at all times. See [Rules](rules.md#on-and-off).

### How do I take my rules to another computer?

Right-click Rules and export them to a file, then import that file on the other computer. Imported rules come in switched off, so switch on the ones you want there. Or check Keep in mailbox at the end of the same menu on both computers, and they keep the same rules.

### Why did the new-mail dot stop updating?

The browser may have put the tab to sleep. Baltazar Mail keeps its tab awake by itself, and Settings › Behaviour says whether the browser put it to sleep anyway. See [Staying awake in the background](install.md#staying-awake-in-the-background).

### Why is the Gmail edition slower to fill in Contacts?

Gmail limits how many requests an app makes per minute, so the Gmail edition builds Contacts a little at a time while you are not using the app, over an hour at most. Address suggestions come from what has been read so far.

### How do I report a bug?

Open an issue on [GitHub](https://github.com/gdevic/baltazar-mail/issues). When the app shows an error in the bar under the top bar, copy its details into the report. When the app seems slow, a click on the time at the right end of the status bar copies a list of the last requests, which holds no message, address or subject.
