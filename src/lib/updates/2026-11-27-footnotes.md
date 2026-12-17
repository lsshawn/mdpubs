---
mdpubs: H43Iscb2MJGiEMFr1EWaA
title: You can put sources and small print in footnotes now
date: 2026-11-27
summary: Put a link to a source file, or the small print, in a footnote. Readers tap the number and read it right there.
mdpubs-comments: true
---

![Tapping a footnote number opens it right next to the sentence](https://img.mdpubs.com/updates/2026-12-16-footnotes.mp4)

A proposal is full of things that matter but break the flow: the standard you're working to, the PDF it lives in, the "assuming you send photos by week two".

Put them in the sentence and nobody reads the sentence. Put them in an appendix and nobody reads the appendix.

A footnote fixes both. The sentence stays short, and a small number sits at the end of it.

## Readers tap the number to read it

When a reader taps the number, the note opens in a little box right under it. Links in the note open the file or page in a new tab. Tap anywhere else, or press Escape, and it closes.

Every footnote is also listed at the bottom of the page. They print there too, unless you untick Footnotes in the print menu.

![A footnote open next to its sentence, with links to the source files](https://img.mdpubs.com/updates/2026-12-16-footnotes.png)

## How to write one

Put `[^1]` where the number goes, then the note itself on its own line anywhere in the document, usually at the end:

```markdown
We build to WCAG 2.2 AA.[^1] Launch is six weeks after sign-off.[^2]

[^1]: The standard: [WCAG 2.2 (W3C)](https://www.w3.org/TR/WCAG22/).

[^2]: Assumes you send copy and photos by the end of week two.
```

The numbers don't have to be numbers. `[^wcag]` works too, and mdpubs numbers them in order on the page.

Try it on [this sample proposal](https://mdpubs.com/l2bKQ5wP0LyVXuuAAQkak).

## Or ask Claude to do it

If Claude writes your documents, ask it to "move the sources and assumptions into footnotes". Run `mdpubs update` first, and the skill tells it when footnotes fit.
