---
mdpubs: nGwhhO5QDPU4mg90fpxI3
title: Quote a number from another note, and it stays up to date
date: 2026-12-23
time: '10:10'
summary: Link to a sheet cell, a heading or part of a table. When the source changes, the value in your note changes too, and AI suggests how to reword the sentence around it.
mdpubs-comments: true
---

![A board report whose numbers come from a sheet, with a suggested rewrite waiting](https://img.mdpubs.com/updates/2026-12-23-linked.png)

Our board report quotes about thirty numbers from the sustainability sheet. Every month someone changes the sheet, and every month the report is wrong until somebody notices.

Now the report can quote the sheet, and mdpubs keeps the copy current.

## Quote one value

Write a normal markdown link. The link text is the value, and the link points at the cell:

```markdown
We used [238](/k3x9q2ab#Environment/C4(a)/Total) MWh this year.
```

That's the table under `## Environment`, the row whose key is `C4(a)`, and the `Total` column. Formulas are worked out first, so a total is the total.

To quote text, point at a heading and add `"live"` as the link title. You get the first line under that heading:

```markdown
Our aim: [Net zero by 2040.](/k3x9q2ab#goal "live")
```

Without `"live"`, a link to a heading is an ordinary link and nothing changes it.

## Quote a table, a section or several numbers

Put a pair of comments where the copy should go:

```markdown
<!-- mdpubs:from /k3x9q2ab#Environment rows=C4(a),C9(a) cols=Jan,Feb,Total -->
<!-- /mdpubs:from -->
```

Save, and the rows and columns you picked appear between them as a table. Leave out `rows=` or `cols=` to take them all. Point at a heading instead of a table to copy the whole section.

Everything here is plain markdown. Your editor, GitHub and any viewer show the last value, and git shows a one-line diff when it changes.

## When the source changes

The values in your note change right away, in every note that quotes the source. The note's history says who changed the source.

A signed document never changes. It keeps the numbers it was signed with.

You only get values from notes you're allowed to read. A link to someone's private note stays as you wrote it.

## Let AI reword the sentence around it

A number changing from 238 to 250 can make the sentence around it wrong: "that's down from last year", "under our 240 target".

Add a rewrite prompt and mdpubs suggests a new version of the paragraph each time a value in it changes. You see the old and new text side by side on the note, with **Accept** and **Dismiss**. Nothing is reworded until you accept it.

Pick the prompt at whichever level fits:

- For the whole note, in frontmatter: `mdpubs-rewrite: esg-tone`
- For one link, as its title: `[238](/k3x9q2ab#Environment/C4(a)/Total "esg-tone")`
- For one block: `<!-- mdpubs:from /k3x9q2ab#Environment rewrite=esg-tone -->`

The closest one wins. `esg-tone` is the name of a company block, so you write the instructions once and every note uses them. Save it with `mdpubs blocks acme esg-tone --save tone.md`. Personal notes can put the instructions straight in: `mdpubs-rewrite: Plain words, one sentence per number.`

## For your AI

`suggested_updates` lists every suggestion waiting on your notes, and accepts or dismisses them. Your AI can also write these links for you: ask it to "quote the energy total from the FY2026 sheet".
