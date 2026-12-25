/**
 * One test per hole found in the December 2026 security review, each written
 * as the attack. If one of these fails, the hole is back.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { createHash, randomBytes } from 'node:crypto';
import { BASE_URL, DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const hex = () => createHash('sha256').update(randomBytes(16)).digest('hex');
const now = () => Math.floor(Date.now() / 1000);
const asOwner = { Authorization: `Bearer ${OWNER.session}` };
const asMember = { Authorization: `Bearer ${MEMBER.session}` };
const ORG_A = { id: 'e2e-sf-a', slug: 'e2e-sfa' };
const ORG_B = { id: 'e2e-sf-b', slug: 'e2e-sfb' };
const MARK = 'e2e-sf';

async function cleanup() {
	const mine = `select id from notes where title like '${MARK}%'`;
	for (const t of ['note_versions', 'note_props', 'note_links', 'note_comments', 'note_guests'])
		await db.execute(`delete from ${t} where note_id in (${mine})`).catch(() => {});
	await db.execute(`delete from notes where title like '${MARK}%'`);
	await db.execute(`delete from org_members where org_id in ('${ORG_A.id}', '${ORG_B.id}')`);
	await db.execute(`delete from organizations where id in ('${ORG_A.id}', '${ORG_B.id}')`);
	await db.execute(
		`delete from sessions where id like 'h\\_%' escape '\\' or id like 'd\\_%' escape '\\'`
	);
	await db.execute(`delete from api_tokens where name like '${MARK}%'`).catch(() => {});
}
test.beforeEach(cleanup);
test.afterAll(cleanup);

async function org(o: { id: string; slug: string }, members: [string, string][], extra = '') {
	await db.execute({
		sql: `insert into organizations (id, slug, name${extra ? ', custom_domain, domain_status' : ''}) values (?, ?, ?${extra ? ', ?, ?' : ''})`,
		args: extra ? [o.id, o.slug, o.slug, extra, 'pending'] : [o.id, o.slug, o.slug]
	});
	for (const [user, role] of members)
		await db.execute({
			sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, ?)`,
			args: [`${o.id}-${user}`, o.id, user, role]
		});
}

async function note(
	request: APIRequestContext,
	title: string,
	content: string,
	headers = asOwner,
	isPrivate = false
) {
	const res = await request.post('/api/notes', {
		headers,
		data: { title, content, file_extension: 'md', isPrivate }
	});
	expect(res.status(), await res.text()).toBeLessThan(300);
	const body = await res.json();
	return String(body.publicId ?? body.note?.publicId);
}

const stored = async (publicId: string, col = 'content') =>
	(await db.execute({ sql: `select ${col} as v from notes where public_id = ?`, args: [publicId] }))
		.rows[0]?.v;

test.describe('login', () => {
	test('a login handoff row or another host’s session never opens an account', async ({
		request
	}) => {
		const exp = now() + 30 * 86400;
		const handoff = `h_${hex()}`;
		const domain = `d_doc.example.test_${hex()}`;
		for (const id of [handoff, domain])
			await db.execute({
				sql: 'insert into sessions (id, user_id, expires_at) values (?, ?, ?)',
				args: [id, OWNER.id, exp]
			});
		for (const id of [handoff, domain]) {
			const bearer = await request.get('/api/notes', {
				headers: { Authorization: `Bearer ${id}` }
			});
			expect(bearer.status(), id.slice(0, 2)).toBe(401);
			const page = await request.get('/notes', {
				headers: { cookie: `auth-session=${id}` },
				maxRedirects: 0
			});
			expect([302, 303, 307], id.slice(0, 2)).toContain(page.status());
			expect(page.headers().location).toMatch(/\/login/);
		}
	});

	test('the handoff refuses a domain Cloudflare has not verified', async ({ request }) => {
		await org(ORG_A, [[OWNER.id, 'owner']], 'pending.example.test');
		const res = await request.get(
			'/api/auth/handoff?to=' + encodeURIComponent('https://pending.example.test/'),
			{ headers: { cookie: `auth-session=${OWNER.session}` }, maxRedirects: 0 }
		);
		expect(res.status()).toBe(400);
		expect(res.headers().location ?? '').not.toContain('code=');
	});

	test('an email code locks after five wrong guesses, and can’t be re-sent at once', async ({
		request
	}) => {
		const email = `otp-${Date.now()}@example.test`;
		await request.post('/api/auth/request-otp', { data: { email } });
		const again = await request.post('/api/auth/request-otp', { data: { email } });
		expect(again.status()).toBe(429);
		// The database keeps a hash of the code, so plant one whose code we know.
		const otp = '654321';
		await db.execute({
			sql: 'update users set otp = ? where email = ?',
			args: [createHash('sha256').update(`otp:${email}:${otp}`).digest('hex'), email]
		});
		const wrong = '111111';
		for (let i = 0; i < 5; i++) {
			const r = await (
				await request.post('/api/auth/login-with-otp', { data: { email, otp: wrong } })
			).json();
			expect(r.success).toBe(false);
		}
		const right = await (
			await request.post('/api/auth/login-with-otp', { data: { email, otp } })
		).json();
		expect(right.success).toBe(false);
		expect(right.errorMessage).toMatch(/Ask for a new one/);
		await db.execute({ sql: 'delete from users where email = ?', args: [email] });
	});

	test('a backslash in redirectTo never leaves the site', async ({ request }) => {
		for (const to of [
			'/\\evil.example',
			'/%5Cevil.example',
			'/\t/evil.example',
			'//evil.example'
		]) {
			const res = await request.get(`/login?redirectTo=${encodeURIComponent(to)}`, {
				headers: { cookie: `auth-session=${OWNER.session}` },
				maxRedirects: 0
			});
			expect(res.status(), to).toBe(302);
			const loc = res.headers().location ?? '';
			expect(new URL(loc, BASE_URL).host, `${to} -> ${loc}`).toBe(new URL(BASE_URL).host);
		}
	});
});

test.describe('company roles', () => {
	test('a colleague can’t carry a shared note into a company they run', async ({ request }) => {
		await org(ORG_A, [
			[OWNER.id, 'owner'],
			[MEMBER.id, 'member']
		]);
		await org(ORG_B, [[MEMBER.id, 'owner']]);
		const id = await note(
			request,
			`${MARK} shared`,
			`---\nmdpubs-company: ${ORG_A.slug}\n---\n\nShared.\n`,
			asOwner,
			true
		);
		expect(await stored(id, 'org_id')).toBe(ORG_A.id);
		for (const action of ['move', 'bulkMove']) {
			const form = new URLSearchParams(
				action === 'move' ? { id, orgId: ORG_B.id } : { ids: id, orgId: ORG_B.id }
			);
			await request.post(`/notes?/${action}`, {
				headers: {
					cookie: `auth-session=${MEMBER.session}`,
					origin: BASE_URL,
					'content-type': 'application/x-www-form-urlencoded'
				},
				data: form.toString()
			});
			expect(await stored(id, 'org_id'), action).toBe(ORG_A.id);
		}
	});

	test('an admin can’t make an owner’s key or remove an owner', async ({ request }) => {
		await org(ORG_A, [
			[OWNER.id, 'owner'],
			[MEMBER.id, 'admin']
		]);
		const key = await request.post(`/api/orgs/${ORG_A.slug}/keys`, {
			headers: asMember,
			data: { email: OWNER.email, name: `${MARK} key` }
		});
		expect(key.status()).toBe(403);
		const remove = await request.delete(`/api/org/${ORG_A.id}/members`, {
			headers: {
				cookie: `auth-session=${MEMBER.session}`,
				origin: BASE_URL,
				'content-type': 'application/json'
			},
			data: { userId: OWNER.id }
		});
		expect(remove.status()).toBe(403);
		const left = await db.execute({
			sql: 'select 1 from org_members where org_id = ? and user_id = ?',
			args: [ORG_A.id, OWNER.id]
		});
		expect(left.rows.length).toBe(1);
	});

	test('a member’s company key doesn’t get a colleague’s raw file or guest emails', async ({
		request
	}) => {
		await org(ORG_A, [
			[OWNER.id, 'owner'],
			[MEMBER.id, 'member']
		]);
		const id = await note(
			request,
			`${MARK} guests`,
			`---\nmdpubs-company: ${ORG_A.slug}\nmdpubs-guests: [client@example.test]\n---\n\nHi.\n`
		);
		const k = await request.post(`/api/orgs/${ORG_A.slug}/keys`, {
			headers: asMember,
			data: { name: `${MARK} member key` }
		});
		expect(k.status()).toBe(201);
		const key = (await k.json()).key;
		const raw = await request.get(`/api/notes/${id}?raw=1`, { headers: { 'X-API-Key': key } });
		expect(await raw.text()).not.toContain('client@example.test');
		const json = await request.get(`/api/notes/${id}`, { headers: { 'X-API-Key': key } });
		expect(await json.text()).not.toContain('client@example.test');
	});
});

const SECRET = 'SFSECRET-91c2';
const WITH_INTERNAL = `---\ntitle: ${MARK} source\n---\n\n## Pricing\n\nRM40,000 total.\n\n<!-- mdpubs-internal -->\n${SECRET} cost RM24,000\n<!-- /mdpubs-internal -->\n\n## Terms\n\nPay in 14 days.\n`;

test.describe('internal sections and guests', () => {
	test('a linked value copies a section without its internal part', async ({ request }) => {
		const source = await note(request, `${MARK} source`, WITH_INTERNAL);
		const copy = await note(
			request,
			`${MARK} copier`,
			`# Mine\n\n<!-- mdpubs:from /${source}#Pricing -->\n<!-- /mdpubs:from -->\n`,
			asMember
		);
		const content = String(await stored(copy));
		expect(content).toContain('RM40,000 total.');
		expect(content).not.toContain(SECRET);
		// The source's own author still gets the whole section.
		const own = await note(
			request,
			`${MARK} own copy`,
			`# Mine\n\n<!-- mdpubs:from /${source}#Pricing -->\n<!-- /mdpubs:from -->\n`
		);
		expect(String(await stored(own))).toContain(SECRET);
	});

	test('a reader of a public sheet gets no internal part and no guest emails', async ({
		request
	}) => {
		const sheet = await note(
			request,
			`${MARK} sheet`,
			`---\nmdpubs-sheet: true\nmdpubs-guests: [client@example.test]\n---\n\n| Item | Jan |\n| --- | --- |\n| Rent | 10 |\n\n<!-- mdpubs-internal -->\n${SECRET}\n<!-- /mdpubs-internal -->\n`
		);
		for (const path of [
			`/notes/${sheet}/sheet/ops`,
			`/notes/${sheet}/sheet`,
			`/notes/${sheet}/edit`
		]) {
			const res = await request.get(path, {
				headers: { cookie: `auth-session=${MEMBER.session}` }
			});
			const body = await res.text();
			expect(body, path).not.toContain(SECRET);
			expect(body, path).not.toContain('client@example.test');
		}
	});

	test('a thread on internal text stays with the company', async ({ request, browser }) => {
		const id = await note(
			request,
			`${MARK} commented`,
			`---\nmdpubs-comments: public\n---\n\nPublic line here.\n\n<!-- mdpubs-internal -->\n${SECRET} is our cost.\n<!-- /mdpubs-internal -->\n`
		);
		const posted = await request.post(`/api/notes/${id}/comments`, {
			headers: asOwner,
			data: {
				body: 'Check this number',
				anchor: {
					kind: 'text',
					tag: 'p',
					index: 1,
					text: `${SECRET} is our cost.`,
					quote: `${SECRET} is our cost.`
				}
			}
		});
		expect(posted.status(), await posted.text()).toBeLessThan(300);
		const visitor = await browser.newContext();
		const anon = await (await visitor.request.get(`/api/notes/${id}/comments`)).text();
		expect(anon).not.toContain(SECRET);
		expect(anon).not.toContain('Check this number');
		const own = await (await request.get(`/api/notes/${id}/comments`, { headers: asOwner })).text();
		expect(own).toContain('Check this number');

		// An anonymous commenter can't hand an address access by tagging it.
		const tag = await visitor.request.post(`/api/notes/${id}/comments`, {
			data: {
				body: 'cc @intruder@example.test',
				authorName: 'Anon',
				anchor: {
					kind: 'text',
					tag: 'p',
					index: 0,
					text: 'Public line here.',
					quote: 'Public line here.'
				}
			}
		});
		expect(tag.status()).toBeGreaterThanOrEqual(400);
		expect(String(await stored(id))).not.toContain('intruder@example.test');
		await visitor.close();
	});

	test('old versions stay private unless the note opens its history', async ({
		request,
		browser
	}) => {
		const closed = await note(request, `${MARK} closed`, 'Price is RM50,000.');
		await request.put(`/api/notes/${closed}`, {
			headers: asOwner,
			data: { title: `${MARK} closed`, content: 'Price is RM40,000.' }
		});
		const open = await note(
			request,
			`${MARK} open`,
			'---\nmdpubs-history: public\n---\n\nPrice is RM50,000.'
		);
		const visitor = await browser.newContext();
		for (const path of [
			`/api/notes/${closed}/versions`,
			`/api/notes/${closed}/versions?diffs=true`,
			`/api/notes/${closed}?version=1`,
			`/api/notes/${closed}/diff?from=1&to=2`
		]) {
			const res = await visitor.request.get(path);
			expect(res.status(), path).toBe(403);
			expect(await res.text(), path).not.toContain('RM50,000');
		}
		expect((await visitor.request.get(`/api/notes/${open}/versions`)).status()).toBe(200);
		expect(
			(await request.get(`/api/notes/${closed}/versions`, { headers: asOwner })).status()
		).toBe(200);
		await visitor.close();
	});
});

test.describe('headers', () => {
	test('account pages can’t be framed; public notes and embeds still can', async ({ request }) => {
		const id = await note(request, `${MARK} framed`, 'Hello.');
		for (const path of ['/notes', '/login', '/oauth/authorize', '/device']) {
			const res = await request.get(path, {
				headers: { cookie: `auth-session=${OWNER.session}` },
				maxRedirects: 0
			});
			expect(res.headers()['x-frame-options'], path).toBe('SAMEORIGIN');
		}
		const pub = await request.get(`/${id}`);
		expect(pub.headers()['x-frame-options']).toBeUndefined();
	});

	test('an HTML pub opened directly is sandboxed and can’t post a form', async ({ request }) => {
		const res = await request.post('/api/notes', {
			headers: asOwner,
			data: {
				title: `${MARK} html`,
				content: '<form action="https://evil.example"><input name="pw"></form>',
				file_extension: 'html'
			}
		});
		const id = (await res.json()).publicId;
		const raw = await request.get(`/api/notes/${id}/raw`);
		const csp = raw.headers()['content-security-policy'] ?? '';
		expect(csp).toMatch(/sandbox/);
		expect(csp).toMatch(/form-action 'none'/);
		expect(csp).toMatch(/script-src 'none'/);
	});

	test('the asset host never serves a page', async ({ request }) => {
		const id = await note(request, `${MARK} asset`, 'x');
		const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
		const up = await request.post(`/api/notes/${id}/assets`, {
			headers: asOwner,
			multipart: { file: { name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) } }
		});
		expect(up.status(), await up.text()).toBe(200);
		const url = new URL((await up.json()).url);
		const res = await request.get(url.pathname, { headers: { host: url.host } });
		expect(res.status()).toBe(200);
		expect(res.headers()['content-security-policy']).toMatch(/sandbox/);
		expect(res.headers()['content-security-policy']).toMatch(/default-src 'none'/);
		expect(res.headers()['x-content-type-options']).toBe('nosniff');
	});
});
