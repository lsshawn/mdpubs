/**
 * Screenshots and short videos for the /updates pages, recorded from the real
 * app. Skipped unless MEDIA=1:
 *
 *   MEDIA=1 MEDIA_DIR=/tmp/media pnpm exec playwright test e2e/updates-media.spec.ts
 *
 * Videos come out as .webm in MEDIA_DIR; convert to .mp4 with ffmpeg before
 * uploading to the R2 bucket under updates/.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@libsql/client';
import { mkdirSync, renameSync } from 'node:fs';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';
import { readProps } from '../src/lib/records.ts';

test.skip(!process.env.MEDIA, 'Records media for /updates; set MEDIA=1.');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const db = createClient({ url: DB_URL });
const OUT = process.env.MEDIA_DIR || 'e2e/.tmp/media';
mkdirSync(OUT, { recursive: true });
const SIZE = { width: 1280, height: 800 };
const P = 'media-';

// A round dot that follows the mouse, so viewers can see where it goes.
const CURSOR = `
addEventListener('DOMContentLoaded', () => {
	const d = document.createElement('div');
	d.style.cssText = 'position:fixed;z-index:2147483647;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(79,70,229,.35);border:2px solid rgba(79,70,229,.9);pointer-events:none;transition:transform .08s;left:-40px;top:-40px';
	document.body.appendChild(d);
	addEventListener('mousemove', (e) => { d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; }, true);
	addEventListener('mousedown', () => (d.style.transform = 'scale(.7)'), true);
	addEventListener('mouseup', () => (d.style.transform = ''), true);
});`;

const pause = (page: Page, ms = 700) => page.waitForTimeout(ms);

async function clickSlow(page: Page, loc: ReturnType<Page['locator']>) {
	const box = await loc.boundingBox();
	if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
	await pause(page, 250);
	await loc.click();
}

async function typeSlow(page: Page, loc: ReturnType<Page['locator']>, text: string) {
	await clickSlow(page, loc);
	await loc.fill('');
	await loc.pressSequentially(text, { delay: 55 });
}

async function recorder(browser: Browser, name: string, owner = true) {
	const context = await browser.newContext({
		viewport: SIZE,
		recordVideo: { dir: OUT, size: SIZE }
	});
	await context.addInitScript(CURSOR);
	if (owner)
		await context.addCookies([
			{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
		]);
	const page = await context.newPage();
	return {
		context,
		page,
		async save() {
			const video = page.video();
			await context.close();
			if (video) renameSync(await video.path(), `${OUT}/${name}.webm`);
		}
	};
}

async function shot(
	browser: Browser,
	name: string,
	go: (page: Page, ctx: BrowserContext) => Promise<void>,
	viewport = SIZE
) {
	const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
	const page = await context.newPage();
	await go(page, context);
	await page.screenshot({ path: `${OUT}/${name}.png` });
	await context.close();
}

// ------------------------------------------------------------------ seed data

const now = () => Math.floor(Date.now() / 1000);

async function note(
	publicId: string,
	title: string,
	content: string,
	opts: { tags?: string[]; at?: number; user?: string; version?: number } = {}
) {
	const at = opts.at ?? now();
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values (?, ?, ?, ?, 'md', ?, ?, ?, ?, 1)`,
		args: [publicId, opts.user ?? OWNER.id, title, content, opts.version ?? 1, at, at, JSON.stringify(opts.tags ?? [])]
	});
	await db.execute({
		sql: `insert into note_versions (note_id, version, title, content, user_id, created_at)
		      select id, ?, ?, ?, ?, ? from notes where public_id = ?`,
		args: [opts.version ?? 1, title, content, opts.user ?? OWNER.id, at, publicId]
	});
	for (const p of readProps(content))
		await db.execute({
			sql: `insert into note_props (note_id, key, value, norm) select id, ?, ?, ? from notes where public_id = ?`,
			args: [p.key, p.value, p.value.toLowerCase(), publicId]
		});
}

async function cleanup() {
	const mine = `select id from notes where public_id like '${P}%' or (user_id = '${OWNER.id}' and title like '%: your numbers')`;
	for (const [t, c] of [
		['note_props', 'note_id'],
		['note_suggestions', 'note_id'],
		['note_links', 'from_note_id'],
		['note_pins', 'note_id'],
		['form_invites', 'note_id'],
		['form_responses', 'note_id'],
		['note_versions', 'note_id']
	])
		await db.execute(`delete from ${t} where ${c} in (${mine})`);
	await db.execute(`delete from notes where id in (${mine})`);
}

test.beforeAll(cleanup);

const ESG = `---
title: FY2026 sustainability data
mdpubs-sheet: true
mdpubs-sheet-key: Code
---

Each owner fills their rows every month.

## Environment

| Code | Metric | Unit | Owner | Jan | Feb | Mar | Total |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| C4(a) | Total energy consumption | MWh | ${MEMBER.email} | 120 | 118 |  | =SUM(E2:G2) |
| C9(a) | Total water used | ML | ${MEMBER.email} | 3.2 | 3.1 |  | =SUM(E3:G3) |
| C11(a) | Scope 1 emissions | tCO2e | facilities@northwind.example | 40 | 41 |  | =SUM(E4:G4) |
| C11(b) | Scope 2 emissions | tCO2e | facilities@northwind.example | 85 | 83 |  | =SUM(E5:G5) |
| C12(a) | Waste to landfill | t | ops@northwind.example | 12 | 11.5 |  | =SUM(E6:G6) |

## Social

| Code | Metric | Unit | Owner | Jan | Feb | Mar |
| --- | --- | --- | --- | ---: | ---: | ---: |
| C5(a) | Work-related fatalities | count | hr@northwind.example | 0 | 0 |  |
| C6(a) | Training hours | hours | hr@northwind.example | 320 | 410 |  |
`;

const FORM = `---
title: Monthly supplier check-in
mdpubs-form: true
mdpubs-form-email: required
mdpubs-form-submit: Send my answers
---

Five quick questions about last month. It takes two minutes.

## What's your company called? {#company}
type: text
required: true

## Which sites does this cover? {#sites}
type: choice
multiple: true

- Kuala Lumpur
- Penang
- Johor Bahru

## Do you meter your energy use? {#metered}
type: yesno

## Energy use last month {#energy}
type: grid
show-if: metered = yes
rows: Electricity, Diesel
columns:
- Amount: number
- Unit: select(kWh, MWh, L)
import: true

## How easy was this form? {#ease}
type: rating
max: 5
`;

const card = (title: string, f: string) => `---\ntitle: ${title}\ntags: [task]\n${f}---\n\n${title}.\n`;

// ------------------------------------------------------------------ recordings

test('form: one question at a time', async ({ browser }) => {
	await note(`${P}form`, 'Monthly supplier check-in', FORM);
	const r = await recorder(browser, '2026-12-23-form', false);
	const { page } = r;
	await page.goto(`/f/${P}form`);
	await page.waitForLoadState('networkidle');
	await pause(page, 1500);
	await clickSlow(page, page.getByRole('button', { name: 'Start' }));
	await typeSlow(page, page.getByLabel('Your email'), 'mei@lingtextiles.example');
	await pause(page, 300);
	await page.keyboard.press('Enter');
	await typeSlow(page, page.getByLabel("What's your company called?"), 'Ling Textiles Sdn Bhd');
	await pause(page, 300);
	await page.keyboard.press('Enter');
	await pause(page, 900);
	await page.keyboard.press('a');
	await pause(page, 400);
	await page.keyboard.press('b');
	await pause(page, 600);
	await clickSlow(page, page.getByRole('button', { name: /^OK/ }));
	await pause(page, 900);
	await page.keyboard.press('y');
	await pause(page, 1200);
	await typeSlow(page, page.getByLabel('Electricity Amount'), '42,500');
	await page.getByLabel('Electricity Unit').selectOption('kWh');
	await pause(page, 400);
	await typeSlow(page, page.getByLabel('Diesel Amount'), '1,200');
	await page.getByLabel('Diesel Unit').selectOption('L');
	await pause(page, 700);
	await clickSlow(page, page.getByRole('button', { name: /^OK/ }));
	await pause(page, 1000);
	await page.keyboard.press('5');
	await pause(page, 1000);
	const send = page.getByRole('button', { name: 'Send my answers' });
	if (await send.isVisible()) await clickSlow(page, send);
	await expect(page.getByRole('heading', { name: /Thanks/ })).toBeVisible();
	await pause(page, 2500);
	await r.save();
});

test('form inbox screenshot', async ({ browser, request }) => {
	for (const [email, company, ease] of [
		['ana@harbourfoods.example', 'Harbour Foods', 4],
		['raj@kpack.example', 'K-Pack Industries', 5],
		['siti@greenlog.example', 'GreenLog Transport', 3]
	] as const)
		await request.post(`/f/${P}form/submit`, {
			data: {
				email,
				answers: {
					company,
					sites: ['Penang'],
					metered: true,
					energy: [
						{ _row: 'Electricity', Amount: 30000 + ease * 1000, Unit: 'kWh' },
						{ _row: 'Diesel', Amount: 800, Unit: 'L' }
					],
					ease
				}
			}
		});
	await shot(browser, '2026-12-23-form-inbox', async (page) => {
		await page.goto(`/notes/${P}form/responses`);
		await page.waitForLoadState('networkidle');
		await page.getByRole('table', { name: 'Responses list' }).getByRole('link').nth(1).click();
		await expect(page.getByRole('complementary', { name: 'Response' })).toBeVisible();
		await pause(page, 500);
	});
});

test('collect: a sheet asks its owners with a form', async ({ browser }) => {
	await note(`${P}esg`, 'FY2026 sustainability data', ESG);
	// The owner: from the sheet, make the form and send it.
	const a = await recorder(browser, 'collect-1');
	await a.page.goto(`/notes/${P}esg/sheet?period=Mar`);
	await a.page.waitForLoadState('networkidle');
	await pause(a.page, 2000);
	await clickSlow(a.page, a.page.getByRole('button', { name: 'Ask people with a form' }));
	const dialog = a.page.getByRole('dialog', { name: 'Invite people' });
	await expect(dialog).toBeVisible();
	await pause(a.page, 1500);
	await clickSlow(a.page, dialog.getByRole('button', { name: 'Send invites' }));
	await expect(a.page.getByRole('status')).toContainText(/Sent \d+ invite/);
	await pause(a.page, 1500);
	const formId = a.page.url().split('/notes/')[1].split('/')[0];
	await a.save();

	// One owner opens their invite and fills only their rows.
	const tok = await db.execute({
		sql: `select i.token from form_invites i join notes n on n.id = i.note_id where n.public_id = ? and i.email = ?`,
		args: [formId, MEMBER.email]
	});
	const b = await recorder(browser, 'collect-2', false);
	await b.page.goto(`/f/${formId}?invite=${tok.rows[0].token}`);
	await b.page.waitForLoadState('networkidle');
	await pause(b.page, 1200);
	await clickSlow(b.page, b.page.getByRole('button', { name: 'Start' }));
	await pause(b.page, 1500);
	await typeSlow(b.page, b.page.getByLabel('C4(a) · Total energy consumption · MWh Mar'), '121');
	await typeSlow(b.page, b.page.getByLabel('C9(a) · Total water used · ML Mar'), '3.0');
	await pause(b.page, 800);
	await clickSlow(b.page, b.page.getByRole('button', { name: /^(Submit|Send)$/ }));
	await expect(b.page.getByRole('heading', { name: /Thanks/ })).toBeVisible();
	await pause(b.page, 1200);
	await b.save();

	// Back on the sheet: their numbers are in, and the total moved.
	const c = await recorder(browser, 'collect-3');
	await c.page.goto(`/notes/${P}esg/sheet?period=Mar`);
	await c.page.waitForLoadState('networkidle');
	await pause(c.page, 800);
	await c.page.mouse.move(640, 300, { steps: 20 });
	await pause(c.page, 2500);
	await c.save();
});

test('sheet screenshot', async ({ browser }) => {
	await shot(browser, '2026-12-23-sheet', async (page) => {
		await page.goto(`/notes/${P}esg/sheet?period=Mar`);
		await page.waitForLoadState('networkidle');
		await page.getByRole('grid').getByRole('gridcell', { name: /^H2\b/ }).click();
		await pause(page, 400);
	}, { width: 1680, height: 900 });
});

test('board: drag cards, add one, see the table', async ({ browser }) => {
	await note(
		`${P}board`,
		'Q1 launch board',
		`---\ntitle: Q1 launch board\nmdpubs-view: board\nmdpubs-view-from: tag:task\nmdpubs-view-group: status\nmdpubs-view-columns: [Todo, Doing, Review, Done]\nmdpubs-view-fields: [assignee, due]\n---\n\nEverything for the Q1 launch.\n`
	);
	const cards: [string, string][] = [
		['Pricing page copy', 'status: Doing\nassignee: ana\ndue: 2027-01-08\n'],
		['Onboarding emails', 'status: Todo\nassignee: raj\ndue: 2027-01-12\n'],
		['Fix login redirect', 'status: Review\nassignee: mei\n'],
		['Customer interviews', 'status: Done\nassignee: ana\n'],
		['Launch checklist', 'status: Todo\nassignee: siti\ndue: 2027-01-20\n'],
		['Changelog post', 'status: Todo\n']
	];
	let i = 0;
	for (const [t, f] of cards) await note(`${P}card-${i}`, t, card(t, f), { tags: ['task'], at: now() - i++ });

	const r = await recorder(browser, '2026-12-23-board');
	const { page } = r;
	await page.goto(`/notes/${P}board/board`);
	await page.waitForLoadState('networkidle');
	await pause(page, 1800);
	const col = (n: string) => page.getByRole('region', { name: n, exact: true });
	const drag = async (title: string, to: string) => {
		const from = page.getByRole('listitem', { name: title });
		const a = (await from.boundingBox())!;
		const b = (await col(to).boundingBox())!;
		await page.mouse.move(a.x + a.width / 2, a.y + 20, { steps: 15 });
		await from.dragTo(col(to), { targetPosition: { x: b.width / 2, y: 80 } });
		await pause(page, 1200);
	};
	await drag('Onboarding emails', 'Doing');
	await drag('Fix login redirect', 'Done');
	await typeSlow(page, page.getByLabel('Add a card to Todo'), 'Press kit');
	await page.keyboard.press('Enter');
	await pause(page, 1500);
	await clickSlow(page, page.getByRole('tab', { name: 'Table' }));
	await pause(page, 1200);
	await typeSlow(page, page.getByLabel('assignee of Changelog post'), 'mei');
	await page.keyboard.press('Tab');
	await pause(page, 2000);
	await r.save();
});

test('notes page and sidebar screenshots', async ({ browser }) => {
	const docs: [string, string, string[]][] = [
		['Northwind proposal: website rebuild', 'Scope, timeline and price for the rebuild.', ['proposal']],
		['Q1 OKRs', 'What we want by March.', ['planning']],
		['Supplier onboarding guide', 'How we bring on a new supplier.', ['ops']],
		['Board meeting notes, December', 'Decisions and follow-ups.', ['meetings']],
		['Pricing experiments', 'What we tried and what moved.', ['planning']]
	];
	let i = 0;
	for (const [t, body, tags] of docs)
		await note(`${P}doc-${i}`, t, `---\ntitle: "${t}"\ntags: [${tags.join(', ')}]\n---\n\n${body}\n`, {
			tags,
			at: now() - 100 - i++ * 3600
		});
	await note(
		`${P}kickoff`,
		'Rebuild kickoff agenda',
		`---\ntitle: Rebuild kickoff agenda\n---\n\nRead [the proposal](/${P}doc-0) first.\n`
	);
	await db.execute(
		`insert into note_links (from_note_id, to_public_id) select id, '${P}doc-0' from notes where public_id = '${P}kickoff'`
	);
	for (const id of [`${P}doc-1`, `${P}board`])
		await db.execute(
			`insert into note_pins (user_id, note_id, created_at) select '${OWNER.id}', id, ${now()} from notes where public_id = '${id}'`
		);

	await shot(browser, '2026-12-23-notes-page', async (page) => {
		await page.goto('/notes');
		await page.waitForLoadState('networkidle');
		await page.keyboard.press('Control+k');
		await page.keyboard.type('q1');
		await pause(page, 600);
	});
	await shot(browser, '2026-12-23-sidebar', async (page) => {
		await page.goto(`/notes/${P}doc-0/edit`);
		await page.waitForLoadState('networkidle');
		await expect(page.getByRole('navigation', { name: 'Linked from' })).toBeVisible();
		await pause(page, 400);
	});
});

test('linked values: a report follows the sheet and suggests its prose', async ({ browser }) => {
	await note(
		`${P}report`,
		'FY2026 board report',
		`---\ntitle: FY2026 board report\nmdpubs-rewrite: Plain words, one sentence per number.\n---\n\n## Energy\n\nWe used [371](/${P}esg#Environment/C4(a)/Total) MWh so far this year. That 359 MWh puts us on track for the 1,500 MWh cap.\n\n<!-- mdpubs:from /${P}esg#Environment rows=C4(a),C9(a) cols=Jan,Feb,Mar,Total -->\n| Code | Jan | Feb | Mar | Total |\n| --- | ---: | ---: | ---: | ---: |\n| C4(a) | 120 | 118 | 133 | 371 |\n| C9(a) | 3.2 | 3.1 | 3 | 9.3 |\n<!-- /mdpubs:from -->\n`
	);
	const now = Math.floor(Date.now() / 1000);
	await db.execute({
		sql: `insert into note_suggestions (id, note_id, source_public_id, old_text, new_text, reason, via, swaps, created_at, status)
		      select 'sug_media', id, ?, ?, ?, ?, 'ai', '[]', ?, 'open' from notes where public_id = ?`,
		args: [
			`${P}esg`,
			`We used [371](/${P}esg#Environment/C4(a)/Total) MWh so far this year. That 359 MWh puts us on track for the 1,500 MWh cap.`,
			`We used [371](/${P}esg#Environment/C4(a)/Total) MWh so far this year, still on track for the 1,500 MWh cap.`,
			'Environment/C4(a)/Total in "FY2026 sustainability data" went from 359 to 371.',
			now,
			`${P}report`
		]
	});
	await shot(browser, '2026-12-23-linked', async (page) => {
		await page.goto(`/notes/${P}report/edit`);
		await page.waitForLoadState('networkidle');
		await expect(page.getByRole('region', { name: 'Suggested updates' })).toBeVisible();
		await pause(page, 400);
	});
});

test.afterAll(cleanup);
