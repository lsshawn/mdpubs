---
slug: get-a-contract-signed-from-chatgpt
name: 'Contract signed from ChatGPT'
title: 'How to Get a Contract Signed From ChatGPT'
description: 'Write a contract in ChatGPT and send it for e-signature from the same chat. Add the MdPubs connector, ask, and your client signs on their phone.'
h1: 'How to get a contract signed from ChatGPT'
updated: 2026-11-30
answer: >-
  To get a contract signed from ChatGPT, add MdPubs as a connector with the URL
  https://mdpubs.com/mcp, then ask ChatGPT to write the contract and publish it to MdPubs. ChatGPT
  replies with a link, you send it to your client, and they sign on their phone with no account.
related:
  - get-a-contract-signed-from-claude
  - e-signature-mcp-server
faqs:
  - q: 'Can ChatGPT send a contract for signature by itself?'
    a: >-
      Not on its own. ChatGPT can write the contract, but it needs a connector to publish it
      somewhere a client can sign. With the MdPubs connector added, ChatGPT publishes the contract
      and gives you a signing link in the same chat.
  - q: 'Which ChatGPT plans can add the MdPubs connector?'
    a: >-
      Adding a custom MCP connector depends on your ChatGPT plan and workspace settings, and OpenAI
      changes this from time to time. Check OpenAI''s help page on developer mode and MCP connectors
      for the current list. On Business and Enterprise, an admin may need to allow it first.
  - q: 'Does my client need ChatGPT or an MdPubs account?'
    a: >-
      No. Your client only gets a web link. They open it, tap the signature box, type their name and
      email, and sign with a finger. Nothing to install.
  - q: 'Can ChatGPT change the contract after I send it?'
    a: >-
      Yes, until someone signs. Ask ChatGPT to change the clause and republish; the link stays the
      same. Once anyone signs, the document locks and edits are refused, so check the wording before
      you send it.
---

## What you need

- A ChatGPT account on a plan that lets you add custom connectors. OpenAI keeps the current list on
  its [developer mode and MCP connectors help page](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors).
- An MdPubs subscription. It is $20 a month flat, with unlimited documents. The connector refuses
  to publish without an active plan.

There is no API key to copy. MdPubs signs you in through your browser when ChatGPT first connects.

## Step 1: Add the MdPubs connector

In ChatGPT, open Settings and find the section for apps and connectors. Some accounts need
developer mode switched on there first. Create a new connector, name it MdPubs, and paste this as
the server URL:

```
https://mdpubs.com/mcp
```

ChatGPT opens an MdPubs login window. Sign in and click Allow. That is the whole setup.

## Step 2: Ask for the contract

Start a chat, make sure the MdPubs connector is turned on for it, and ask in plain words. Give the
names, the money and the dates:

> Write a web design contract between Rivera Studio (me, Sam Rivera) and Acme Co. $8,000 total,
> 50% deposit, launch by 15 February. Publish it to MdPubs for Acme to sign.

ChatGPT writes the contract and calls the MdPubs `publish_document` tool. MdPubs tells it how a
signable document is laid out: a title, who signs, and a signature box for each signer. If ChatGPT
doesn't know who signs, it should ask you. Your own name goes in as a fixed signer. The client
gets an open slot where whoever signs types their own name and email.

ChatGPT replies with a link like `https://mdpubs.com/abc123`.

## Step 3: Read it, then send the link

Open the link yourself first. Check the fee, the dates and the names. If something is wrong, tell
ChatGPT:

> Change the deposit to 40% and republish.

It updates the same document, so the link does not change. When it reads right, send the link to
your client by email, WhatsApp or anything else.

## Step 4: Your client signs

The client opens the page on their phone. It reads like a clean article, not a pinched PDF. They
tap the signature box, type their name and email, and sign with a finger. They do not need an
account or an app. You sign the same way.

Once anyone signs, the document locks. The page keeps an audit trail of each signature and offers a
PDF download.

## Step 5: Check who has signed

Ask ChatGPT in the same chat or a new one:

> Has Acme signed the web design contract?

ChatGPT calls `signing_status` and tells you who has signed and when, and whether the contract is
complete. It can also list your recent documents with `list_documents` if you don't remember which
one.

## Tips

- Keep it short. Clients sign faster when the contract fits a few phone screens.
- Start from a trade-specific base. Our [free contract templates](/templates) cover photography,
  web design, consulting and more. Paste one into the chat and ask ChatGPT to fill it in.
- For a proposal, ask for options in a small table. Tables read fine on a phone if they have three
  or four columns.

Using Claude instead? Read [how to get a contract signed from Claude](/guides/get-a-contract-signed-from-claude).
For the technical side of the connector, see [the MdPubs e-signature MCP server](/guides/e-signature-mcp-server).
If you are moving off another tool, see the [DocuSign comparison](/alternatives/docusign-alternative).
