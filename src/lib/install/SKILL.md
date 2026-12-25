---
name: mdpubs
description: Publish a proposal, contract, quote or agreement as a web page the client signs on their phone. Use when the user asks to make a document signable, send something to sign, get a signature, or publish with mdpubs, to check who has signed, and to use, edit or create a company's reusable blocks (letterhead, standard terms).
---

# mdpubs: documents your client signs on a phone

You write the document as markdown, publish it with the `mdpubs` CLI, and give
the user the link to send. The client opens the link, taps the signature box and
signs with a thumb. No account, no app.

If `mdpubs` is not installed (not on the PATH and not at `~/.local/bin/mdpubs`),
install it and log in:

```sh
curl -fsSL "__ORIGIN__/install?via=__VIA__" | sh
```

## 1. Write the document

Save it as a `.md` file in the current directory, e.g. `acme-proposal.md`.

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

## Scope

...

## Price

| Item   | Amount |
| ------ | ------ |
| Design | $4,200 |
| Build  | $6,800 |

## Sign-off

**For Rivera Studio**

<!-- mdpubs-sign-here: Sam Rivera -->

**For Acme Co**

<!-- mdpubs-sign-here: Acme Co -->
```

Rules:

- `title:` lives in the frontmatter. Do not repeat it as a `# H1` in the body;
  use `##` for sections.
- `mdpubs-sign: true` makes it signable.
- `mdpubs-signers:` are people whose name is known and fixed, usually the user.
  `mdpubs-signers-open:` are slots where whoever signs types their own name and
  email, usually the client. Ask the user for names if you don't have them.
- Put one `<!-- mdpubs-sign-here: NAME -->` where each signature goes. `NAME`
  must match an entry in one of the two signer lists exactly.
- `mdpubs-sign-order: parallel` lets signers sign in any order. Leave it out
  and they must sign top to bottom.
- Optional: `mdpubs-signer-fields:` with entries like `Title?` collects extra
  fields at signing (`?` = optional). Name, email and date are always collected.
- Optional: `mdpubs-is-private: true` hides it from the user's public profile.
  Anyone with the link can still open and sign it.
- Optional: `mdpubs-comments: public` lets anyone with the link comment in the
  margin (click a line or select text; guests give a name). Use it when the
  user wants feedback on a draft. `mdpubs-comments: true` limits it to
  signed-in mdpubs users. `mdpubs-comments-email: required` or `off` changes
  the guest email field (default `optional`). Comments survive later edits to
  the document and never change its text.
- Optional: `mdpubs-history: public` gives every reader a clock button that
  shows what changed between versions, paragraph by paragraph. Without it only
  the owner sees it. Leave it out if earlier wording (an old price) should not
  be shown to the client.
- Optional: `mdpubs-live: true` shows readers who else is on the page and
  where, makes comments appear without a reload, and refreshes the page when
  the author saves. Off by default. Use it when several people review a doc
  together.
- Optional: `mdpubs-guests: ["Ana Lee <ana@acme.com>", ben@acme.com]` shares
  a private document with those people; the name is optional. Each gets an email with the link and reads it
  after logging in with that address. Removing an address takes access away.
  Readers who don't manage the document see `sha256:…` in place of each
  address; leave those entries as they are, they still stand for the guest.
- Footnotes: put sources, links to files and assumptions in footnotes rather
  than in the sentence. `[^1]` where the number goes, and `[^1]: the note` on
  its own line, usually at the end. Readers tap the number to read the note
  in place, and the notes are listed at the bottom of the page.
- Quote any frontmatter value that contains `: `.
- End the frontmatter with a one-line key such as `mdpubs-sign: true`, never
  with a list. A list that is the last key is ignored.
- Write for a phone: short paragraphs, small tables.

## Company blocks: letterheads and other reusable parts

A company on mdpubs can keep named blocks: a letterhead, payment terms, a
signature section, a callout. A document filed under the company pulls one in
with a marker on its own line:

```markdown
---
title: Letter of Engagement for Acme
mdpubs-company: cgpt
---

<!-- mdpubs-block: letterhead -->

**To:** Acme Co
```

- Blocks only work in a document with `mdpubs-company: SLUG`, and only that
  company's blocks. `mdpubs companies` lists the user's companies and slugs.
- Before writing a document for a company, run `mdpubs blocks SLUG`. It prints
  each block's `name`, `description` (when to use it) and `content`. Use a
  block wherever one fits instead of retyping the letterhead, company details
  or standard terms.
- Parameters: `<!-- mdpubs-block: callout title="Pending" text="Figures to confirm" -->`
  fills `{{title}}` and `{{text}}` in the block (`{{title|Note}}` has a
  default). Values are plain text; `\n` inside a value starts a new line.
  Check the block's content for its slots.
- A document that opens with a letterhead block usually wants
  `mdpubs-header: none` in the frontmatter: it drops the title and date shown
  above the body.
- The marker must be its own line, not inside a code block. A block can't
  contain another block.
- To change a block, fetch it, edit it, save it:

  ```sh
  mdpubs blocks cgpt letterhead > letterhead.html
  # edit the file
  mdpubs blocks cgpt letterhead --save letterhead.html
  ```

  A change shows up at once in every unsigned document using that block.
  Signed documents keep the version they were signed with. Before you save
  over an existing block, tell the user which block and what changes, and
  get a yes.

- To create one, write the markdown or HTML to a file and save it under a new
  name (lowercase, digits, dashes) with
  `--describe "Top of every client letter"`. Make a new block when the user
  asks, or when the same section is being copied into a third document; ask
  first in that case.
- Block HTML is cleaned like any document: no scripts, `<style>` tags or
  forms. Inline `style=""` works, but for more than a few styles use a
  stylesheet (below). Keep the HTML free of blank lines, or markdown breaks
  it up. Images need a full `https://` URL.
- The user can also see and edit blocks at `__ORIGIN__/orgs` under Blocks.

### A company's own look: stylesheet, fonts, raw notes

For a designed document (a report, a brochure), write plain HTML with class
names and keep the CSS in one company stylesheet.

- A stylesheet is a block whose name ends in `-css`. Save `report.css` with
  `mdpubs blocks SLUG report-css --save report.css`, then put
  `mdpubs-style: report` in the frontmatter (up to 3: `[brand, report]`).
  Changing it restyles every unsigned document that uses it, so ask first.
- The CSS only reaches the document, never the page around it. `:root`, `html`
  and `body` mean the document. `@media`, `@supports`, `@container`,
  `@font-face` and `@page` work. Removed, and listed when you save:
  `@import`, `@keyframes`, `position: fixed` and `sticky`, and any `url()`
  that isn't a file on mdpubs.
- Start every class with a short prefix (`acme-card`, not `card`). Plain names
  like `card`, `hero`, `table` and `progress` also belong to mdpubs' own styles.
- Fonts: `mdpubs fonts SLUG --add brand.woff2` uploads a font (WOFF2, up to
  1 MB) and prints the `@font-face` rule to paste into the stylesheet.
  `mdpubs fonts SLUG` lists them. The PDF uses them too. Without an uploaded
  font, the PDF falls back to Liberation.
- `mdpubs-raw: true` turns off mdpubs' own styling of headings, tables, images
  and margins, so the document looks the way your CSS says. Add a phone
  layout with `@media (max-width: 700px)`; nothing does it for you.
- Paper: `mdpubs-print:` with `margin: 0` lets pages run to the edge.
  `margin: 16mm 0 18mm` keeps room for `header`, `footer` and `page-numbers`.
  To mix both, keep the side margins 0, pad the text yourself, and give the
  full pages a named page:

  ```css
  @page bleed {
  	margin: 0;
  	@top-left {
  		content: none;
  	}
  	@bottom-right {
  		content: none;
  	}
  }
  .cover {
  	page: bleed;
  	height: 297mm;
  }
  ```

## 2. Pull, then publish

A published document changes on the web too: the owner edits it, a guest tags
someone (that adds a guest to the frontmatter), a company block changes.
Publishing your local file over that throws those changes away. So with any
file that has an `mdpubs: <id>` line:

- Run `mdpubs pull acme-proposal.md` before you edit it, and again right
  before you publish. It merges the live version into the file and keeps your
  unpublished edits. Do not skip it, and do not copy the web text over the file
  by hand.
- If it says "Merged with conflicts", the file now has `<<<<<<<` and `>>>>>>>`
  lines around the parts you and someone else both changed. Read both sides,
  keep what is right, delete the marker lines, then publish. `mdpubs publish`
  refuses a file that still has markers.
- `mdpubs publish` also refuses when the web version moved after your last
  pull ("changed since you last pulled it"). Run `mdpubs pull`, then publish.
- "No earlier copy to merge from": this machine has never pulled that file. The
  live version is saved as `FILE.live.md`. Fold what you need into the file,
  delete `FILE.live.md`, then run `mdpubs pull FILE.md --keep-mine`.
- `mdpubs pull ID FILE.md` downloads a document you don't have locally.

```sh
mdpubs pull acme-proposal.md
mdpubs publish acme-proposal.md
```

It prints `Published: <link>`. Give the user that link to send to the client.

The first publish adds an `mdpubs: <id>` line to the frontmatter. Keep it: the
next `mdpubs publish` of the same file updates that document instead of making
a new one. Never invent or change that id.

Once anyone signs, the document locks and edits are rejected. Get the wording
right before the user sends the link.

If `mdpubs` is not on the PATH, it is at `~/.local/bin/mdpubs`.

## 3. Check signatures

```sh
mdpubs status acme-proposal.md
```

Prints JSON with each signer's `signed` and `signedAt`, and `complete` once
everyone has signed.

## 4. Read and answer comments

```sh
mdpubs comments acme-proposal.md
```

Prints JSON: each comment's `id`, `body`, `authorName`, `quote` (the text it
sits on), `parentId` for replies, and `resolvedAt` once it's dealt with. Skip
resolved ones unless the user asks.

When the user asks you to work through the feedback: `mdpubs pull` the file,
change the markdown for each open comment, `mdpubs publish` the file, then answer and close it.

```sh
mdpubs reply acme-proposal.md <comment-id> "Changed the deposit to 30%."
mdpubs resolve acme-proposal.md <comment-id>
```

Write replies as the user, short and plain. `--reopen` on `resolve` undoes it.
Comments must be turned on for the document (`mdpubs-comments` above).

To get comments pushed to a server instead, a company owner adds a webhook
under the company's settings at `__ORIGIN__/orgs`.

## Keep it current

`mdpubs update` fetches the latest CLI and this skill. Run it when a command
here is missing from `mdpubs` or the user asks for something this skill
doesn't cover.

`mdpubs whatsnew` lists what changed on mdpubs since this machine last looked,
and marks it seen. Run it when the user asks what's new, or when a session
start note says there are updates. Tell the user in a line or two what each
one means for them, and run `mdpubs update` if the list mentions a feature
this skill doesn't cover yet. `mdpubs whatsnew --full` prints the whole text.
Don't bring updates up on your own in the middle of other work.

## Errors

- "not logged in" or "revoked": run `mdpubs login`, show the user the link it
  prints, wait for them to say they clicked Allow, then run `mdpubs login`
  again.
- "subscription is not active": tell the user to renew at
  `__ORIGIN__/account`.

Never read, print or copy anything in `~/.config/mdpubs`. It holds the user's
access token.
