# MdPubs growth playbook

Goal, set 2026-11-30: **$10,000 MRR by 2027-02-28** from organic search, AI
recommendations and founder-led posting.

The Monday report (company-os `~/company/data/scripts/mdpubs_weekly.py --report`)
reads the `## Next` list below for "This week", and the weekly coder card works
the top unchecked item. Tick an item with the date and what happened, then move
the line to `log.md`.

## The math

- $20/month list price, $190/year (≈ $15.83/month). $10k MRR ≈ **500-630 paying
  accounts**.
- Baseline on 2026-11-30: about 25 real visitors a week to the marketing pages,
  0 tracked CTA clicks in 90 days (tracking was missing), 1 of 10 template pages
  indexed by Google, 3 Search Console impressions all time.
- At a 2% visitor-to-paid rate, 500 customers in 13 weeks needs ~25,000
  visitors, ~1,900 a week. SEO on a 7-week-old domain will not supply that by
  February. It compounds after. So the plan leans on three things in order:
  1. **Distribution now**: launches (Show HN, Product Hunt, Reddit, Indie
     Hackers), MCP directories, X posts. These bring the first few hundred
     visitors a week and the backlinks Google needs to index the templates.
  2. **AI recommendation**: be the named answer for "e-signature from
     ChatGPT/Claude" and "MCP e-signature". Few products compete for it today.
  3. **SEO that compounds**: comparison pages, guides, templates, proposals.
- Revenue per customer is the other lever. A Studio/Team plan (several seats,
  own domain, branding) at $49-99 halves the customer count needed. That is
  the owner's call; see Decisions.

## Weekly targets

| Week ending | Marketing visitors/wk | Start clicks/wk | New paying/wk | MRR            |
| ----------- | --------------------- | --------------- | ------------- | -------------- |
| 2026-12-13  | 150                   | 15              | 3             | baseline + $60 |
| 2026-12-27  | 400                   | 40              | 10            | + $400         |
| 2027-01-24  | 1,000                 | 100             | 25            | + $2,000       |
| 2027-02-28  | 2,000                 | 200             | 50            | $10,000        |

If a row is missed by more than half, the next week's work goes to whichever
step of the funnel fell short (traffic, click, or pay), not to more pages.

**Week of 2026-11-30 (day 7 of 90): missed at the first step.** 1 marketing
visitor against 150, 0 CTA clicks, 0 new paying. Nothing downstream can be read
yet — a conversion rate on 1 visitor says nothing. So the work is traffic, and
stays on traffic until the visitor line moves.

**Week of 2026-12-07 (day 14 of 90): missed the same step again.** 1 visitor
against 150, 0 CTA clicks, 0 new paying, MRR still $8.25 from 1 account. Two
weeks at 1 visitor is not a slow start, it is no distribution: nothing outside
this repo points at the site. Every queued item that would change that —
directory submissions, Show HN, Product Hunt, Reddit, the X drafts — is waiting
on a login or an approval the coder run does not have, and all of them are
listed under Decisions. Until one of those is sent, the visitor line cannot
move, and no amount of page work here will move it. The site-side half of the
job is what this week took: the 17 marketing pages were reachable from one
footer link and the sitemap, which is the weakest internal linking Google
accepts. **The single highest-leverage thing now is the owner sending the MCP
directory submissions in growth/mcp-directories.md.**

**Week of 2026-12-14 (day 21 of 90): missed the first step a third time.** 5
marketing visitors against 400, 0 CTA clicks, 0 new paying, MRR still $8.25 from
1 account. All 5 came from direct links, so still nothing outside this repo
points at the site.

Three weeks of page work have not moved the visitor line, because pages were
never the constraint. The constraint is that the one distribution channel with a
real chance — the MCP directories — has sat under Decisions for two weeks
needing the owner, and the file it pointed at asked for more research than it
admitted. This week went at that friction instead of at another page: the
registry submission is now three commands against a `server.json` that is
committed and checked, not a form to work out. Until the owner runs them, the
visitor line stays where it is.

Traffic is blocked on distribution, not on pages: there are 21 marketing pages
and almost nobody arriving at them. The distribution channels queued below
(directories, launches, posts) are what change that, and all of them hand
people a URL. That is why this week went to the one URL they all point at,
/mcp, which was serving 405 Method Not Allowed to every human and crawler who
opened it.

## Tracking (Umami, umami.sshawn.com, site fee1e720…)

| Event                                          | Where                       | Fired by                        |
| ---------------------------------------------- | --------------------------- | ------------------------------- |
| pageview                                       | every page                  | browser script in src/app.html  |
| `cta` (at, plan)                               | landing Start buttons, /mcp | data-umami-event                |
| `body-link` (to)                               | landing "Before you start"  | data-umami-event                |
| `pseo-cta` (slug)                              | /templates/<slug>           | data-umami-event                |
| `compare-cta`, `guide-cta` (slug)              | /alternatives, /guides      | data-umami-event                |
| `signup` (via)                                 | new account                 | server, src/lib/server/track.ts |
| `subscribed` (interval, currency, amount, mrr) | Stripe subscription created | server                          |
| `churned`                                      | Stripe subscription deleted | server                          |

Search Console (sc-domain:mdpubs.com) and the ChatGPT/Gemini citation check run
Monday 07:00 in company-os (seo-weekly). The card goes to WhatsApp at 09:00.

## Decisions waiting on the owner

- [ ] Cloudflare dashboard: turn off managed robots.txt for the mdpubs.com zone
      (AI Crawl Control). It blocks GPTBot, ClaudeBot and Google-Extended and hides
      static/robots.txt.
- [ ] Current paying accounts and MRR (baseline for the report).
- [ ] Studio/Team plan at $49-99/month: yes or no.
- [ ] Approve the queued X and Reddit posts at the hub's /social, or turn on the
      veto window for X so drafts post unless stopped.
- [ ] **Publish MdPubs to the official MCP registry.** Three commands, nothing to
      write: `brew install mcp-publisher`, `mcp-publisher login github` (authorise
      as the GitHub user **lsshawn**), `mcp-publisher publish`, run from a clone of
      this repo. `server.json` is committed at the root and checked against the
      live schema. This is the single highest-leverage thing on the list and the
      only one that is now pure typing.
- [ ] Then the other MCP directories, in the order in growth/mcp-directories.md:
      Glama first, because the awesome-remote-mcp-servers PR will not be merged
      without a Glama listing to link to. Smithery, mcp.so and PulseMCP were not
      reachable from the coder run, so open those four before relying on them.

## Next

- [x] 2026-12-07: a readable page at /mcp, the URL every directory listing points
      at. It answered 405 Method Not Allowed to anyone who opened it in a browser,
      so the directory submissions would have landed on nothing. Same URL still
      serves the MCP transport to a client that posts JSON. Listing copy and the
      submission steps are prepared in growth/mcp-directories.md; sending them
      needs the owner's logins (see Decisions).
- [x] 2026-12-14: a "Before you start" section in the landing page body listing
      all 10 templates, the 3 guides, the 3 comparison pages and /mcp by name,
      each link tagged `body-link`. The lists are read from the same content
      files the hubs and the sitemap read, so a new page appears here with no
      second edit. Before this, those 17 pages had one footer link each and the
      sitemap; /mcp had neither.
- [x] 2026-12-21: `server.json` at the repo root, so publishing to the official
      MCP registry is three commands instead of a research task. Checked against
      the live schema that day. Fixed three wrong things in
      growth/mcp-directories.md: MdPubs needs no npm package to be listed
      (remote-only servers publish metadata alone), the tool list named 4 of the
      9 tools, and the awesome-mcp-servers PR was aimed at the wrong list —
      hosted servers go to awesome-remote-mcp-servers, which will not merge a PR
      without a Glama listing to link to, so Glama has to come first.
- [ ] Launch kit: Show HN, Product Hunt, Indie Hackers and r/ClaudeAI posts in
      growth/launch.md, one launch per week from 2026-12-08.
- [ ] Proposal templates folder (`<profession> proposal template`), 10 pages,
      once 5 of the 10 contract templates are indexed.
- [ ] Next 10 contract templates from pseo/backlog.csv once 5 of 10 are indexed.
- [ ] A free tool page: "contract generator" that writes a contract from a
      prompt and offers to send it for signature (top-of-funnel for search).

## Rules

- Never invent numbers, customers or quotes, on the site or in posts.
- Every new page: title under 60 chars, description under 155, canonical,
  JSON-LD, a CTA with an Umami event, links to its hub and two siblings.
- One change per PR, so the weekly report can say what moved what.
