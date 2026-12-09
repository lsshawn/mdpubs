---
title: Privacy Policy
description: What MdPubs collects when you publish, sign or comment on a document, why, where it's stored and how to get it deleted.
updated: 2026-12-09
---

MdPubs is run by Cupbots OÜ, a company registered in Tallinn, Estonia. This page
says what we collect when you use mdpubs.com, the `mdpubs` CLI, the MdPubs
plugins for AI agents and the MdPubs MCP server, and what we do with it.

The short version: we keep what we need to publish your documents and record
signatures. We don't sell it, we don't show ads, and we don't train AI on it.

## If you have an account

- **Your email**, and your name and profile picture if you sign in with Google
  or GitHub. We use them to log you in (we email you a login code) and to
  contact you about your account.
- **Your documents and images.** Everything you publish, plus earlier versions
  so we can show what changed.
- **Your companies.** Company names, logos, members and invites, if you set
  them up.
- **Access tokens** for the CLI, plugins and connected AI assistants (Claude,
  ChatGPT, Codex and others). We store a hash of each token, not the token
  itself. You can revoke them on your account page.
- **Webhooks** you add: the URL, a signing secret, and when we last delivered
  to it. When a matching event happens we send the document's title, link and
  the comment or signature details to that URL.
- **Payments.** Stripe takes your card details. We never see your card number.
  We keep your Stripe customer and subscription IDs.

## If you sign a document

To make a signature you can rely on, we record the name and email the document
asked for, your drawn signature, any fields you fill in, the exact version of
the document you signed (as a hash), the time, your IP address, an approximate
location from that IP (city and country), and your browser's user agent. The
document's owner sees this record, and it's part of the signed copy.

## If you comment on a document

We keep your comment, the passage it's on, the name you give, your email if the
document asks for it, your IP address and a random ID stored in your browser so
you can edit your own comments. The document's owner sees your comments, and
can have them sent to their own systems by webhook.

## Feedback

If you send feedback with the button on our site, we keep what you write and
the email you give, so we can reply.

## Your AI assistant

When you connect an AI assistant to MdPubs, it sends us the documents it writes
for you and reads back documents, signing status and comments you ask about.
What you type into the assistant is handled by its provider under its own
privacy policy. MdPubs doesn't send your documents to any AI provider.

## Analytics

We count visits with Umami, which we host ourselves. It sets no cookies and
doesn't follow you across other sites. We also count, without names or emails,
which AI agents install and use MdPubs (for example "Claude Code ran publish"),
so we know which ones to support.

The only cookie we set is the one that keeps you logged in.

## Who else handles your data

- **Cloudflare** runs the site, stores images and signature drawings, and sends
  our emails.
- **Turso** hosts our database, on AWS in Ireland (EU).
- **Stripe** processes payments.
- **Google and GitHub**, only if you choose to sign in with them.

We don't share your data with anyone else, unless the law makes us. If an
authority asks with a valid legal order, we comply, and we push back on
requests that are too broad.

## How long we keep it

We keep your documents while your account is open. A document you delete can be
restored for a while, then it's gone. Signature records stay with the signed
document, because both parties may need them as proof.

To delete your account and everything in it, email us. We'll do it within 30
days and confirm when it's done. A signed document you sent someone else may
still be in their records.

## Your rights

You can ask for a copy of your data, ask us to correct it, or ask us to delete
it. If you're in the EU or UK, the GDPR gives you these rights and more, and you
can complain to your data protection authority. In Estonia that's the
Andmekaitse Inspektsioon.

## Changes

If we change this policy in a way that matters, we'll email account holders
before it takes effect. The date at the top says when it last changed.

## Contact

Cupbots OÜ, Tallinn, Estonia. Email [hello@cupbots.com](mailto:hello@cupbots.com).
