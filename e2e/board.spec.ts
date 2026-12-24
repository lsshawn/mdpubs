/**
 * Boards and tables: a view note lists other notes by tag, grouped by a
 * frontmatter field. Moving a card rewrites that one line of its note.
 *
 * Cards are seeded straight into the database with their note_props rows,
 * the same rows a save writes (src/lib/server/props-sync.ts).
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { createClient } from '@libsql/client';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';
import { readProps } from '../src/lib/records.ts';

const db = createClient({ url: DB_URL });
const BOARD = 'e2e-board';
const TAG = 'e2e-task';
const asOwner = { authorization: `Bearer ${OWNER.session}` };

const card = (title: string, extra: string) =>
	`---\ntitle: ${title}\ntags: [${TAG}]\n${extra}---\n\nDetails for ${title}.\n`;

const CARDS: Record<string, string> = {
	'e2e-card-login': card('Fix login bug', 'status: Doing\nassignee: ana\n'),
	'e2e-card-docs': card('Write the docs', 'status: Todo\n'),
	'e2e-card-ship': card('Ship v2', 'status: Done\nassignee: ben\n'),
	'e2e-card-idea': card('Try dark mode', '')
};

const BOARD_NOTE = `---
title: Sprint board
mdpubs-view: board
mdpubs-view-from: tag:${TAG}
mdpubs-view-group: status
mdpubs-view-columns: [Todo, Doing, Done]
mdpubs-view-fields: [assignee]
---

Our sprint.
`;

const ids = () => [BOARD, ...Object.keys(CARDS)].map((i) => `'${i}'`).join(',');

async function cleanup() {
	const mine = `select id from notes where public_id in (${ids()}) or (user_id = '${OWNER.id}' and (title in ('Team board', 'Add search') or tags like '%${TAG}%'))`;
	for (const t of ['note_props', 'note_versions'])
		await db.execute(`delete from ${t} where note_id in (${mine})`);
	await db.execute(`delete from notes where id in (${mine})`);
}

test.beforeEach(async ({ context }) => {
	await cleanup();
	const now = Math.floor(Date.now() / 1000);
	let n = 0;
	for (const [publicId, content] of Object.entries({ [BOARD]: BOARD_NOTE, ...CARDS })) {
		const title = content.match(/title: (.+)/)![1];
		const tags = publicId === BOARD ? [] : [TAG];
		await db.execute({
			sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
			      values (?, ?, ?, ?, 'md', 1, ?, ?, ?, 1)`,
			args: [publicId, OWNER.id, title, content, now - n, now - n++, JSON.stringify(tags)]
		});
		for (const p of readProps(content))
			await db.execute({
				sql: `insert into note_props (note_id, key, value, norm) select id, ?, ?, ? from notes where public_id = ?`,
				args: [p.key, p.value, p.value.toLowerCase(), publicId]
			});
	}
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
});
test.afterAll(cleanup);

async function content(publicId: string) {
	const r = await db.execute({
		sql: `select content, version from notes where public_id = ?`,
		args: [publicId]
	});
	return { text: String(r.rows[0].content), version: Number(r.rows[0].version) };
}

async function open(page: Page, query = '') {
	await page.goto(`/notes/${BOARD}/board${query}`);
	await page.waitForLoadState('networkidle');
}

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

async function mcp(request: APIRequestContext, name: string, args: Record<string, unknown>) {
	const res = await request.post('/mcp', {
		headers: asOwner,
		data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
	});
	expect(res.status()).toBe(200);
	const out = (await res.json()).result;
	return { text: out.content[0].text as string, isError: !!out.isError };
}

test('the board groups tagged notes by status, in the order the board gives', async ({ page }) => {
	await open(page);
	await expect(page.getByRole('heading', { name: 'Sprint board' })).toBeVisible();
	const names = await page
		.getByRole('region')
		.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
	expect(names).toEqual(['Todo', 'Doing', 'Done', 'No status']);
	await expect(column(page, 'Doing').getByRole('listitem')).toHaveCount(1);
	const login = column(page, 'Doing').getByRole('listitem', { name: 'Fix login bug' });
	await expect(login).toContainText('assignee');
	await expect(login).toContainText('ana');
	await expect(column(page, 'No status')).toContainText('Try dark mode');
	// The board note itself is not a card.
	await expect(page.getByRole('listitem', { name: 'Sprint board' })).toHaveCount(0);
});

test('moving a card rewrites only its status line', async ({ page }) => {
	await open(page);
	const before = await content('e2e-card-login');
	await page.getByLabel('Move Fix login bug').selectOption('Done');
	await expect(column(page, 'Done').getByRole('listitem', { name: 'Fix login bug' })).toBeVisible();
	await expect
		.poll(async () => (await content('e2e-card-login')).text)
		.toBe(before.text.replace('status: Doing', 'status: Done'));
	expect((await content('e2e-card-login')).version).toBe(before.version + 1);

	// The index follows, so the board still has it in Done after a reload.
	await page.reload();
	await expect(column(page, 'Done').getByRole('listitem', { name: 'Fix login bug' })).toBeVisible();
	await expect(column(page, 'Doing').getByRole('listitem')).toHaveCount(0);
});

test('a card can be dragged to another column', async ({ page }) => {
	await open(page);
	await column(page, 'Todo')
		.getByRole('listitem', { name: 'Write the docs' })
		.dragTo(column(page, 'Doing'));
	await expect(
		column(page, 'Doing').getByRole('listitem', { name: 'Write the docs' })
	).toBeVisible();
	await expect.poll(async () => (await content('e2e-card-docs')).text).toContain('status: Doing');
	// A card with no status gets one when it's moved.
	await column(page, 'No status')
		.getByRole('listitem', { name: 'Try dark mode' })
		.dragTo(column(page, 'Todo'));
	await expect
		.poll(async () => (await content('e2e-card-idea')).text)
		.toContain('tags: [e2e-task]\nstatus: Todo\n---');
});

test('a card added to a column is a new tagged note with that status', async ({ page }) => {
	await open(page);
	await page.getByLabel('Add a card to Doing').fill('Add search');
	await page.getByLabel('Add a card to Doing').press('Enter');
	await expect(column(page, 'Doing').getByRole('listitem', { name: 'Add search' })).toBeVisible();
	const r = await db.execute(
		`select content, tags from notes where user_id = '${OWNER.id}' and title = 'Add search'`
	);
	expect(String(r.rows[0].content)).toContain(`tags: [${TAG}]\nstatus: Doing`);
	expect(JSON.parse(String(r.rows[0].tags))).toEqual([TAG]);
});

test('the table view edits fields in place', async ({ page }) => {
	await open(page, '?view=table');
	await expect(page.getByRole('tab', { name: 'Table' })).toHaveAttribute('aria-selected', 'true');
	const table = page.getByRole('table', { name: 'Notes in this view' });
	await expect(table.getByRole('row')).toHaveCount(5);
	await table.getByLabel('assignee of Write the docs').fill('cat');
	await table.getByLabel('assignee of Write the docs').press('Tab');
	await expect
		.poll(async () => (await content('e2e-card-docs')).text)
		.toContain('status: Todo\nassignee: cat\n---');
	await table.getByLabel('status of Ship v2').selectOption('Todo');
	await expect.poll(async () => (await content('e2e-card-ship')).text).toContain('status: Todo');
});

test('a change from somewhere else shows up without a reload', async ({ page, request }) => {
	await open(page);
	const out = await mcp(request, 'set_note_field', {
		id: 'e2e-card-docs',
		field: 'status',
		value: 'Done'
	});
	expect(out.text).toContain('Saved Write the docs');
	await expect(column(page, 'Done').getByRole('listitem', { name: 'Write the docs' })).toBeVisible({
		timeout: 10_000
	});
});

test('MCP finds notes by tag and field', async ({ request }) => {
	const out = await mcp(request, 'query_notes', { tag: TAG, where: { status: 'doing' } });
	const notes = JSON.parse(out.text);
	expect(notes.map((n: { id: string }) => n.id)).toEqual(['e2e-card-login']);
	expect(notes[0].fields).toMatchObject({ status: ['Doing'], assignee: ['ana'] });
	const bad = await mcp(request, 'set_note_field', {
		id: 'e2e-card-docs',
		field: 'mdpubs-form',
		value: 'true'
	});
	expect(bad.isError).toBe(true);
});

test("someone who can't edit the board doesn't see it", async ({ browser }) => {
	const ctx = await browser.newContext();
	await ctx.addCookies([
		{ name: 'auth-session', value: MEMBER.session, domain: 'localhost', path: '/' }
	]);
	const page = await ctx.newPage();
	expect((await page.goto(`/notes/${BOARD}/board`))?.status()).toBe(404);
	const res = await page.request.post(`/notes/${BOARD}/board/field`, {
		data: { card: 'e2e-card-docs', key: 'status', value: 'Done' }
	});
	expect(res.status()).toBe(404);
	await ctx.close();
});

test('New board starts a board and the notes list opens it', async ({ page }) => {
	await page.goto('/notes');
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'New board' }).click();
	await expect(page).toHaveURL(/\/notes\/[^/]+\/board$/);
	await expect(page.getByRole('heading', { name: 'Team board' })).toBeVisible();
	await expect(page.getByRole('region', { name: 'Todo' })).toBeVisible();
	await page.goto('/notes');
	const link = page.getByRole('link', { name: 'Board Sprint board' });
	await expect(link.getByLabel('Board')).toBeVisible();
	await link.click();
	await expect(page).toHaveURL(`/notes/${BOARD}/board`);
});
