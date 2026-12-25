/**
 * Access control across the API, as an outsider would probe it: every route
 * that takes a note id is called on someone else's private note, by nobody,
 * by another logged-in user and with a read-only key. None of them may get
 * the content or change anything.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { createHash } from 'node:crypto';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const ID = 'e2e-sec-private';
const SECRET = 'SECSECRET-7f3a';
const RO_KEY = 'ro_e2e-security-readonly';
const asOwner = { Authorization: `Bearer ${OWNER.session}` };
const asMember = { Authorization: `Bearer ${MEMBER.session}` };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const CONTENT = `---\ntitle: Private plan\nstatus: Doing\n---\n\n# Private plan\n\n${SECRET} is the plan.\n`;

async function reset() {
	await db.execute({
		sql: 'delete from note_versions where note_id in (select id from notes where public_id = ?)',
		args: [ID]
	});
	await db.execute({
		sql: 'delete from note_props where note_id in (select id from notes where public_id = ?)',
		args: [ID]
	});
	await db.execute({ sql: 'delete from notes where public_id = ?', args: [ID] });
	const now = Math.floor(Date.now() / 1000);
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values (?, ?, 'Private plan', ?, 'md', 1, ?, ?, '[]', 1)`,
		args: [ID, OWNER.id, CONTENT, now, now]
	});
	const [row] = (await db.execute({ sql: 'select id from notes where public_id = ?', args: [ID] }))
		.rows;
	await db.execute({
		sql: `insert into note_versions (note_id, version, title, content, created_at, user_id) values (?, 1, 'Private plan', ?, ?, ?)`,
		args: [row.id, CONTENT, now, OWNER.id]
	});
}

const stored = async () =>
	String(
		(await db.execute({ sql: 'select content from notes where public_id = ?', args: [ID] })).rows[0]
			?.content ?? ''
	);

test.beforeEach(reset);
test.afterAll(async () => {
	await db.execute({
		sql: 'delete from note_versions where note_id in (select id from notes where public_id = ?)',
		args: [ID]
	});
	await db.execute({ sql: 'delete from notes where public_id = ?', args: [ID] });
	await db.execute({
		sql: 'update users set read_only_api_key = null where id = ?',
		args: [OWNER.id]
	});
});

const READS = [
	`/api/notes/${ID}`,
	`/api/notes/${ID}?parse=markdown`,
	`/api/notes/${ID}?raw=1`,
	`/api/notes/${ID}?version=1`,
	`/api/notes/${ID}/raw`,
	`/api/notes/${ID}/versions`,
	`/api/notes/${ID}/versions?diffs=true`,
	`/api/notes/${ID}/diff?from=1&to=1`,
	`/api/notes/${ID}/comments`,
	`/api/notes/${ID}/sign/audit`,
	`/api/notes/${ID}/assets`,
	`/api/og/${ID}.png`,
	`/embed/${ID}`,
	`/${ID}`,
	`/${ID}?embed=1`,
	`/notes/${ID}/edit`,
	`/notes/${ID}/board`,
	`/notes/${ID}/sheet`,
	`/notes/${ID}/responses`,
	`/notes/${ID}/responses/export`
];

async function noLeak(request: APIRequestContext, headers: Record<string, string>, who: string) {
	for (const path of READS) {
		const res = await request.get(path, { headers, maxRedirects: 0 });
		const body = await res.text();
		expect(body, `${who} GET ${path} (${res.status()})`).not.toContain(SECRET);
		expect(body, `${who} GET ${path}`).not.toContain('Private plan');
	}
}

test('nobody and another user get nothing of a private note', async ({ playwright }) => {
	const anon = await playwright.request.newContext();
	await noLeak(anon, {}, 'anonymous');
	await anon.dispose();
	const other = await playwright.request.newContext({
		storageState: {
			cookies: [
				{
					name: 'auth-session',
					value: MEMBER.session,
					domain: 'localhost',
					path: '/',
					expires: -1,
					httpOnly: true,
					secure: false,
					sameSite: 'Lax'
				}
			],
			origins: []
		}
	});
	await noLeak(other, {}, 'other user (cookie)');
	await noLeak(other, asMember, 'other user (bearer)');
	await other.dispose();
});

test('another user cannot change, restore, embed, sign for or pin a private note', async ({
	request
}) => {
	const json = { ...asMember, 'content-type': 'application/json' };
	const attempts: [string, string, unknown][] = [
		['PUT', `/api/notes/${ID}`, { content: 'pwned', title: 'pwned' }],
		['PATCH', `/api/notes/${ID}`, { isPrivate: false }],
		['DELETE', `/api/notes/${ID}`, null],
		['POST', `/api/notes/${ID}/restore`, { version: 1 }],
		['POST', `/api/notes/${ID}/embed`, { viewer: { id: 'x', name: 'X' } }],
		['POST', `/api/notes/${ID}/sign/on-behalf`, { name: 'X', email: 'x@example.test' }],
		['POST', `/api/notes/${ID}/comments`, { body: 'hi', anchor: { quote: SECRET } }],
		['POST', `/notes/${ID}/pin`, {}],
		['POST', `/notes/${ID}/board/field`, { card: ID, key: 'status', value: 'Done' }],
		['POST', `/notes/${ID}/suggestions`, { suggestion: 'x', action: 'accept' }],
		['POST', `/notes/${ID}/sheet/ops`, { ops: [] }]
	];
	for (const [method, path, data] of attempts) {
		const res = await request.fetch(path, {
			method,
			headers: json,
			data: data ?? undefined,
			maxRedirects: 0
		});
		expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeGreaterThanOrEqual(300);
		expect(await res.text(), `${method} ${path}`).not.toContain(SECRET);
	}
	expect(await stored()).toBe(CONTENT);
	const [row] = (
		await db.execute({
			sql: 'select is_private, deleted_at from notes where public_id = ?',
			args: [ID]
		})
	).rows;
	expect(Number(row.is_private)).toBe(1);
	expect(row.deleted_at).toBeNull();
});

test('a read-only key reads but never writes', async ({ request }) => {
	await db.execute({
		sql: 'update users set read_only_api_key = ? where id = ?',
		args: [sha(RO_KEY), OWNER.id]
	});
	const ro = { 'X-API-Key': RO_KEY };
	const read = await request.get(`/api/notes/${ID}`, { headers: ro });
	expect(read.status()).toBe(200);
	expect(await read.text()).toContain(SECRET);
	for (const [method, path] of [
		['PUT', `/api/notes/${ID}`],
		['PATCH', `/api/notes/${ID}`],
		['DELETE', `/api/notes/${ID}`],
		['POST', '/api/notes'],
		['POST', `/api/notes/${ID}/restore`],
		['POST', `/api/notes/${ID}/embed`],
		['POST', '/api/webhooks'],
		['POST', '/mcp']
	]) {
		const res = await request.fetch(path, {
			method,
			headers: { ...ro, 'content-type': 'application/json' },
			data: {
				content: 'x',
				title: 'x',
				url: 'https://example.test/h',
				viewer: { id: 'a', name: 'b' }
			}
		});
		expect(res.status(), `${method} ${path}`).toBeGreaterThanOrEqual(400);
	}
	expect(await stored()).toBe(CONTENT);
});

test('a cookie session cannot be driven from another site', async ({ playwright }) => {
	const ctx = await playwright.request.newContext({
		extraHTTPHeaders: { origin: 'https://evil.example' },
		storageState: {
			cookies: [
				{
					name: 'auth-session',
					value: OWNER.session,
					domain: 'localhost',
					path: '/',
					expires: -1,
					httpOnly: true,
					secure: false,
					sameSite: 'Lax'
				}
			],
			origins: []
		}
	});
	// A form post (the only kind a browser sends cross-site without a preflight).
	for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) {
		const res = await ctx.fetch('/api/notes', {
			method: 'POST',
			headers: { 'content-type': type },
			data: 'content=pwned'
		});
		expect(res.status(), type).toBe(403);
	}
	// A JSON call is preflighted; the answer must not let another origin send credentials.
	const pre = await ctx.fetch(`/api/notes/${ID}`, {
		method: 'OPTIONS',
		headers: {
			'access-control-request-method': 'PUT',
			'access-control-request-headers': 'content-type'
		}
	});
	const allowOrigin = pre.headers()['access-control-allow-origin'] ?? '';
	const allowCreds = pre.headers()['access-control-allow-credentials'] ?? '';
	expect(allowOrigin === 'https://evil.example' && allowCreds === 'true').toBe(false);
	await ctx.dispose();
	expect(await stored()).toBe(CONTENT);
});

test('the owner still gets everything (the checks above are not just broken routes)', async ({
	request
}) => {
	for (const path of [`/api/notes/${ID}`, `/api/notes/${ID}?raw=1`, `/api/notes/${ID}/versions`]) {
		const res = await request.get(path, { headers: asOwner });
		expect(res.status(), path).toBe(200);
		expect(await res.text(), path).toContain(SECRET);
	}
});
