---
name: mdpubs
description: Add mdpubs e-signing frontmatter and inline sign-here anchors to a markdown proposal or agreement so it can be published and signed online, or turn on margin comments so readers can leave feedback on it. Use when a user wants to make a .md document e-signable, add signers, wire up signature slots, or let clients comment on a published document.
---

# mdpubs E-Signing

Turn a plain markdown proposal or agreement into an mdpubs e-signable document: add the signing frontmatter and drop `<!-- mdpubs-sign-here: NAME -->` anchors where each signature belongs.

Canonical reference (a fully wired document to copy the pattern from):
`/mnt/storage/projects/note/clients/kw-loh/20260717-kwloh-ai-assistant-proposal.md`

## How it works

mdpubs reads YAML frontmatter to decide who signs, and reads inline HTML comments in the body to decide where each signature is placed. Two moving parts:

1. **Frontmatter keys** declare the document is signable and list the signers.
2. **`<!-- mdpubs-sign-here: NAME -->` comments** in the body mark the exact spot each signer's block renders. The `NAME` must match a name listed under `mdpubs-signers` or `mdpubs-signers-open`.

Signatures are stored against the document, never written into its content — that is why placement uses an anchor. On the **first** signature the document locks: later edits that change the signed body, or the signer list, sign order or signer fields, are rejected with a `409`. Get the wording right before you send the link.

(For `.html` documents the same features exist as comment markers — `<!-- mdpubs-sign: true -->`, `<!-- mdpubs-signer: Name <email> -->`, `<!-- mdpubs-signer-open: Label -->`, `<!-- mdpubs-signer-field: Title? -->`, `<!-- mdpubs-sign-order: parallel -->`. This skill covers the markdown path; `mdpubs help` documents both.)

## Frontmatter keys

Add these to the existing YAML frontmatter (keep the document's own `title`, `date`, `tags`):

```yaml
# --- mdpubs e-signing ---
mdpubs-is-private: false # false = anyone with the link can view; true = restricted
mdpubs-sign: true # enable signature collection
mdpubs: <short-id> # OMIT on first publish — mdpubs assigns the doc id. Keep it verbatim once set.
mdpubs-signers: # NAMED signers (identity fixed; usually your side)
  - Full Name
mdpubs-signers-open: # OPEN slots (whoever the counterparty authorises signs & types their own name/email)
  - Counterparty Legal Name
mdpubs-signer-fields: # extra fields collected at signing. "?" suffix = optional
  - Title?
mdpubs-sign-order: parallel # parallel = either can sign first; sequential = top-to-bottom order
```

Notes:

- **Named vs open.** A named signer is a specific person on your side (e.g. you, the vendor). An open slot is "whoever the client authorises" — they enter their own name and email at signing time. In the KW Loh reference, "Lim Shi Shyang" is named and "KW Loh & Associates / KW Loh Taxation Sdn Bhd" is an open slot.
- **Named signer forms.** Three are accepted: `Full Name` (name locked, signer supplies their own email), `Full Name <a@b.com>` (email pre-filled), or a bare `a@b.com` (email used as the name too). Prefer the bare-name form unless you're certain of the address — slots are matched by position, not email, so a wrong address just creates friction.
- **`mdpubs: <id>`** — do NOT invent this. Leave it out on the first publish; mdpubs mints the id and it gets written back. On any later edit, preserve the existing value exactly, or you fork the document and lose collected signatures.
- **`mdpubs-signer-fields`** — `Title?` collects an optional job title. Drop the `?` to make a field required. Name, email, and signed date are always captured — never declare those as fields.
- **`mdpubs-sign-order`** — **the server default is `sequential`** when the key is absent, which blocks the second party until the first has signed. For a proposal both parties can sign independently, set `parallel` explicitly rather than omitting the key.
- **Private + signable.** `mdpubs-is-private: true` still lets a signer open the document via its link — the signing flow needs it reachable. Privacy hides it from your public profile listing; it is not an access wall against someone holding the URL.

## Body anchors

For each signer, place one anchor where the signature should render. Put a short human-readable heading above it so the printed/unsigned version still reads correctly:

```markdown
**For <Your Company>**
<company reg no. / address, optional>

<Named Signer>
<Their title>

<!-- mdpubs-sign-here: Named Signer -->

**For <Counterparty>** _(signed by an authorised signatory)_
<their reg no. / address, optional>

<!-- mdpubs-sign-here: Counterparty Legal Name -->
```

Rules:

- The `NAME` in the comment must exactly match a frontmatter signer entry (named or open).
- One anchor per signer. Every listed signer needs an anchor, and every anchor needs a listed signer.
- Do NOT leave manual `Name: _____ / Signature: _____` underscore lines next to an anchor — mdpubs renders the signature block, so the underscores are redundant. Remove them.
- Keep the entity details (registered name, company number, address) as plain text above the anchor; mdpubs only supplies the signature, name, email, and any signer-fields.

## Raw HTML inside a markdown document

A `.md` pub may carry raw HTML for layout markdown can't express: bordered callouts, side-by-side signature columns, a table with merged cells, inline colour, chat bubbles. Every render runs it through an allowlist (`src/lib/server/sanitize.ts`); the stored file is never changed.

- **Kept:** ordinary markup, tables, images, video, `<details>`, `<mark>`, inline `style`, iframes from YouTube, Vimeo, Loom, Figma, CodePen, Spotify and Google, and the `mdpubs-sign-here` / `mdpubs-embed` comments.
- **Dropped:** `<script>`, `<style>`, `<link>`, event handlers (`onclick`…), `javascript:` links, forms, other iframes, and any style declaration with `url(...)` or `position: fixed/sticky`.
- **Interactive HTML goes in its own pub.** Publish it as a whole-file `.html` pub and put `<!-- mdpubs-embed: <its id> -->` on a line of its own. It shows in a sandboxed frame that runs its scripts in a separate origin (no cookies, no network) and grows to fit. The embedded pub must be public.

```markdown
Ordinary markdown paragraph.

<div style="border:1px solid #ccc; padding:1rem">
  <strong>Boxed callout</strong>
  second line
</div>

Inline <span style="color:red">emphasis</span> works mid-sentence too.
```

Rules that actually bite (verified against the renderer):

- **Blank-line-separate block HTML.** A `<div>`/`<table>` block set off by blank lines passes through verbatim — no wrapping `<p>`, no injected `<br>`. Without a blank line before it the preceding text just closes as its own paragraph, which is usually fine.
- **`breaks: true` is on, and it only affects inline HTML.** A `<span>` that spans two source lines _inside a paragraph_ gets a `<br>` inserted at the newline. Keep inline HTML on one line. Block-level HTML is unaffected.
- **Never indent block HTML 4+ spaces.** That makes it a markdown code block, so it renders as escaped text instead of markup.
- **Markdown does not process inside a tight HTML block.** `**bold**` on a line directly inside `<div>...</div>` stays literal asterisks. Put a blank line after the opening tag (and before the closing one) if you need markdown to run inside — then it does.
- **To _show_ HTML rather than run it**, put it in a fenced block or backticks. Entity decoding deliberately skips `<pre>` and `<code>`, so escaped markup stays visible there; outside them it would decode into tags (cleaned, so harmless) and the text would vanish.
- **Signed documents lock.** HTML edits change the signed body like any other edit, so a change after the first signature is rejected with `409`. Settle layout before sending the link.

This is the markdown path. A whole-file `.html` pub (`file_extension: html`) is different — it is served verbatim in a sandboxed iframe and uses the comment markers from the note above, not frontmatter. Shown on its own its scripts never run; embedded with `mdpubs-embed` (`/api/notes/<id>/raw?frame=embed`) they run under a CSP `sandbox`.

## Margin comments

Readers can comment in the right margin of a published markdown document: click
any line (text, list item, table row, image, video, code block) or select a few
words. Comments are stored against the document, never written into its content,
so they work on a signable document too and do not touch the signed text. Two
frontmatter keys control them:

```yaml
# --- mdpubs comments ---
mdpubs-comments: public # public = anyone with the link, guests give a name. true = signed-in mdpubs users only. Omit = off.
mdpubs-comments-email: optional # guests' email field: optional (default) | required | off
```

- A click inside a picture, or inside a raw HTML block (a stats grid, an inline
  SVG chart), sticks a pushpin at that exact point instead of bracketing a line.
  Selecting a few words brackets only the lines those words are on.
- Use `public` for a client: they have no mdpubs account. `true` is for a team
  that all log in.
- A guest's email is shown to the document's owner only.
- The owner (the author, or an owner/admin of its company) resolves, reopens and
  deletes comments on the page while logged in. Everyone can hide comments with
  the speech-bubble button.
- Comments follow their text when the document is republished: moved, reworded
  and rewritten paragraphs keep theirs. A comment on deleted text stays, marked
  "the text this was on was removed".
- Markdown only. An `.html` document has no comments.
- **Embedding in another app.** The app's server calls
  `POST /api/notes/<id>/embed` with its API key and
  `{"viewer": {"id": "<their user id>", "name": "<their name>"}}` (optional:
  `comments`, `history` booleans, `ttl` seconds, default one hour, max a day).
  It gets back `{token, url, expiresAt}` and loads `url` in an iframe that fills
  the page (add `&theme=night` or `&theme=light`). The link opens that one note,
  private or not, turns comments and history on without any frontmatter, and
  posts comments under the given name. The same viewer id keeps a person's
  comments theirs across visits. It cannot edit the note.
- Typical use: publish the draft with `mdpubs-comments: public`, collect
  feedback, edit and republish, then send it for signing. Signing locks the
  text; comments stay open unless you remove the key before the first signature.

## History ("what changed?")

Every publish saves a version. A clock button on the page opens a panel that
lists the versions with a plain summary ("2 reworded, 1 added") and shows each
changed paragraph with new words in green and removed words struck through.
Clicking a paragraph in the page follows that one paragraph through every
version; clicking a heading follows its whole section.

```yaml
mdpubs-history: public # let every reader see the history. Omit = only the owner sees the button.
```

Leave it out when earlier wording should stay out of sight (an old price, a
dropped clause). Add it when a client needs to see what you changed after their
comments.

## Letterhead and header style

Two optional frontmatter keys set the top of a markdown pub. Both are read and checked in `src/lib/helpers/doc-header.ts`: image urls must be `https://`, `http://` or a site path, and colours must be a plain hex, `rgb()`, `hsl()`, `oklch()` or named colour. Anything else is dropped.

```yaml
mdpubs-letterhead:
  name: 108 Labs Sdn. Bhd.
  logo: https://img.mdpubs.com/logo.png
  tagline: Software for growing companies
  lines:                       # up to 8 small lines: company no., address, email
    - Company No. 202101012345
    - hello@108labs.ai
  color: "#0f766e"             # name and the rule under the letterhead
  align: split                 # split (logo left, lines right) | left | center
  logo-height: 48              # px, 24 to 120

mdpubs-header: medium          # Medium-style: big title, subtitle, author row, cover
# or, to customise it:
mdpubs-header:
  style: medium
  author: Shawn                # else the top-level `author`
  avatar: https://...          # else the author's initials
  byline: Founder, 108 Labs
  cover: https://...           # wide image under the header
  caption: Kuala Lumpur, 2026
  accent: "#0ea5e9"            # the initials circle
  reading-time: false          # on by default
```

The letterhead prints with its colours. `mdpubs-hide-meta: true` hides the author row. Without either key the page looks as before. e2e: `e2e/doc-header.spec.ts`.

## Steps

1. Read the target document and confirm the two parties and which side is named vs open (your side is usually named; the client/counterparty is usually an open slot).
2. Merge the mdpubs frontmatter keys into the existing frontmatter. Omit `mdpubs:` on first publish; preserve it if already present.
3. In the Acceptance / signature section, replace any manual signature lines with a short heading per party plus one `<!-- mdpubs-sign-here: NAME -->` anchor each, names matching the frontmatter exactly.
4. Sanity-check: every signer in frontmatter has exactly one matching anchor, and vice versa.

## Publishing

The frontmatter and anchors are the whole contract — the server parses them out of the document content. Any way of getting the file to mdpubs works.

**With the CLI** (easiest; stamps the returned id back into the file automatically):

```bash
mdpubs publish doc.md          # prints the URL, signers, order, fields
mdpubs publish doc.md --json   # deterministic output for agents
```

It also warns when a signer has no matching anchor, or an anchor matches no signer.

**Without the CLI.** mdpubs is a plain REST API keyed on `X-API-Key`, so curl or any HTTP client is enough:

```bash
# create — returns JSON including the publicId
curl -X POST https://mdpubs.com/api/notes \
  -H "X-API-Key: $MDPUBS_API_KEY" \
  -F title="Proposal" -F file_extension=md \
  -F content="$(cat doc.md)"

# update an existing pub (id = the `mdpubs:` value in the frontmatter)
curl -X PUT https://mdpubs.com/api/notes/<id> \
  -H "X-API-Key: $MDPUBS_API_KEY" \
  -F title="Proposal" -F file_extension=md -F content="$(cat doc.md)"
```

JSON bodies work too. Signing is unaffected by how you publish — the server reads the config from `content`. The one thing you lose is the automatic id stamp: after a create, copy the returned `publicId` into the document's `mdpubs:` key yourself, or the next publish creates a duplicate instead of updating.

## Checking and fixing signatures

```bash
mdpubs sign status doc.md            # who signed, when, whose turn it is (or pass the id)
mdpubs sign status doc.md --json     # same, for scripts: complete, started, signers[].signed/signedAt

mdpubs sign clear doc.md --slot 1 --reason "Signed in the wrong box"   # void one signature
mdpubs sign clear doc.md --all --reason "Wording changed before countersign"  # void all, unlocks the doc
```

- **Use `sign status` to answer "has the client signed?"** Don't open the page or download the PDF to find out.
- **Someone signed in the wrong slot:** run `sign status` to find the slot index (`[N]`), then `sign clear --slot N`. The slot reopens and the right person signs again. The doc stays locked, so the body can't change.
- **The wording must change after someone signed:** `sign clear --all` voids every signature and unlocks the doc. Edit, republish, and everyone signs again. Confirm with the user first: it withdraws signatures the other party already gave.
- **`--reason` is required.** It goes into the document's audit trail, so write what happened, not "fix".
- Only the note's author or an owner/admin of its org can clear signatures. Anyone else gets a `403`.

Without the CLI: `GET https://mdpubs.com/api/notes/<id>/sign` for status, `DELETE https://mdpubs.com/api/notes/<id>/sign?signerIndex=N&reason=…` to clear (leave out `signerIndex` to clear all).

## Gotchas

- Names are the join key. A typo between frontmatter and an anchor breaks that signer's slot silently — the box just falls back to the floating panel. `mdpubs publish` warns about both mismatch directions; check its output.
- **Omitting `mdpubs-sign-order` gives you `sequential`, not `parallel`.** For a two-party proposal that usually isn't what you want: the counterparty's Sign button stays disabled until your side signs. Write `parallel` explicitly.
- If the user is re-publishing an already-signed document, never regenerate or clear the `mdpubs:` id.
