---
mdpubs: MpSMhKdnvW8KOOJClxgA6
title: Your AI now pulls the web version before it edits your document
date: 2026-12-17
time: '14:41'
summary: mdpubs pull merges what changed on the web into your local file, so publishing never throws away someone else's edit.
mdpubs-comments: true
---

When Claude edits a published document from your computer, it was publishing the whole local file over the web version. If you, or a guest tagging someone, had changed anything on the web since, that change was gone.

I fixed that.

## What changes

`mdpubs pull acme-proposal.md` brings the live version into your file and keeps your unpublished edits. It merges the way git does. If you both changed the same lines, it leaves `<<<<<<<` markers for you to sort out.

`mdpubs publish` now refuses in three cases:

- you haven't pulled that file yet
- the file still has conflict markers
- the web version changed after your last pull

The skill tells your AI to pull before it edits and again before it publishes, so you shouldn't need to type any of this.

## To get it

Run `mdpubs update`, or update the plugin if you installed it that way.

A file you published before this has no earlier copy to merge from. The first time you publish it, the CLI asks you to pull. If the file differs from the web version, it saves the live text next to your file as `FILE.live.md`, so you can fold in what you need.
