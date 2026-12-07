# MCP directory listings

Everything needed to submit MdPubs to the MCP directories. Each one needs a
login or a GitHub account the coder run does not have, so the submissions are
the owner's to send. The copy below is ready to paste.

Do these after the /mcp connect page is live (check
https://mdpubs.com/mcp opens a readable page in a browser, not a 405). Every
listing points there, and a directory that fetches a 405 will reject or
silently drop the entry.

> **The copy below is checked; the submission routes are not.** This run had no
> web access, so the URLs, form locations and CLI steps in "Where to submit"
> are from memory and may be stale — these sites change often. Open each one
> before relying on it. The product facts (URL, transport, auth, tool names and
> what each tool does) are read from the code in this repo and are correct.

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

## Where to submit

| Directory             | Where                                           | How                                               |
| --------------------- | ----------------------------------------------- | ------------------------------------------------- |
| Official MCP registry | https://registry.modelcontextprotocol.io        | `mcp-publisher` CLI, GitHub auth. See below.      |
| Smithery              | https://smithery.ai/new                         | Sign in with GitHub, "Add server", paste the URL. |
| Glama                 | https://glama.ai/mcp/servers                    | Sign in with GitHub, submit the URL.              |
| mcp.so                | https://mcp.so/submit                           | Form, no account needed.                          |
| PulseMCP              | https://www.pulsemcp.com/submit                 | Form, no account needed.                          |
| awesome-mcp-servers   | https://github.com/punkpeye/awesome-mcp-servers | PR, see the entry below.                          |

### The official registry

It publishes from a `server.json` validated against the registry schema, with
GitHub authentication:

```sh
brew install mcp-publisher   # or: npm i -g @modelcontextprotocol/publisher
mcp-publisher login github
mcp-publisher publish
```

The namespace must match a domain or GitHub org you control. `io.github.lsshawn/mdpubs`
is the path of least resistance; `com.mdpubs/mdpubs` needs a DNS TXT record on
the domain. Confirm the current schema version at
https://registry.modelcontextprotocol.io/docs before publishing — it has
changed since launch, and a stale `$schema` is rejected.

### The awesome-mcp-servers PR

Add one line under the category the list uses for documents/productivity, in
the list's own format:

```markdown
- [MdPubs](https://mdpubs.com/mcp) - Publish a contract or proposal from your AI and get a link your client signs on their phone.
```

Read that repo's CONTRIBUTING.md first: it is strict about alphabetical order
within a category and about the one-line format.

## After submitting

Add the date and the listing URL next to each row above, so the weekly report
can tie referral traffic in Umami back to a directory. Umami will show these
as referrers once they send anyone.
