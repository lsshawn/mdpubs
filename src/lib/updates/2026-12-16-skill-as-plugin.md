---
mdpubs: ab-E-ppeotxufi69e_JNE
title: Install mdpubs as a plugin, and your AI stays up to date
date: 2026-12-16
time: '12:01'
summary: One command adds mdpubs to Claude Code, Codex or Gemini, and new features arrive on their own.
mdpubs-comments: true
---

The mdpubs skill is a page of instructions your AI reads before it writes a document for you. It's how Claude knows where a signature box goes, how to turn on comments, and how to share a document with a guest.

We add to it often. Sharing with guests shipped this week, and your AI only knows about it if its copy of the skill is new.

So from now on, install mdpubs as a plugin. A plugin updates itself.

## Claude Code

Type these into Claude Code, one at a time:

```
/plugin marketplace add lsshawn/mdpubs-plugin
```

```
/plugin install mdpubs@mdpubs
```

Then switch on updates: type `/plugin`, open **Marketplaces**, pick **mdpubs** and turn on auto-update.

## Codex

```
codex plugin marketplace add lsshawn/mdpubs-plugin
```

```
codex plugin add mdpubs@mdpubs
```

To get the latest, run `codex plugin marketplace upgrade` now and then.

## Gemini CLI

```
gemini extensions install https://github.com/lsshawn/mdpubs-plugin --auto-update
```

That's it. `--auto-update` does the rest.

## Claude or ChatGPT in the browser or on your phone

Nothing to install. Add a connector with this address once:

```
https://mdpubs.com/mcp
```

The connector runs on our side, so it's always the newest version.

## Installed it with the curl command before?

It still works, but it doesn't update itself. Ask your AI to run `mdpubs update`, or type it in a terminal, every few weeks.

Or switch to the plugin. If you do, delete the old copy first so your AI doesn't see two mdpubs skills:

```
rm -rf ~/.claude/skills/mdpubs ~/.agents/skills/mdpubs
```

Which one do you use mdpubs with? Tell me in the comments.
