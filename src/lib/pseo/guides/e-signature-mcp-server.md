---
slug: e-signature-mcp-server
name: 'E-signature MCP server'
title: 'E-Signature MCP Server for Claude and ChatGPT'
description: 'The MdPubs MCP server lets Claude, ChatGPT and other MCP clients publish contracts for e-signature and check who signed. URL, tools, format.'
h1: 'An e-signature MCP server your AI can publish contracts to'
updated: 2026-11-30
answer: >-
  MdPubs runs a remote e-signature MCP server at https://mdpubs.com/mcp that lets Claude, ChatGPT
  and other MCP clients publish a contract written in markdown and get back a link the client signs
  on their phone. It signs you in with OAuth, so there is no API key to paste, and it has four
  tools: publish_document, get_document, list_documents and signing_status.
related:
  - get-a-contract-signed-from-chatgpt
  - get-a-contract-signed-from-claude
faqs:
  - q: 'What is an e-signature MCP server?'
    a: >-
      It is a service an AI assistant connects to through the Model Context Protocol so it can send
      documents for signature and read signing status as tools. With MdPubs, the AI writes the
      contract itself and publishes it; there is no file upload step.
  - q: 'Do DocuSign, PandaDoc and Dropbox Sign have MCP servers too?'
    a: >-
      Yes. DocuSign and PandaDoc run official MCP servers, and Dropbox Sign works through the Dropbox
      MCP server. Theirs are built around templates and files in those accounts. MdPubs is built for
      the AI to write the whole document and publish it in one call.
  - q: 'Is there an API key, and where is it stored?'
    a: >-
      There is no key to copy. The connector signs you in with OAuth in your browser, and your MCP
      client keeps the token. The CLI keeps its token in ~/.config/mdpubs and never prints it.
  - q: 'What does the MCP server cost?'
    a: >-
      It is part of the MdPubs plan: $20 a month or $190 a year, unlimited documents, no seat fees.
      Calls fail with a message asking you to renew if the subscription is not active.
---

## The connection details

|                           |                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| URL                       | `https://mdpubs.com/mcp`                                                                         |
| Transport                 | Streamable HTTP, stateless, JSON replies                                                         |
| Auth                      | OAuth 2.1 with dynamic client registration                                                       |
| Works with                | Claude.ai, Claude Desktop, ChatGPT, and other clients that support remote MCP servers with OAuth |
| For Claude Code and Codex | `curl -fsSL https://mdpubs.com/install \| sh` installs a CLI and a skill instead                 |

When a client connects without a token, the server answers 401 and points it at the OAuth
metadata. The client registers itself, opens an MdPubs login page in your browser, and you click
Allow. After that every call runs as your MdPubs account.

## The four tools

- **publish_document** takes a `title` and the full markdown `content`, and returns the link the
  client signs. Pass the `id` of an earlier document to update it instead of creating a new one.
- **get_document** returns the markdown of a document you published, so the AI can edit and
  republish it.
- **list_documents** returns your 20 most recently updated documents with ids and links.
- **signing_status** says who has signed a document, who has not, and whether it is complete.

The server also sends a short writing guide when the client connects, so the AI knows the document
format without you explaining it.

## The document format

A signable document is markdown with a few frontmatter keys and one comment per signature box:

```markdown
---
title: Website redesign for Acme Co
mdpubs-signers:
  - Sam Rivera
mdpubs-signers-open:
  - Acme Co
mdpubs-sign-order: parallel
mdpubs-sign: true
---

Acme Co engages Rivera Studio to redesign its website.

## Price

| Item   | Amount |
| ------ | ------ |
| Design | $4,200 |
| Build  | $6,800 |

## Sign-off

<!-- mdpubs-sign-here: Sam Rivera -->

<!-- mdpubs-sign-here: Acme Co -->
```

- `mdpubs-sign: true` makes it signable.
- `mdpubs-signers` are people whose name is fixed, usually you.
- `mdpubs-signers-open` are slots where whoever signs types their own name and email, usually the
  client.
- Each `mdpubs-sign-here` comment marks where a signature box goes. The name must match a signer
  exactly.
- `mdpubs-sign-order: parallel` lets people sign in any order. Without it they sign top to bottom.
- Optional: `mdpubs-signer-fields` collects extra fields such as a job title, and
  `mdpubs-is-private: true` keeps the document off your public profile. Anyone with the link can
  still open and sign it.

Name, email and date are always collected. Once anyone signs, the document locks, and the
`publish_document` tool refuses edits to it.

## A worked example

You ask Claude: "Write a two-page photography contract for the Lee wedding, $3,500 with a $1,000
deposit, and publish it to MdPubs for the couple to sign." Claude writes the markdown above with
your name as a fixed signer and "Client" as an open slot, then calls `publish_document`. It gets a
link back and shows it to you. Later you ask "have the Lees signed?" and Claude calls
`signing_status`.

## Why it is built this way

Most e-signature tools started with uploaded PDFs, and their MCP servers send documents or
templates that already exist in your account. MdPubs started from the other end: the AI writes the
text, so the server takes markdown and returns a page that reads well on a phone. There are no
fields to place because the signature boxes are part of the text.

For step-by-step setup, read [how to get a contract signed from ChatGPT](/guides/get-a-contract-signed-from-chatgpt)
or [from Claude](/guides/get-a-contract-signed-from-claude). For a starting document, use one of the
[free contract templates](/templates). To compare with older tools, see the
[Dropbox Sign comparison](/alternatives/dropbox-sign-alternative).
