/**
 * Second half of the December 2026 security review: guessing, flooding, files
 * and session ids. Each test is written as the attack.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { createHash, randomBytes } from 'node:crypto';
import { BASE_URL, DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const MARK = 'e2e-sl';
const asOwner = { Authorization: `Bearer ${OWNER.session}` };
const asMember = { Authorization: `Bearer ${MEMBER.session}` };
// Cloudflare sets this header in production; here it keeps each test's count apart.
const from = (ip: string) => ({ 'cf-connecting-ip': ip });

async function cleanup() {
	const mine = `select id from notes where title like '${MARK}%'`;
	for (const t of ['note_versions', 'note_props', 'note_links', 'form_responses'])
		await db.execute(`delete from ${t} where note_id in (${mine})`).catch(() => {});
	await db.execute(`delete from notes where title like '${MARK}%'`);
	await db.execute(
		`delete from sessions where user_id in (select id from users where email like '${MARK}%')`
	);
	await db.execute(`delete from users where email like '${MARK}%'`);
}
test.beforeEach(cleanup);
test.afterAll(cleanup);

async function note(request: APIRequestContext, title: string, content: string, headers = asOwner) {
	const res = await request.post('/api/notes', {
		headers,
		data: { title: `${MARK} ${title}`, content, file_extension: 'md' }
	});
	expect(res.status(), await res.text()).toBeLessThan(300);
	return String((await res.json()).publicId);
}
/** As src/lib/server/otp.ts stores a login code. */
const otpHash = (email: string, otp: string) =>
	createHash('sha256').update(`otp:${email}:${otp}`).digest('hex');
const asset = (request: APIRequestContext, url: URL) =>
	request.get(url.pathname, { headers: { host: url.host } });

test('guesses sent at the same moment share one limit, and unknown emails look the same', async ({
	request
}) => {
	const email = `${MARK}-${Date.now()}@example.test`;
	const exp = Math.floor(Date.now() / 1000) + 600;
	await db.execute({
		sql: `insert into users (id, email, otp, otp_expiry, otp_attempts) values (?, ?, ?, ?, 0)`,
		args: [`${MARK}-u`, email, otpHash(email, '654321'), exp]
	});
	const guess = async (to: string, otp: unknown, ip = '192.0.2.1') =>
		(
			await request.post('/api/auth/login-with-otp', {
				headers: from(ip),
				data: { email: to, otp }
			})
		).json();
	const wrong = await guess(email, '000000');
	const unknown = await guess(`${MARK}-nobody@example.test`, '000000');
	expect(unknown).toEqual(wrong);
	expect((await guess(email, { $ne: null })).success).toBe(false);

	await Promise.all(Array.from({ length: 10 }, () => guess(email, '000000')));
	const [row] = (
		await db.execute({ sql: 'select otp_attempts as n from users where email = ?', args: [email] })
	).rows;
	expect(Number(row.n)).toBe(5);
	expect((await guess(email, '654321')).success).toBe(false);
});

test('the right code logs in once, and the database never holds it', async ({ request }) => {
	const email = `${MARK}-ok-${Date.now()}@example.test`;
	const login = async (otp: string) =>
		(
			await request.post('/api/auth/login-with-otp', {
				headers: from('192.0.2.2'),
				data: { email, otp }
			})
		).json();
	const stored = async () =>
		(await db.execute({ sql: 'select otp from users where email = ?', args: [email] })).rows[0].otp;
	await request.post('/api/auth/request-otp', { headers: from('192.0.2.2'), data: { email } });
	expect(String(await stored())).toMatch(/^[0-9a-f]{64}$/);
	expect((await login(String(await stored()))).success).toBe(false);

	await db.execute({
		sql: 'update users set otp = ? where email = ?',
		args: [otpHash(email, '654321'), email]
	});
	expect((await login('654321')).success).toBe(true);
	expect(await stored()).toBeNull();
	expect((await login('654321')).success).toBe(false);
});

test('one address can’t try codes or ask for them all day', async ({ request }) => {
	for (const [path, ip] of [
		['/api/auth/login-with-otp', '192.0.2.10'],
		['/api/cli/login', '192.0.2.11']
	]) {
		const codes: number[] = [];
		for (let i = 0; i < 20; i++)
			codes.push(
				(
					await request.post(path, {
						headers: from(ip),
						data: { email: `${MARK}-none@example.test`, otp: '1' }
					})
				).status()
			);
		expect(codes[0], path).toBe(200);
		expect(codes.at(-1), path).toBe(429);
		// Someone else is not locked out by it.
		const other = await request.post(path, {
			headers: from('192.0.2.99'),
			data: { email: `${MARK}-none@example.test`, otp: '1' }
		});
		expect(other.status(), path).toBe(200);
	}
	await db.execute(`delete from device_logins`).catch(() => {});
});

test('the session id never reaches the page, and logging out ends it', async ({ request }) => {
	const id = createHash('sha256').update(randomBytes(16)).digest('hex');
	await db.execute({
		sql: 'insert into sessions (id, user_id, expires_at) values (?, ?, ?)',
		args: [id, OWNER.id, Math.floor(Date.now() / 1000) + 86400 * 30]
	});
	const cookie = `auth-session=${id}`;
	for (const path of ['/', '/notes', '/notes/__data.json']) {
		const res = await request.get(path, { headers: { cookie } });
		expect(res.status(), path).toBe(200);
		expect(await res.text(), path).not.toContain(id);
	}
	const out = await request.post('/api/auth/logout', {
		headers: { cookie, origin: BASE_URL, 'content-type': 'application/json' },
		data: {}
	});
	expect(out.status()).toBe(200);
	const left = await db.execute({ sql: 'select 1 from sessions where id = ?', args: [id] });
	expect(left.rows.length).toBe(0);
});

test('a note can’t delete an image that belongs to someone else’s note', async ({ request }) => {
	const theirs = await note(request, 'has image', 'x');
	const up = await request.post(`/api/notes/${theirs}/assets`, {
		headers: asOwner,
		multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: randomBytes(40) } }
	});
	expect(up.status(), await up.text()).toBe(200);
	const url = new URL((await up.json()).url);
	expect((await asset(request, url)).status()).toBe(200);

	// Name their file in my frontmatter, save, then drop it.
	const mine = await note(request, 'thief', 'x', asMember);
	for (const content of [`---\nimageMap:\n  a.png: ${url.href}\n---\n\nx\n`, 'gone\n']) {
		const res = await request.put(`/api/notes/${mine}`, {
			headers: asMember,
			data: { title: `${MARK} thief`, content }
		});
		expect(res.status(), await res.text()).toBe(200);
	}
	await new Promise((r) => setTimeout(r, 500));
	expect((await asset(request, url)).status()).toBe(200);
});

test('a file sent to a form is not on the public image host', async ({ request }) => {
	const form = await note(
		request,
		'form',
		'---\nmdpubs-form: true\n---\n\n## Your CV {#cv}\ntype: file\n'
	);
	const up = await request.post(`/f/${form}/upload`, {
		headers: { origin: BASE_URL },
		multipart: {
			question: 'cv',
			file: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('private cv') }
		}
	});
	expect(up.status(), await up.text()).toBe(201);
	const { key } = await up.json();
	for (const path of [`/${key}`, `/${key.replace('/forms/', '%2Fforms%2F')}`]) {
		const res = await asset(request, new URL(`https://img.mdpubs.com${path}`));
		expect(res.status(), path).toBe(404);
	}
});

test('a sheet doesn’t list forms the reader can’t open', async ({ request }) => {
	const sheet = await note(
		request,
		'sheet',
		'---\nmdpubs-sheet: true\n---\n\n| Item | Jan |\n| --- | --- |\n| Rent | 10 |\n'
	);
	await note(
		request,
		'SECRETFORM',
		`---\nmdpubs-form: true\nmdpubs-is-private: true\n---\n\n## N {#n}\ntype: grid\nsheet: ${sheet}\n`
	);
	const read = async (session: string) =>
		(
			await request.get(`/notes/${sheet}/sheet`, { headers: { cookie: `auth-session=${session}` } })
		).text();
	expect(await read(OWNER.session)).toContain('SECRETFORM');
	expect(await read(MEMBER.session)).not.toContain('SECRETFORM');
});

test('every page tells the browser not to guess its type', async ({ request }) => {
	for (const path of ['/', '/login', '/api/ping'])
		expect((await request.get(path)).headers()['x-content-type-options'], path).toBe('nosniff');
});
