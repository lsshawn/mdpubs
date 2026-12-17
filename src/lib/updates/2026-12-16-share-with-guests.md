---
mdpubs: I9MhHWrEMml0An1OaFGJC
title: Share a private document with just the people who need it
date: 2026-12-16
time: '12:32'
summary: Add someone's email to a private document. They can read it, nobody else can.
mdpubs-comments: true
---

![Sharing a private document with guests, in 52 seconds](https://img.mdpubs.com/updates/2026-12-16-sharing.mp4)

Until now a document was either public or private. Public meant anyone with the link. Private meant only you, and your company if you filed it under one.

That left a gap. Say you've got a quote for one client, or a contract draft for their lawyer. You don't want it on the open web, but two people outside your company need to read it.

Now you can add them as guests.

## Why not just send the public link?

A public link gets forwarded. It ends up in a group chat, then in an inbox you've never heard of.

A guest has to log in with the email you added. If the link gets forwarded, the wrong person sees a login page, not your prices.

## How to share it from the page

1. Open your document and make it private.
2. Click the gear, then **Share**.
3. Type their email, and their name if you like.
4. Leave **Email them a link** ticked, and click **Invite**.

They get an email with the link. To take access away, click **Remove** next to their name. It works straight away.

## Or write it in the document

If you write your documents in markdown, or Claude writes them for you, add one line to the top:

```yaml
mdpubs-guests: ['Ana Lee <ana@acme.com>', ben@acme.com]
```

Publish, and Ana and Ben get the same email. Delete a name and publish again, and they're out.

The page and that line are the same list. Add a guest in the browser and the line shows up in your document. Edit the line and the page follows. So you can tell Claude _"share this with Ana from Acme"_ and it knows what to do.

## See everyone you've shared with

[Account → Guests](https://mdpubs.com/account/guests) lists every guest across all your documents. You can take someone off everything at once, or give a person a few more pages.

## What your guests see

An email with the link. They log in with that address (a one-time code in their inbox, no password) and read. If you turned on comments or signing, they can do that too.

Other readers never see your guests' emails. They see a scrambled code in their place.

On company documents, owners and admins get the gear as well. So they can share a teammate's document while the teammate is on holiday.

Next time you send a quote, make it private and add the client. Who's the first person you'd add?
