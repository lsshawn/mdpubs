---
slug: get-a-contract-signed-from-claude
name: 'Contract signed from Claude'
title: 'How to Get a Contract Signed From Claude'
description: 'Get a contract signed from Claude, Claude Desktop or Claude Code. Add the MdPubs connector or run one install line, then ask Claude to publish it.'
h1: 'How to get a contract signed from Claude'
updated: 2026-11-30
answer: >-
  To get a contract signed from Claude, add MdPubs as a custom connector with the URL
  https://mdpubs.com/mcp (Claude.ai or Claude Desktop) or run curl -fsSL https://mdpubs.com/install | sh
  in Claude Code, then ask Claude to write the contract and publish it to MdPubs. Claude gives you
  a link, and your client signs it on their phone with no account.
related:
  - get-a-contract-signed-from-chatgpt
  - e-signature-mcp-server
faqs:
  - q: 'Which Claude plans can use the MdPubs connector?'
    a: >-
      Anthropic''s help page lists custom connectors on its paid and free plans, with free accounts
      limited to one custom connector. On Team and Enterprise, an owner adds the connector for the
      organisation and each member then connects their own account.
  - q: 'What does the Claude Code install actually do?'
    a: >-
      It downloads the mdpubs command to ~/.local/bin, adds an mdpubs skill for Claude Code (and Codex
      if you have it), then opens a browser login. Your access token is saved in ~/.config/mdpubs and
      never printed, so Claude never sees it.
  - q: 'Does my client need Claude or an account to sign?'
    a: >-
      No. They get a plain web link. They open it, tap the signature box, type their name and email,
      and sign with a finger.
  - q: 'Can Claude tell me when the client has signed?'
    a: >-
      Yes. Ask "has Acme signed?". With the connector, Claude calls the signing_status tool. In Claude
      Code it runs mdpubs status on the file. Either way you get who signed and when.
---

There are two ways in. Use the connector if you work in Claude.ai or Claude Desktop. Use the
install line if you work in Claude Code. Both need an MdPubs subscription ($20 a month flat,
unlimited documents), and neither needs an API key.

## Option A: Claude.ai or Claude Desktop

### 1. Add the connector

Open Settings, then Connectors, and add a custom connector. Name it MdPubs and use this URL:

```
https://mdpubs.com/mcp
```

Claude opens an MdPubs login page. Sign in and click Allow. Anthropic's
[custom connector help page](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
has the current menu names if they have moved.

### 2. Ask Claude for the contract

Give Claude the parties, the price and the dates:

> Write a consulting agreement between me (Dana Park) and Northwind Ltd. Four weeks, $12,000,
> paid in two halves. Publish it to MdPubs for Northwind to sign.

Claude writes the agreement and calls the MdPubs `publish_document` tool. It puts you in as a named
signer and leaves an open signer slot for the client, where whoever signs types their own name and
email. It replies with the link.

### 3. Check, then send

Open the link and read it on your phone. To fix something, say "change the payment terms to net 14
and republish". The same link updates. Then send it to your client.

## Option B: Claude Code

### 1. Install

Paste this into Claude Code, or run it in a terminal:

```sh
curl -fsSL https://mdpubs.com/install | sh
```

It installs the `mdpubs` command and an mdpubs skill for Claude Code, then runs `mdpubs login`.
Open the link it prints, click Allow, and you are connected.

### 2. Ask for the document

> Turn proposal-notes.md into a proposal for Acme Co and publish it with mdpubs for Acme to sign.

The skill tells Claude how to lay out a signable file. Claude saves something like
`acme-proposal.md` with frontmatter that lists the signers and turns on signing, adds a signature
box for each signer, then runs:

```sh
mdpubs publish acme-proposal.md
```

That prints `Published:` and the link. The first publish adds an `mdpubs:` id line to the file, so
the next publish of the same file updates the same document instead of making a new one. That
also means the proposal lives in your repo next to the project, under version control.

### 3. Check status

```sh
mdpubs status acme-proposal.md
```

It prints who has signed, when, and whether the document is complete. Or just ask Claude.

## What your client sees

A clean page that reads well on a phone. At the signature box they tap, type their name and email,
and sign with a finger. No account and no app. Once anyone signs, the document locks, and the page
keeps an audit trail and a PDF download. Get the wording right before you send the link, because a
signed document can't be edited.

## Tips

- Start from a trade-specific contract. Our [free contract templates](/templates) are written for
  photographers, designers, consultants and more. Ask Claude to fill one in.
- In Claude Code, keep one contract file per client in the project folder. Rerunning publish keeps
  the link stable until someone signs.

Using ChatGPT? Read [how to get a contract signed from ChatGPT](/guides/get-a-contract-signed-from-chatgpt).
For the tool list and document format, see [the MdPubs e-signature MCP server](/guides/e-signature-mcp-server).
Comparing tools? See the [PandaDoc comparison](/alternatives/pandadoc-alternative).
