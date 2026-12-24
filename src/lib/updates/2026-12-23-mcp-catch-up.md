---
mdpubs: mzDz4Wh25BGzpDExnXLBh
title: Ask your AI what changed this week and what's on your plate
date: 2026-12-23
time: '10:00'
summary: New MCP tools list your open tasks, every change since a date with who made it, and let your AI add cards and tidy notes. You don't need to open the app.
mdpubs-comments: true
---

Before a team huddle I used to open six notes to see what moved. Now I ask Claude.

> _"What changed in Acme's notes since Monday, and what's assigned to me?"_

Claude calls two tools and answers in a few lines: which notes changed, who changed them, the lines that were added and removed, the new comments, and my open tasks, soonest due first.

## What your AI can do now

**Catch up**

- `recent_changes` lists every note saved since a date (`7` for a week, or `2026-12-01`), with who saved it, how many times, the lines added and removed, and whether it's new. New comments are in there too.
- `my_tasks` lists cards assigned to you that aren't done, soonest due first, plus comment threads tagged to you. A card counts as yours when its `assignee:` is your email or username.

**Manage tasks**

- `add_card` puts a card on a board: `add_card(board, "Fix login", { status: "Todo", assignee: "ana@acme.com" })`.
- `set_note_field` moves a card (`status: Done`) or sets any field on any note.
- `query_notes` finds notes by tag and field across you or a company.
- `resolve_comment` closes a thread once it's handled.

**Manage notes**

- `list_documents` now searches by words, tag or company, and marks boards, sheets and forms.
- `get_document` and `publish_document` work on your company's notes too, not only your own.
- `trash_document` moves a note of yours to the trash, or back with `restore: true`.
- `suggested_updates` lists the rewrites waiting on your notes after linked numbers changed, and accepts or dismisses them.

## Try it

If you've connected mdpubs to Claude or another AI, ask:

> _"Prepare my standup: what changed in my notes over the last 7 days, and what's still open for me?"_

Not connected yet? The MCP page has the steps.
