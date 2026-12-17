---
mdpubs: 44wJmFDl1l8ryN7MMQIFe
title: Write your letterhead once, and every document uses it
date: 2026-12-16
time: '14:37'
summary: Save a letterhead or your standard terms as a company block, and drop it into any document with one line.
mdpubs-comments: true
---

Every proposal I sent had the company letterhead pasted at the top. Over time the copies drifted apart. One had the old phone number, another had the old address.

Now your company keeps that kind of thing as a block, and each document points to it.

## How to use a block

Put one line where it goes, in any document filed under your company:

```markdown
---
title: Letter of Engagement for Acme
mdpubs-company: acme
---

<!-- mdpubs-block: letterhead -->

**To:** Acme Co
```

The letterhead shows up right there. Change the block once, and every draft that uses it changes too.

A block can take values. Write `{{title}}` in the block, then fill it from the document:

```markdown
<!-- mdpubs-block: callout title="Pending" -->
```

Use `\n` inside a value for a new line. If the letterhead should be the first thing on the page, add `mdpubs-header: none` to the frontmatter and the title and date above it go away.

## Signed documents keep the letterhead they were signed with

Edit the block next year, and last year's signed contract still looks exactly the way it did when they signed it.

Every save keeps the old version, so you can go back.

## Where you edit them

Pick your company in the sidebar and open **Blocks**. You get the list, an editor with a live preview, and the history of each block.

Blocks are markdown or HTML, cleaned the same way a document is. Inline styles work. Scripts don't.

## Claude knows about them

Run `mdpubs update`. Claude then checks your company's blocks before writing a document, uses the letterhead instead of retyping it, and asks before it changes a block everyone uses.

```sh
mdpubs companies
mdpubs blocks acme
mdpubs blocks acme letterhead --save letterhead.html
```

Start with whatever you paste most. For me that was the letterhead. What's yours?
