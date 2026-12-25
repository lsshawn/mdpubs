/**
 * Keeping up without the app, and finding your way in it: pins, recent notes
 * and boards in the sidebar, "Linked from", and the MCP tools for tasks,
 * changes, cards, listing and trash.
 *
 * Notes are made through MCP or the app so their indexes (note_props,
 * note_links) are written the way a real save writes them.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const asOwner = { authorization: `Bearer ${OWNER.session}` };
const ORG = { id: 'e2e-act-org', slug: 'e2e-actco', name: 'Act Co' };
const MARK = 'e2e-act';

async function cleanup() {
	const mine = `select id from notes where title like '${MARK}%' or org_id = '${ORG.id}'`;
	for (const [t, c] of [
		['note_props', 'note_id'],
		['note_links', 'from_note_id'],
		['note_pins', 'note_id'],
		['note_comments', 'note_id'],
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
	for (const [u, role] of [
		[OWNER.id, 'owner'],
		[MEMBER.id, 'member']
	])
		await db.execute({
			sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, ?)`,
			args: [`${ORG.id}-${role}`, ORG.id, u, role]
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

test('a note shows which notes link to it, from ordinary markdown links', async ({
	page,
	request
}) => {
	const plan = await publish(request, `${MARK} plan`, 'The plan.');
	await publish(request, `${MARK} kickoff`, `Read [the plan](/${plan}) first.`);
	await publish(request, `${MARK} faq`, `Also see [it](https://mdpubs.com/${plan}#goals).`);

	await page.goto(`/notes/${plan}/edit`);
	const linked = page.getByRole('navigation', { name: 'Linked from' });
	await expect(linked.getByRole('link')).toHaveText([`${MARK} faq`, `${MARK} kickoff`].sort(), {
		useInnerText: true
	});
	const got = await mcp(request, 'get_document', { id: plan });
	expect(got.text).toMatch(/Linked from: .*e2e-act kickoff/);
});

test('pinned notes, boards and recent notes sit in the sidebar', async ({ page, request }) => {
	const note = await publish(request, `${MARK} roadmap`, 'Q1 roadmap.');
	await publish(
		request,
		`${MARK} board`,
		'Our work.',
		'mdpubs-view: board\nmdpubs-view-from: tag:e2e-act-task\n'
	);
	await page.goto(`/notes/${note}/edit`);
	const nav = page.getByRole('navigation', { name: 'Main' });
	await expect(nav.getByRole('link', { name: `${MARK} board` })).toBeVisible();
	// Saved by this person just now, so it is recent.
	await expect(nav.getByRole('link', { name: `${MARK} roadmap` })).toBeVisible();

	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'Pin' }).click();
	await expect(page.getByRole('button', { name: 'Unpin' })).toBeVisible();
	const pins = await db.execute(
		`select count(*) n from note_pins p join notes n on n.id = p.note_id where n.public_id = '${note}' and p.user_id = '${OWNER.id}'`
	);
	expect(Number(pins.rows[0].n)).toBe(1);
	await page.goto('/notes');
	await expect(nav.getByText('Pinned')).toBeVisible();
	await nav.getByRole('link', { name: `${MARK} roadmap` }).click();
	await expect(page).toHaveURL(`/notes/${note}/edit`);
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'Unpin' }).click();
	await expect(page.getByRole('button', { name: 'Pin' })).toBeVisible();
	await expect(nav.getByText('Pinned')).toHaveCount(0);
});

test('a board in the sidebar opens the board, from any page', async ({ page, request }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const note = await publish(request, `${MARK} roadmap`, 'Q1 roadmap.');
	const board = await publish(
		request,
		`${MARK} board`,
		'Our work.',
		'mdpubs-view: board\nmdpubs-view-from: tag:e2e-act-task\n'
	);
	// Shows the key in its text, as the boards update does: a note, not a board.
	await publish(
		request,
		`${MARK} how boards work`,
		'Add this to the frontmatter:\n\n```yaml\nmdpubs-view: board\nmdpubs-view-from: tag:task\n```'
	);
	const nav = page.getByRole('navigation', { name: 'Main' });
	await page.goto('/notes');
	await expect(nav.getByRole('link', { name: `${MARK} how boards work` })).toHaveAttribute(
		'href',
		/\/edit$/
	);
	await expect(nav.getByRole('link', { name: `${MARK} board` })).toHaveAttribute(
		'href',
		/\/board$/
	);
	for (const from of ['/notes', `/notes/${note}/edit`]) {
		await page.goto(from);
		await page.waitForLoadState('networkidle');
		await nav.getByRole('link', { name: `${MARK} board` }).click();
		await expect(page, `from ${from}`).toHaveURL(new RegExp(`/notes/${board}/board`));
		await expect(page.getByRole('heading', { name: `${MARK} board` })).toBeVisible();
	}
	expect(errors).toEqual([]);
});

test('a slow page shows its own skeleton, and the sidebar marks it at once', async ({
	page,
	request
}) => {
	const board = await publish(
		request,
		`${MARK} board`,
		'Our work.',
		'mdpubs-view: board\nmdpubs-view-from: tag:e2e-act-task\n'
	);
	await page.goto('/notes');
	await page.waitForLoadState('networkidle');
	// Hold the board's data for a second, as a slow connection would.
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	await page.route(`**/notes/${board}/board/__data.json*`, async (route) => {
		await held;
		await route.continue();
	});
	const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', {
		name: `${MARK} board`
	});
	await link.click();
	await expect(link).toHaveAttribute('aria-current', 'page');
	await expect(page.getByTestId('page-skeleton')).toHaveAttribute('data-kind', 'board');
	release();
	await expect(page.getByRole('heading', { name: `${MARK} board` })).toBeVisible();
	await expect(page.getByTestId('page-skeleton')).toHaveCount(0);
});

test('a fast page change shows no skeleton', async ({ page, request }) => {
	const note = await publish(request, `${MARK} roadmap`, 'Q1 roadmap.');
	await page.goto('/notes');
	await page.waitForLoadState('networkidle');
	let flashed = false;
	await page.exposeFunction('sawSkeleton', () => (flashed = true));
	await page.evaluate(() => {
		new MutationObserver(() => {
			if (document.querySelector('[data-testid="page-skeleton"]'))
				(window as unknown as { sawSkeleton: () => void }).sawSkeleton();
		}).observe(document.body, { childList: true, subtree: true });
	});
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: `${MARK} roadmap` })
		.hover();
	await page.waitForLoadState('networkidle');
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: `${MARK} roadmap` })
		.click();
	await expect(page).toHaveURL(`/notes/${note}/edit`);
	await expect(page.getByRole('button', { name: 'Pin' })).toBeVisible();
	expect(flashed).toBe(false);
});

test('MCP: my tasks are cards assigned to me that are not done, and comments for me', async ({
	request
}) => {
	const board = await publish(
		request,
		`${MARK} sprint`,
		'Sprint.',
		'mdpubs-view: board\nmdpubs-view-from: tag:e2e-act-task\nmdpubs-view-group: status\n'
	);
	const add = (title: string, fields: Record<string, string>) =>
		mcp(request, 'add_card', { board, title: `${MARK} ${title}`, fields, body: 'Details.' });
	expect(
		(await add('fix login', { status: 'Doing', assignee: OWNER.email, due: '2026-12-30' })).text
	).toMatch(/^Added e2e-act fix login \(id \S+\) to e2e-act sprint\.$/);
	await add('write docs', {
		status: 'Todo',
		assignee: OWNER.email.split('@')[0],
		due: '2026-12-24'
	});
	await add('ship v2', { status: 'Done', assignee: OWNER.email });
	await add('not mine', { status: 'Todo', assignee: MEMBER.email });

	// A comment thread assigned to the owner, on a note of theirs.
	const host = await publish(request, `${MARK} spec`, 'Spec text.');
	await db.execute({
		sql: `insert into note_comments (id, note_id, body, author_name, assignees, created_at)
		      select 'e2e-act-c1', id, 'Can you check the numbers?', 'Ben', ?, ? from notes where public_id = ?`,
		args: [JSON.stringify([OWNER.email]), Math.floor(Date.now() / 1000), host]
	});

	const tasks = JSON.parse((await mcp(request, 'my_tasks', {})).text);
	expect(tasks.cards.map((c: { title: string }) => c.title)).toEqual([
		`${MARK} write docs`,
		`${MARK} fix login`
	]);
	expect(tasks.cards[1]).toMatchObject({ status: 'Doing', due: '2026-12-30' });
	expect(tasks.comments).toEqual([
		expect.objectContaining({ id: 'e2e-act-c1', noteId: host, by: 'Ben' })
	]);

	// Moving it to Done takes it off the list.
	const login = tasks.cards[1].id;
	await mcp(request, 'set_note_field', { id: login, field: 'status', value: 'Done' });
	const after = JSON.parse((await mcp(request, 'my_tasks', {})).text);
	expect(after.cards.map((c: { id: string }) => c.id)).not.toContain(login);
	const all = JSON.parse((await mcp(request, 'my_tasks', { include_done: true })).text);
	expect(all.cards).toHaveLength(3);

	// The card is a real note on the board, with the body given.
	const card = await mcp(request, 'get_document', { id: login });
	expect(card.text).toContain('tags: [e2e-act-task]');
	expect(card.text).toContain('Details.');
});

test('MCP: recent changes say what changed, by whom, with comments', async ({ request }) => {
	const id = await publish(request, `${MARK} budget`, 'Energy: 120 MWh\nWater: 3 ML');
	await mcp(request, 'publish_document', {
		id,
		title: `${MARK} budget`,
		markdown: `---\ntitle: ${MARK} budget\n---\n\nEnergy: 118 MWh\nWater: 3 ML\nNew line.\n`
	});
	await db.execute({
		sql: `insert into note_comments (id, note_id, body, author_name, created_at)
		      select 'e2e-act-c2', id, 'Why did energy drop?', 'Ana', ? from notes where public_id = ?`,
		args: [Math.floor(Date.now() / 1000), id]
	});
	const out = JSON.parse((await mcp(request, 'recent_changes', { since: '1' })).text);
	const change = out.notes.find((n: { id: string }) => n.id === id);
	expect(change).toMatchObject({ title: `${MARK} budget`, created: true, saves: 2 });
	expect(change.by.length).toBe(1);
	expect(change.added).toEqual(expect.arrayContaining(['Energy: 118 MWh', 'New line.']));
	expect(out.comments).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ noteId: id, by: 'Ana', body: 'Why did energy drop?' })
		])
	);
	const bad = await mcp(request, 'recent_changes', { since: 'last tuesday' });
	expect(bad.isError).toBe(true);
	const empty = await mcp(request, 'recent_changes', { since: '2999-01-01' });
	expect(empty.text).toBe('Nothing changed since 2999-01-01.');
});

test("MCP: list, search and open a company's notes, and trash and restore your own", async ({
	request
}) => {
	// A colleague's note in the company.
	const now = Math.floor(Date.now() / 1000);
	await db.execute({
		sql: `insert into notes (public_id, user_id, org_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values ('e2e-act-colleague', ?, ?, ?, ?, 'md', 1, ?, ?, '["ops"]', 1)`,
		args: [
			MEMBER.id,
			ORG.id,
			`${MARK} ops runbook`,
			`---\ntitle: ${MARK} ops runbook\n---\n\nRestart the worker.`,
			now,
			now
		]
	});
	const listed = await mcp(request, 'list_documents', { company: ORG.slug });
	expect(listed.text).toContain(`${MARK} ops runbook (id e2e-act-colleague`);
	expect(
		(await mcp(request, 'list_documents', { company: ORG.slug, query: 'worker' })).text
	).toContain('ops runbook');
	expect((await mcp(request, 'list_documents', { company: ORG.slug, tag: 'nope' })).text).toBe(
		'No notes match.'
	);
	expect((await mcp(request, 'get_document', { id: 'e2e-act-colleague' })).text).toContain(
		'Restart the worker.'
	);
	// It's not the owner's to trash.
	expect((await mcp(request, 'trash_document', { id: 'e2e-act-colleague' })).isError).toBe(true);

	const mine = await publish(request, `${MARK} scratch`, 'Throwaway.');
	expect((await mcp(request, 'trash_document', { id: mine })).text).toMatch(
		/^Moved e2e-act scratch to the trash/
	);
	expect((await mcp(request, 'list_documents', { query: `${MARK} scratch` })).text).toBe(
		'No notes match.'
	);
	expect((await mcp(request, 'trash_document', { id: mine, restore: true })).text).toBe(
		`Restored ${MARK} scratch.`
	);
	expect((await mcp(request, 'list_documents', { query: `${MARK} scratch` })).text).toContain(mine);
});
