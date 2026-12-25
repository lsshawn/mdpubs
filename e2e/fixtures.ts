/**
 * Seed data shared by the e2e database setup (setup-db.ts) and the specs.
 * Everything here is synthetic.
 */
export const PORT = 5198;
export const BASE_URL = `http://localhost:${PORT}`;
export const DB_FILE = new URL('./.tmp/e2e.db', import.meta.url).pathname;
export const DB_URL = `file:${DB_FILE}`;

export const OWNER = {
	id: 'e2e-owner',
	email: 'owner@example.test',
	name: 'Dana Owner',
	// Real session ids are sha256 hex; validateSession refuses any other shape.
	session: '98a90fdb36cb1605cfcfc57f41bad2213e801d475b1c2414d3078d1f0f6a696e'
};
export const MEMBER = {
	id: 'e2e-member',
	email: 'member@example.test',
	name: 'Riley Member',
	session: '2d41226b0a6ba46341b947183658f6f04c4bbc4ce9d4ff60b7c4b7c4be0ddd0e'
};

const body = `
<!-- toc -->
- [Scope of work](#scope-of-work)
- [Timeline](#timeline)
<!-- toc -->

## Scope of work

We will build the onboarding flow and the billing page in the first month. The team ships weekly and you see every build on a preview link before it goes live.

Payment is due within fourteen days of each invoice being issued. Late invoices pause the work until they are settled.

Read the [full terms](https://example.test/terms) before you sign.

![Architecture diagram](/favicon.png)

- Design review with your team
- Build phase
  - Onboarding flow
  - Billing page
- Handover and training

| Phase | Hours | Price |
| --- | --- | --- |
| Design | 40 | $4,000 |
| Build | 120 | $12,000 |
| Handover | 10 | $1,000 |

<video controls width="320" height="180" src="/missing-e2e-video.mp4"></video>

\`\`\`js
const total = phases.reduce((sum, p) => sum + p.price, 0);
console.log(total);
\`\`\`

> Either party may end this agreement with thirty days of written notice.

$$
E = mc^2
$$

<details>
<summary>Fine print</summary>

Prices exclude tax and are quoted in US dollars.

</details>

## Timeline

Work starts on the first Monday after the deposit clears. We expect the whole project to take about ten weeks from start to handover.
`;

/** A page with the author's own HTML in it: a row of figures, then a picture. */
const report = `
## Annual report

Revenue grew in every quarter of the year. The fourth quarter was the strongest on record, and renewals held up through the summer.

<div class="report" style="display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin:16px 0">
<div class="stat" style="padding:16px;border:1px solid #999"><b>$4.2M</b> <span>Revenue</span></div>
<div class="stat" style="padding:16px;border:1px solid #999"><b>1,280</b> <span>Customers</span></div>
<div class="stat" style="padding:16px;border:1px solid #999"><b>97%</b> <span>Renewals</span></div>
</div>

![Revenue chart](/favicon.png)

The board approved the plan for next year at its December meeting.
`;

const page = (frontmatter: string) => `---\ntitle: Proposal\n${frontmatter}---\n${body}`;

/** publicId → the note. Each spec area gets its own note so tests don't share comments.
 * Add new notes at the end: a comments test fails when the notes before it shift.
 */
export const NOTES: Record<string, { content: string; isPrivate?: boolean; ext?: 'md' | 'html' }> =
	{
		'e2e-public': { content: page('mdpubs-comments: public\n') },
		'e2e-live': { content: page('mdpubs-comments: public\nmdpubs-live: true\n') },
		'e2e-elements': { content: page('mdpubs-comments: public\n') },
		'e2e-edit': { content: page('mdpubs-comments: public\n') },
		'e2e-owner': { content: page('mdpubs-comments: public\n') },
		'e2e-mobile': { content: page('mdpubs-comments: public\n') },
		'e2e-users': { content: page('mdpubs-comments: true\n') },
		'e2e-email': { content: page('mdpubs-comments: public\nmdpubs-comments-email: required\n') },
		'e2e-noemail': { content: page('mdpubs-comments: public\nmdpubs-comments-email: off\n') },
		'e2e-off': { content: page('') },
		'e2e-history': { content: page('mdpubs-comments: public\nmdpubs-history: public\n') },
		'e2e-history-only': { content: page('mdpubs-history: public\n') },
		'e2e-report': {
			content: `---\ntitle: Annual report\nmdpubs-comments: public\n---\n${report}`
		},
		// Private, and no comments key: only an embed token opens it and turns comments on.
		'e2e-embed': { content: page(''), isPrivate: true },
		'e2e-private': { content: page('mdpubs-comments: public\n'), isPrivate: true },
		'e2e-gear': { content: page('mdpubs-comments: public\n') },
		// A letter: letterhead plus the medium header, short form.
		'e2e-letter': {
			content: `---
title: Proposal for Acme
description: Onboarding and billing, built in ten weeks
date: 2026-12-03
author: Dana Owner
mdpubs-header: medium
mdpubs-letterhead:
  name: Example Labs Sdn. Bhd.
  logo: /favicon.png
  tagline: Software for growing companies
  lines:
    - Company No. 202101012345
    - hello@example.test
  color: "#0f766e"
---
${body}`
		},
		// The long form, with a logo that must not render and a colour that must not apply.
		'e2e-medium': {
			content: `---
title: What I learned
mdpubs-header:
  style: medium
  author: Riley Member
  byline: Engineer
  cover: /favicon.png
  caption: The cover
  reading-time: false
mdpubs-letterhead:
  name: Unsafe Co
  logo: "javascript:alert(1)"
  color: "red; background: url(https://evil.test/x)"
---
${body}`
		},
		// An interactive HTML pub, and a markdown doc that embeds it next to raw HTML
		// that must not run.
		'e2e-widget': {
			ext: 'html',
			content: `<!doctype html><html><body style="margin:0;font-family:sans-serif">
<div id="out" style="height:900px;background:#eef">waiting</div>
<button id="go" onclick="document.getElementById('out').textContent='clicked'">Go</button>
<script>document.getElementById('out').textContent = 'script ran'; window.__cookie = document.cookie;</script>
</body></html>`
		},
		'e2e-embedder': {
			content: `---
title: Embedding
---

Before the widget.

<!-- mdpubs-embed: e2e-widget -->

<div id="raw" style="color:#0f766e;background:url(https://evil.test/x.png)" onmouseover="window.__pwned=1">styled text</div>

<img src="/favicon.png" onerror="window.__pwned=1">

<script>window.__pwned = 1</script>

&lt;img src=x onerror="window.__pwned=1"&gt;

After the widget.
`
		}
	};
