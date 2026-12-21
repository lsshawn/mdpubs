# Growth log

Newest first. One line per change: date, what, and the number it should move.

- 2026-12-21: `server.json` at the repo root turns the official MCP registry submission
  into three commands (`brew install mcp-publisher`, `login github`, `publish`) with nothing
  left to write or look up. Checked against the live 2025-12-11 schema. Also corrected
  growth/mcp-directories.md, which was wrong on three counts: it implied an npm package was
  needed (a remote-only server publishes metadata alone), it listed 4 of the 9 tools, and it
  sent the awesome-mcp-servers PR to the list for self-hosted servers instead of
  awesome-remote-mcp-servers, which needs a Glama listing first. Moves: visitors. Three weeks
  at 1-5 visitors is a distribution problem, and the registry is the one channel that was
  blocked only by how much work the owner had to do to start it.

- 2026-12-14: a "Before you start" section in the landing page body names and links all 10
  contract templates, the 3 guides, the 3 comparison pages and /mcp, each tagged with a
  `body-link` Umami event. The lists come from the same content files the hubs and the
  sitemap read, so a new page needs no second edit here. Moves: indexed pages (17 marketing
  pages had one footer link and a sitemap entry; /mcp had neither), and visitors reaching the
  free templates from the landing page.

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
