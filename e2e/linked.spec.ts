/**
 * Linked values: a note quotes a sheet cell, a heading and part of a table,
 * stays current when the sheet changes, and suggests a rewrite of the prose
 * around a changed value for the author to accept.
 *
 * There's no AI binding locally, so suggestions use the plain swap: the old
 * value replaced where it appears as text.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const asOwner = { authorization: `Bearer ${OWNER.session}` };
const MARK = 'e2e-linked';

async function cleanup() {
	const mine = `select id from notes where title like '${MARK}%'`;
	for (const [t, c] of [
		['note_suggestions', 'note_id'],
		['note_props', 'note_id'],
		['note_links', 'from_note_id'],
		['note_versions', 'note_id']
	])
		await db.execute(`delete from ${t} where ${c} in (${mine})`);
	await db.execute(`delete from notes where id in (${mine})`);
}
test.beforeEach(async ({ context }) => {
	await cleanup();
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

const sheet = (feb: number) => `---
title: ${MARK} data
mdpubs-sheet: true
mdpubs-sheet-key: Code
---

## Environment

| Code | Metric | Jan | Feb | Total |
| --- | --- | ---: | ---: | ---: |
| C4(a) | Energy | 120 | ${feb} | =SUM(C2:D2) |
| C9(a) | Water | 3.2 | 3.1 | =SUM(C3:D3) |

## Goals {#goal}

Net zero by 2040.
`;

const report = (sheetId: string) => `---
title: ${MARK} report
mdpubs-rewrite: Keep it short and plain.
---

We used [0](/${sheetId}#Environment/C4(a)/Total) MWh. That 238 MWh is our biggest cost.

Our aim: [?](/${sheetId}#goal "live"). See [the goals](/${sheetId}#goal) for more.

<!-- mdpubs:from /${sheetId}#Environment rows=C4(a) cols=Feb,Total -->
<!-- /mdpubs:from -->
`;

async function publish(request: APIRequestContext, markdown: string, id?: string) {
	const out = await mcp(request, 'publish_document', {
		...(id ? { id } : {}),
		title: markdown.match(/title: (.*)/)![1],
		markdown
	});
	expect(out.isError, out.text).toBe(false);
	return out.text.match(/id: (\S+)/)![1];
}

const contentOf = async (publicId: string) =>
	String(
		(await db.execute({ sql: 'select content from notes where public_id = ?', args: [publicId] }))
			.rows[0].content
	);

test('a note fills its linked values, keeps them current, and suggests the prose around them', async ({
	page,
	request
}) => {
	const sheetId = await publish(request, sheet(118));
	const reportId = await publish(request, report(sheetId));

	// On save, every linked value takes the sheet's current value.
	const first = await contentOf(reportId);
	expect(first).toContain(`We used [238](/${sheetId}#Environment/C4(a)/Total) MWh.`);
	expect(first).toContain(`Our aim: [Net zero by 2040.](/${sheetId}#goal "live").`);
	expect(first).toContain(`See [the goals](/${sheetId}#goal) for more.`);
	expect(first).toContain(
		`cols=Feb,Total -->\n| Code | Feb | Total |\n| --- | ---: | ---: |\n| C4(a) | 118 | 238 |\n<!-- /mdpubs:from -->`
	);

	// The sheet changes: the report follows, and its history says who changed it.
	await publish(request, sheet(130), sheetId);
	await expect.poll(() => contentOf(reportId)).toContain(`[250](/${sheetId}#Environment/C4(a)/Total)`);
	const after = await contentOf(reportId);
	expect(after).toContain('| C4(a) | 130 | 250 |');
	// The prose still says 238 until the author agrees.
	expect(after).toContain('That 238 MWh is our biggest cost.');

	const listed = JSON.parse((await mcp(request, 'suggested_updates', { id: reportId })).text);
	expect(listed).toHaveLength(1);
	expect(listed[0]).toMatchObject({
		note: reportId,
		reason: `Environment/C4(a)/Total in "${MARK} data" went from 238 to 250.`,
		new: `We used [250](/${sheetId}#Environment/C4(a)/Total) MWh. That 250 MWh is our biggest cost.`
	});

	// The author accepts it on the note.
	await page.goto(`/notes/${reportId}/edit`);
	await page.waitForLoadState('networkidle');
	const box = page.getByRole('region', { name: 'Suggested updates' });
	await expect(box.getByRole('listitem', { name: 'Suggestion' })).toContainText(
		'That 250 MWh is our biggest cost.'
	);
	await box.getByRole('button', { name: 'Accept' }).click();
	await expect(box).toHaveCount(0);
	await expect.poll(() => contentOf(reportId)).toContain('That 250 MWh is our biggest cost.');
	expect((await mcp(request, 'suggested_updates', {})).text).not.toContain(reportId);
});

test('a newer change replaces the waiting suggestion, and MCP can dismiss it', async ({
	request
}) => {
	const sheetId = await publish(request, sheet(118));
	const reportId = await publish(request, report(sheetId));
	await publish(request, sheet(130), sheetId);
	await publish(request, sheet(140), sheetId);
	await expect.poll(() => contentOf(reportId)).toContain('| C4(a) | 140 | 260 |');
	const open = JSON.parse((await mcp(request, 'suggested_updates', { id: reportId })).text);
	expect(open).toHaveLength(1);
	expect(open[0].reason).toContain('went from 250 to 260');
	// The prose still said 238, so the swap chains 238 to 260.
	expect(open[0].new).toContain('That 260 MWh is our biggest cost.');
	const done = await mcp(request, 'suggested_updates', { dismiss: open[0].suggestion });
	expect(done.text).toBe(`Dismissed the suggestion on ${MARK} report (id ${reportId}).`);
	expect((await mcp(request, 'suggested_updates', { id: reportId })).text).toBe(
		'No suggested updates are waiting.'
	);
});

test("a note can't quote a private note its author can't read", async ({ request }) => {
	const now = Math.floor(Date.now() / 1000);
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values ('e2e-linked-secret', ?, ?, ?, 'md', 1, ?, ?, '[]', 1)`,
		args: [MEMBER.id, `${MARK} secret`, `## Salary {#pay}\n\n9,000 a month.\n`, now, now]
	});
	const id = await publish(
		request,
		`---\ntitle: ${MARK} snoop\n---\n\nPay: [unknown](/e2e-linked-secret#pay "live").\n`
	);
	expect(await contentOf(id)).toContain('Pay: [unknown](/e2e-linked-secret#pay "live").');
});
