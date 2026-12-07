# Growth log

Newest first. One line per change: date, what, and the number it should move.

- 2026-12-07: /mcp is a readable page instead of 405 Method Not Allowed, in the sitemap,
  allowed to AI crawlers and linked from llms.txt; the MCP transport still answers POST on
  the same URL, and a client opening the stream with Accept: text/event-stream still gets
  the 405 the spec requires. Moves: visitors (every directory listing, llms.txt line and
  guide sends people to this URL and it was a dead end), AI citations for "MCP e-signature".
  Also fixes duplicate og: tags on /guides, /alternatives and /mcp, which broke link
  previews.

- 2026-11-30: /alternatives (DocuSign, PandaDoc, Dropbox Sign) and /guides (ChatGPT, Claude,
  MCP e-signature), in llms.txt and the sitemap. Moves: AI citations on the 10 questions,
  comparison impressions.

- 2026-11-30: Umami funnel events (cta, signup, subscribed, churned), /llms.txt,
  landing JSON-LD and canonical, robots.txt allows AI crawlers by name
  (https://github.com/lsshawn/mdpubs/pull/6). Moves: measurement, AI crawl.
- 2026-11-30: baseline. ~25 real marketing visitors/wk, 1/10 templates indexed,
  3 GSC impressions all time, 0 CTA events in 90 days (untracked).
