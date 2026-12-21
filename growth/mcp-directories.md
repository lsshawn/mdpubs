# MCP directory listings

Everything needed to submit MdPubs to the MCP directories. Each one needs a
login or a GitHub account the coder run does not have, so the submissions are
the owner's to send. The copy below is ready to paste.

Do these after the /mcp connect page is live (check
https://mdpubs.com/mcp opens a readable page in a browser, not a 405). Every
listing points there, and a directory that fetches a 405 will reject or
silently drop the entry.

> **Checked against the live docs on 2026-12-21.** The official registry steps
> below were read from
> https://raw.githubusercontent.com/modelcontextprotocol/registry/main/docs/modelcontextprotocol-io/quickstart.mdx
> and the schema at
> https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json
> (both answered 200 that day). Three things in the earlier version of this file
> were wrong and are fixed below: MdPubs needs **no npm package** to be listed,
> `server.json` is now committed at the repo root so there is nothing to write
> by hand, and the awesome-mcp-servers PR goes to a **different list**.
>
> Smithery, Glama, mcp.so and PulseMCP could not be opened from this run, so
> those four rows are still unverified. Open them before relying on them.

## The copy, once

- **Name**: MdPubs
- **Server URL**: `https://mdpubs.com/mcp`
- **Transport**: Streamable HTTP (stateless, JSON replies)
- **Auth**: OAuth 2.1 with dynamic client registration
- **Homepage**: https://mdpubs.com
- **Docs**: https://mdpubs.com/mcp
- **Repo** (where a listing needs one): https://github.com/lsshawn/mdpubs.nvim
- **Categories**: productivity, documents, e-signature, business
- **Tags**: e-signature, contracts, proposals, markdown, documents, signing

**One line** (under 100 chars):

> Publish a contract or proposal from your AI and get a link your client signs on their phone.

**Short description** (2-3 sentences):

> MdPubs lets your AI write a contract, proposal or agreement in markdown and
> publish it as a page your client signs on their phone. No file upload, no
> fields to drag, and the signer needs no account. Flat price, unlimited
> documents.

**Tools** (name — what it does):

- `publish_document` — publish a proposal, contract or agreement and get the link the client signs
- `get_document` — get the markdown of a document you published, to edit and republish it
- `list_documents` — the 20 most recently updated documents, with ids and links
- `signing_status` — who has signed, who has not, and whether it is complete
- `list_comments` — read the comments clients left on a document
- `reply_to_comment` — reply to a client's comment
- `resolve_comment` — close a comment thread
- `list_blocks` — list the company's reusable blocks (letterhead, standard terms)
- `save_block` — create or update one of those blocks

(Nine tools, read from `src/lib/server/mcp/tools.ts` on 2026-12-21. An earlier
version of this file listed only the first four.)

## Where to submit

Do them in this order. The registry is the one that matters most and is now
three commands; the awesome list is last because it needs a Glama listing first.

| #   | Directory                  | Where                                                  | How                                                  | Checked?         |
| --- | -------------------------- | ------------------------------------------------------ | ---------------------------------------------------- | ---------------- |
| 1   | Official MCP registry      | https://registry.modelcontextprotocol.io               | `mcp-publisher` CLI, GitHub auth as **lsshawn**. See below. | yes, 2026-12-21  |
| 2   | Glama                      | https://glama.ai/mcp/servers                           | Sign in with GitHub, submit the URL. Needed for #5.  | not opened       |
| 3   | Smithery                   | https://smithery.ai/new                                | Sign in with GitHub, "Add server", paste the URL.    | not opened       |
| 4   | mcp.so / PulseMCP          | https://mcp.so/submit · https://www.pulsemcp.com/submit | Forms.                                               | not opened       |
| 5   | awesome-**remote**-mcp-servers | https://github.com/punkpeye/awesome-remote-mcp-servers | PR, after Glama. See below.                          | yes, 2026-12-21  |

### The official registry

**`server.json` is already committed at the root of this repo**, filled in and
checked against the live schema, so there is nothing to write. It declares
MdPubs as a remote-only server: the registry hosts metadata, not artifacts, and
a server that is only a hosted URL needs **no npm package at all**. (The earlier
version of this file implied a package was required. It is not.)

Three commands, run from a clone of this repo:

```sh
brew install mcp-publisher
mcp-publisher login github
mcp-publisher publish
```

On Linux, instead of brew:

```sh
curl -L "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_$(uname -s | tr '[:upper:]' '[:lower:]')_$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/').tar.gz" | tar xz mcp-publisher && sudo mv mcp-publisher /usr/local/bin/
```

`login github` prints a code and sends you to https://github.com/login/device.
Because the name is `io.github.lsshawn/mdpubs`, you must authorise as the
GitHub user **lsshawn** — the registry verifies you own the namespace. A
`com.mdpubs/mdpubs` name would instead need a DNS TXT record on the domain.

`mcp-publisher validate` checks the file without publishing, if you want to see
it pass first. Listing is **not** done by pull request to the registry repo; a
PR there does nothing.

### The awesome-mcp-servers PR — wrong list

MdPubs does **not** belong in punkpeye/awesome-mcp-servers. That list is for
servers you install and run yourself from a public repo. A hosted server with
no installable package goes to the sibling list:

https://github.com/punkpeye/awesome-remote-mcp-servers

Before opening a PR to either, note the blocker in that project's
CONTRIBUTING.md: **a PR must link to a Glama listing for the server**, and the
backlink is checked before merging. So Glama has to come first, and the PR is
the last of these to do, not the first.

The entry itself is one line, placed in the right section, alphabetical:

```markdown
- [MdPubs](https://mdpubs.com/mcp) - Publish a contract or proposal from your AI and get a link your client signs on their phone.
```

## After submitting

Add the date and the listing URL next to each row above, so the weekly report
can tie referral traffic in Umami back to a directory. Umami will show these
as referrers once they send anyone.
