/**
 * Hill charts and calendars on a view, internal sections that only the
 * company sees, and the Inbox.
 *
 * Notes are made through MCP so their indexes (note_props) are written the
 * way a real save writes them.
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { createClient } from '@libsql/client';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const asOwner = { authorization: `Bearer ${OWNER.session}` };
const ORG = { id: 'e2e-vi-org', slug: 'e2e-vico', name: 'View Co' };
const MARK = 'e2e-vi';
const TAG = 'e2e-vi-task';

async function cleanup() {
	const mine = `select id from notes where title like '${MARK}%' or org_id = '${ORG.id}'`;
	for (const [t, c] of [
		['note_suggestions', 'note_id'],
		['note_props', 'note_id'],
		['note_links', 'from_note_id'],
		['note_pins', 'note_id'],
		['note_versions', 'note_id']
	])
		await db.execute(`delete from ${t} where ${c} in (${mine})`);
	await db.execute(`delete from notes where id in (${mine})`);
	await db.execute(`delete from org_members where org_id = '${ORG.id}'`);
	await db.execute(`delete from organizations where id = '${ORG.id}'`);
}

test.beforeEach(async ({ context }) => {
	await cleanup();
	await db.execute({
		sql: `insert into organizations (id, slug, name) values (?, ?, ?)`,
		args: [ORG.id, ORG.slug, ORG.name]
	});
	await db.execute({
		sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, 'owner')`,
		args: [`${ORG.id}-owner`, ORG.id, OWNER.id]
	});
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
});
test.afterAll(cleanup);

async function mcp(request: APIRequestContext, name: string, args: Record<string, unknown>) {
	const res = await request.post('/mcp', {
		headers: asOwner,
		data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
	});
	expect(res.status()).toBe(200);
	const out = (await res.json()).result;
	return { text: out.content[0].text as string, isError: !!out.isError };
}

async function publish(request: APIRequestContext, title: string, body: string, front = '') {
	const out = await mcp(request, 'publish_document', {
		title,
		markdown: `---\ntitle: ${title}\n${front}---\n\n${body}\n`
	});
	expect(out.isError, out.text).toBe(false);
	return out.text.match(/id: (\S+)/)![1];
}

const content = async (publicId: string) =>
	String(
		(await db.execute({ sql: 'select content from notes where public_id = ?', args: [publicId] }))
			.rows[0].content
	);

/** Today and other days in this browser's zone, as the page computes them. */
async function days(page: Page) {
	return page.evaluate(() => {
		const key = (d: Date) =>
			`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
		const now = new Date();
		const at = (n: number) => key(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
		// Two days in this month, so both sit in the month grid.
		const first = new Date(now.getFullYear(), now.getMonth(), 3);
		const second = new Date(now.getFullYear(), now.getMonth(), 17);
		return { today: at(0), past: at(-40), a: key(first), b: key(second) };
	});
}

async function board(request: APIRequestContext) {
	return publish(
		request,
		`${MARK} sprint`,
		'Our sprint.',
		`mdpubs-view: board\nmdpubs-view-from: tag:${TAG}\nmdpubs-view-columns: [Todo, Doing, Done]\n`
	);
}

test('hill chart: arrow keys move a card, and a card goes on the hill', async ({
	page,
	request
}) => {
	const view = await board(request);
	const search = await publish(
		request,
		`${MARK} search`,
		'Build search.',
		`tags: [${TAG}]\nstatus: Doing\nhill: 30\n`
	);
	const billing = await publish(
		request,
		`${MARK} billing`,
		'Billing.',
		`tags: [${TAG}]\nstatus: Todo\n`
	);

	await page.goto(`/notes/${view}/board?view=hill`);
	await expect(page.getByRole('tab', { name: 'Hill' })).toHaveAttribute('aria-selected', 'true');
	const dot = page.getByRole('slider', { name: `${MARK} search` });
	await expect(dot).toHaveAttribute('aria-valuenow', '30');
	await page.waitForLoadState('networkidle');
	await dot.focus();
	await page.keyboard.press('ArrowRight');
	await expect(dot).toHaveAttribute('aria-valuenow', '35');
	await expect.poll(() => content(search)).toMatch(/^hill: 35$/m);
	await page.keyboard.press('Shift+ArrowRight');
	await expect.poll(() => content(search)).toMatch(/^hill: 45$/m);

	await page.getByRole('button', { name: `Put ${MARK} billing on the hill` }).click();
	await expect(page.getByRole('slider', { name: `${MARK} billing` })).toHaveAttribute(
		'aria-valuenow',
		'0'
	);
	await expect.poll(() => content(billing)).toMatch(/^hill: 0$/m);
	await page.screenshot({ path: 'e2e/.tmp/results/hill.png' });
});

test('calendar: cards by due date, drag to move, agenda shows overdue', async ({
	page,
	request
}) => {
	await page.goto('/notes');
	const d = await days(page);
	const view = await board(request);
	const launch = await publish(
		request,
		`${MARK} launch`,
		'Launch.',
		`tags: [${TAG}]\nstatus: Todo\ndue: ${d.a}\n`
	);
	await publish(
		request,
		`${MARK} late`,
		'Late.',
		`tags: [${TAG}]\nstatus: Doing\ndue: ${d.past}\n`
	);
	const nodate = await publish(request, `${MARK} someday`, 'Someday.', `tags: [${TAG}]\n`);

	await page.goto(`/notes/${view}/board?view=calendar`);
	await page.waitForLoadState('networkidle');
	const cellA = page.locator(`[data-day="${d.a}"]`);
	const cellB = page.locator(`[data-day="${d.b}"]`);
	const chip = cellA.getByRole('link', { name: `${MARK} launch` });
	await expect(chip).toBeVisible();
	await chip.dragTo(cellB);
	await expect(cellB.getByRole('link', { name: `${MARK} launch` })).toBeVisible();
	await expect.poll(() => content(launch)).toMatch(new RegExp(`^due: ${d.b}$`, 'm'));

	// A note without a date gets one from the list under the grid.
	await page.getByText('1 note has no due').click();
	await page.getByLabel(`due of ${MARK} someday`).fill(d.a);
	await expect.poll(() => content(nodate)).toMatch(new RegExp(`^due: ${d.a}$`, 'm'));
	await page.screenshot({ path: 'e2e/.tmp/results/calendar.png', fullPage: true });

	// The month and mode live in the URL; the agenda puts overdue work on top.
	await page.getByRole('button', { name: 'Agenda' }).click();
	await expect(page).toHaveURL(/cal=agenda/);
	const overdue = page.getByRole('region', { name: 'Overdue' });
	await expect(overdue.getByRole('link', { name: new RegExp(`${MARK} late`) })).toBeVisible();
	await page.getByRole('button', { name: 'Next' }).click();
	await expect(page).toHaveURL(/date=\d{4}-\d{2}-\d{2}/);
});

const PROPOSAL = [
	'The price is RM40,000.',
	'',
	'<!-- mdpubs-internal -->',
	'Our cost is RM24,000, a 40% margin.',
	'<!-- /mdpubs-internal -->',
	'',
	'Payment is due in 14 days.'
].join('\n');

test('internal sections: the company sees them marked, nobody else gets them', async ({
	page,
	browser,
	request
}) => {
	const id = await publish(request, `${MARK} proposal`, PROPOSAL, `mdpubs-company: ${ORG.slug}\n`);
	// A second save, so the history has a diff that touches the section.
	await mcp(request, 'publish_document', {
		id,
		title: `${MARK} proposal`,
		markdown: `---\ntitle: ${MARK} proposal\nmdpubs-company: ${ORG.slug}\n---\n\n${PROPOSAL.replace('RM24,000', 'RM25,000')}\n`
	});

	// The author: marked as internal, on the page and in the editor.
	await page.goto(`/${id}`);
	const box = page.locator('.mdpubs-internal');
	await expect(box).toContainText('RM25,000');
	await page.goto(`/notes/${id}/edit`);
	await expect(page.locator('.mdpubs-internal').first()).toContainText('RM25,000');

	// The public: not on the page, in the API's markdown, html or history.
	const visitor = await browser.newContext();
	const anon = await visitor.newPage();
	await anon.goto(`/${id}`);
	await expect(anon.getByText('The price is RM40,000.')).toBeVisible();
	await expect(anon.getByText('Payment is due in 14 days.')).toBeVisible();
	expect(await anon.content()).not.toMatch(/RM2[45],000/);
	await expect(anon.locator('.mdpubs-internal')).toHaveCount(0);
	for (const path of [
		`/api/notes/${id}?parse=markdown`,
		`/api/notes/${id}`,
		`/api/notes/${id}/versions?diffs=true`,
		`/api/notes/${id}/versions`,
		`/api/notes/${id}/diff?from=1&to=2`
	]) {
		const body = await (await visitor.request.get(path)).text();
		expect(body, path).not.toMatch(/RM2[45],000|margin/);
	}
	await visitor.close();

	// Logged in, but not in the company: same as the public.
	const outsider = await browser.newContext();
	await outsider.addCookies([
		{ name: 'auth-session', value: MEMBER.session, domain: 'localhost', path: '/' }
	]);
	const other = await outsider.newPage();
	await other.goto(`/${id}`);
	await expect(other.getByText('The price is RM40,000.')).toBeVisible();
	expect(await other.content()).not.toMatch(/RM2[45],000/);
	await other.goto(`/notes/${id}/edit`);
	expect(await other.content()).not.toMatch(/RM2[45],000/);

	// Once they join the company, they see it.
	await db.execute({
		sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, 'member')`,
		args: [`${ORG.id}-member`, ORG.id, MEMBER.id]
	});
	await other.goto(`/${id}`);
	await expect(other.locator('.mdpubs-internal')).toContainText('RM25,000');
	await outsider.close();
});

test('Inbox: cards, comments and suggestions waiting for me, with a count', async ({
	page,
	request
}) => {
	await page.goto('/notes');
	const d = await days(page);
	await publish(
		request,
		`${MARK} invoice run`,
		'Send the invoices.',
		`tags: [${TAG}]\nstatus: Doing\nassignee: ${OWNER.email}\ndue: ${d.past}\n`
	);
	await publish(request, `${MARK} closed card`, 'Old.', `status: Done\nassignee: ${OWNER.email}\n`);
	const report = await publish(request, `${MARK} report`, 'Revenue was 120 this month.');
	const [row] = (
		await db.execute({ sql: 'select id from notes where public_id = ?', args: [report] })
	).rows;
	await db.execute({
		sql: `insert into note_suggestions (id, note_id, source_public_id, old_text, new_text, reason, via, created_at)
		      values (?, ?, ?, ?, ?, ?, 'plain', ?)`,
		args: [
			'sug_e2evi1',
			row.id,
			report,
			'Revenue was 120 this month.',
			'Revenue was 130 this month.',
			'Revenue changed from 120 to 130 in the sheet.',
			Math.floor(Date.now() / 1000)
		]
	});

	await page.goto('/notes');
	const nav = page.getByRole('navigation', { name: 'Main' });
	const link = nav.getByRole('link', { name: /Inbox/ });
	await expect(link.getByLabel('2 waiting')).toBeVisible();
	await link.click();
	await expect(page).toHaveURL(/\/inbox/);
	await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();

	const cards = page.getByRole('region', { name: 'Assigned to you' });
	await expect(cards.getByRole('link', { name: new RegExp(`${MARK} invoice run`) })).toContainText(
		'Overdue'
	);
	await expect(cards).not.toContainText('closed card');

	const sug = page.getByRole('region', { name: 'Suggested updates' });
	await expect(sug).toContainText('Revenue was 130 this month.');
	await page.screenshot({ path: 'e2e/.tmp/results/inbox.png', fullPage: true });
	await sug.getByRole('button', { name: 'Accept' }).click();
	await expect(sug).toHaveCount(0);
	await expect.poll(() => content(report)).toContain('Revenue was 130 this month.');
	await expect(link.getByLabel('1 waiting')).toBeVisible();
});

test('internal sections stay out of the company page and out of company blocks', async ({
	page,
	browser,
	request
}) => {
	await db.execute(`delete from org_blocks where org_id = '${ORG.id}'`);
	await db.execute({
		sql: `insert into org_blocks (id, org_id, name, content) values ('blk-e2evi', ?, 'pricing', ?)`,
		args: [
			ORG.id,
			'Price RM40,000.\n\n<!-- mdpubs-internal -->\nBLOCKSECRET cost RM24,000\n<!-- /mdpubs-internal -->'
		]
	});
	const first = await publish(
		request,
		`${MARK} internal first`,
		'<!-- mdpubs-internal -->\nSECRETCOST margin\n<!-- /mdpubs-internal -->\n\nThe price is RM40,000.',
		`mdpubs-company: ${ORG.slug}\n`
	);
	const withBlock = await publish(
		request,
		`${MARK} with block`,
		'Intro.\n\n<!-- mdpubs-block: pricing -->\n\nEnd.',
		`mdpubs-company: ${ORG.slug}\n`
	);

	const visitor = await browser.newContext();
	const anon = await visitor.newPage();
	await anon.goto(`/o/${ORG.slug}`);
	await expect(anon.getByText(`${MARK} internal first`)).toBeVisible();
	await expect(anon.getByText('The price is RM40,000.')).toBeVisible();
	expect(await anon.content()).not.toContain('SECRETCOST');

	await anon.goto(`/${withBlock}`);
	await expect(anon.getByText('Price RM40,000.')).toBeVisible();
	expect(await anon.content()).not.toContain('BLOCKSECRET');
	const api = await (await visitor.request.get(`/api/notes/${withBlock}?parse=markdown`)).text();
	expect(api).not.toContain('BLOCKSECRET');
	expect(await (await visitor.request.get(`/api/notes/${first}/raw`)).text()).not.toContain(
		'SECRETCOST'
	);
	await visitor.close();

	// The company still sees the block's internal part, marked.
	await page.goto(`/${withBlock}`);
	await expect(page.locator('.mdpubs-internal')).toContainText('BLOCKSECRET');
	await db.execute(`delete from org_blocks where org_id = '${ORG.id}'`);
});

test('hill chart: a held arrow key saves where the dot stops', async ({ page, request }) => {
	const view = await board(request);
	const card = await publish(
		request,
		`${MARK} held`,
		'x',
		`tags: [${TAG}]\nstatus: Doing\nhill: 30\n`
	);
	await page.goto(`/notes/${view}/board?view=hill`);
	await page.waitForLoadState('networkidle');
	const dot = page.getByRole('slider', { name: `${MARK} held` });
	await dot.focus();
	// Like a held key: presses with no gap between them.
	for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
	await expect(dot).toHaveAttribute('aria-valuenow', '80');
	await expect.poll(() => content(card)).toMatch(/^hill: 80$/m);
	await page.waitForTimeout(800);
	await expect(dot).toHaveAttribute('aria-valuenow', '80');
});
