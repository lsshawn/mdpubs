/**
 * Third part of the December 2026 security review: device login links, signers'
 * emails, company invites and who may tag a new address. Each test is written
 * as the attack, then checks that the honest use still works.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { deflateSync } from 'node:zlib';
import { BASE_URL, DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const MARK = 'e2e-sf';
const ORG = { id: 'e2e-sf-org', slug: 'e2e-sf-org', name: 'Followup Co' };
const asOwner = { Authorization: `Bearer ${OWNER.session}` };
const asMember = { Authorization: `Bearer ${MEMBER.session}` };
const cookieOf = (session: string) => ({ cookie: `auth-session=${session}` });
const ANA = 'ana.signer@example.test';
const BEN = 'ben.signer@example.test';

async function cleanup() {
	// The server may still be writing from the test before.
	await db.execute('pragma busy_timeout = 5000');
	const mine = `select id from notes where title like '${MARK}%'`;
	for (const t of [
		'signature_events',
		'signatures',
		'signature_requests',
		'note_comments',
		'note_guests',
		'note_versions',
		'note_props',
		'note_links'
	])
		await db.execute(`delete from ${t} where note_id in (${mine})`).catch(() => {});
	await db.execute(`delete from notes where title like '${MARK}%'`);
	await db.execute(`delete from org_invites where org_id = '${ORG.id}'`);
	await db.execute(`delete from org_members where org_id = '${ORG.id}'`);
	await db.execute(`delete from organizations where id = '${ORG.id}'`);
}
test.beforeEach(cleanup);
test.afterAll(cleanup);

async function note(request: APIRequestContext, title: string, content: string, ext = 'md') {
	const res = await request.post('/api/notes', {
		headers: asOwner,
		data: { title: `${MARK} ${title}`, content, file_extension: ext }
	});
	expect(res.status(), await res.text()).toBeLessThan(300);
	return String((await res.json()).publicId);
}

/** A PNG with a black square in it: a drawn mark, as far as the server can tell. */
function mark(): Buffer {
	const crcOf = (b: Buffer) => {
		let c = ~0;
		for (const x of b) {
			c ^= x;
			for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
		}
		return ~c >>> 0;
	};
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crcOf(body), body.length + 4);
		return out;
	};
	const size = 40;
	const head = Buffer.alloc(13);
	head.writeUInt32BE(size, 0);
	head.writeUInt32BE(size, 4);
	head.set([8, 6, 0, 0, 0], 8);
	const rows = Buffer.alloc(size * (1 + size * 4));
	for (let y = 10; y < 30; y++)
		for (let x = 10; x < 30; x++) rows[y * (1 + size * 4) + 1 + x * 4 + 3] = 255;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', head),
		chunk('IDAT', deflateSync(rows)),
		chunk('IEND', Buffer.alloc(0))
	]);
}
const sign = (request: APIRequestContext, id: string, fields: Record<string, string>, ip: string) =>
	request.post(`/api/notes/${id}/sign`, {
		headers: { origin: BASE_URL, 'cf-connecting-ip': ip },
		multipart: { ...fields, signature: { name: 's.png', mimeType: 'image/png', buffer: mark() } }
	});

test.describe('device login', () => {
	const start = async (request: APIRequestContext, ip: string) => {
		const res = await request.post('/api/cli/login', {
			headers: { 'cf-connecting-ip': ip, 'cf-ipcity': 'Oslo', 'cf-ipcountry': 'NO' }
		});
		const body = await res.text();
		const get = (k: string) => body.match(new RegExp(`^${k}=(.*)$`, 'm'))![1];
		const url = new URL(get('url'));
		return { device: get('device'), code: get('code'), path: url.pathname + url.search };
	};
	const poll = async (request: APIRequestContext, device: string) =>
		(
			await request.post('/api/cli/token', { headers: { origin: BASE_URL }, form: { device } })
		).status();
	const allow = (
		request: APIRequestContext,
		path: string,
		form: Record<string, string>,
		ip: string
	) =>
		request.post(path.replace('?', '?/allow&'), {
			headers: { ...cookieOf(OWNER.session), origin: BASE_URL, 'cf-connecting-ip': ip },
			form,
			maxRedirects: 0
		});

	test('a link someone sends you can’t be allowed with one click', async ({ request }) => {
		const { device, code, path } = await start(request, '198.51.100.7');
		const see = async (p: string) =>
			(
				await request.get(p, {
					headers: { ...cookieOf(OWNER.session), 'cf-connecting-ip': '203.0.113.5' }
				})
			).text();
		const page = await see(path);
		expect(page).toContain('different network');
		expect(page).toContain('Oslo, NO');
		// Taking the signed part off, or editing it, doesn't make the warning go away.
		expect(await see(`/device?code=${code}`)).toContain('different network');
		expect(await see(path.replace(/from=./, 'from=X'))).toContain('different network');

		await allow(request, path, { code }, '203.0.113.5');
		await allow(request, path, { typed: '1', code: 'BBBB-BBBB' }, '203.0.113.5');
		expect(await poll(request, device)).toBe(202);

		// On a server or a phone, the owner of the terminal types its code.
		await allow(request, path, { typed: '1', code }, '203.0.113.5');
		expect(await poll(request, device)).toBe(200);
	});

	test('your own link on your own network still takes one click', async ({ request }) => {
		const { device, code, path } = await start(request, '2001:db8:5:6::1');
		const same = '2001:db8:5:6:abcd::9';
		const page = await (
			await request.get(path, {
				headers: { ...cookieOf(OWNER.session), 'cf-connecting-ip': same }
			})
		).text();
		expect(page).toContain(code);
		expect(page).not.toContain('different network');
		await allow(request, path, { code }, same);
		expect(await poll(request, device)).toBe(200);
	});

	test('the code can be typed on the page itself', async ({ page, context, request }) => {
		const { device, code, path } = await start(request, '198.51.100.8');
		await context.addCookies([
			{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
		]);
		await page.goto(path);
		await page.getByLabel('Type the code').fill(code.toLowerCase().replace('-', ' '));
		await page.getByRole('button', { name: 'Allow' }).click();
		await expect(page.getByRole('heading', { name: 'Connected' })).toBeVisible();
		expect(await poll(request, device)).toBe(200);
	});
});

test.describe('signers', () => {
	const contract = `---\nmdpubs-sign: true\nmdpubs-history: public\nmdpubs-signers:\n  - Ana Signer <${ANA}>\n  - ${BEN}\n---\n\nWe agree.\n`;

	test('someone with the link never gets a signer’s email', async ({ request }) => {
		const md = await note(request, 'contract', contract);
		await request.put(`/api/notes/${md}`, {
			headers: asOwner,
			data: { title: `${MARK} contract`, content: contract.replace('agree', 'all agree') }
		});
		const html = await note(
			request,
			'html contract',
			`<!-- mdpubs-sign: true -->\n<!-- mdpubs-signer: Ana Signer <${ANA}> -->\n<p>We agree.</p>`,
			'html'
		);
		const signed = await sign(request, md, { email: ANA, signerIndex: '0' }, '192.0.2.40');
		expect(signed.status(), await signed.text()).toBe(200);
		expect(await signed.text()).not.toContain(ANA);
		for (const path of [
			`/api/notes/${md}`,
			`/api/notes/${md}?parse=markdown`,
			`/api/notes/${md}?version=1`,
			`/api/notes/${md}/versions?diffs=true`,
			`/api/notes/${md}/diff?from=1&to=2`,
			`/api/notes/${md}/sign`,
			`/api/notes/${md}/sign/audit`,
			`/${md}`,
			`/api/notes/${html}`,
			`/api/notes/${html}/raw`,
			`/api/notes/${html}/sign`,
			`/${html}`
		]) {
			for (const headers of [{}, asMember]) {
				const res = await request.get(path, { headers });
				expect(res.status(), path).toBe(200);
				const body = await res.text();
				expect(body, path).not.toContain(ANA);
				expect(body, path).not.toContain(BEN);
			}
		}
		// The author still gets them, whole, so a pull and push keeps them.
		const own = await (await request.get(`/api/notes/${md}`, { headers: asOwner })).text();
		expect(own).toContain(ANA);
		const state = await (await request.get(`/api/notes/${md}/sign`, { headers: asOwner })).json();
		expect(state.signers.map((s: { email: string }) => s.email)).toEqual([ANA, BEN]);
		expect(state.contentMatches).toBe(true);
	});

	test('a diff that starts inside the guest list hides the guests too', async ({ request }) => {
		const guests = Array.from({ length: 6 }, (_, i) => `  - guest${i}@example.test`).join('\n');
		const text = (last: string) =>
			`---\nmdpubs-history: public\nmdpubs-guests:\n${guests}\n---\n\n${last}\n`;
		const id = await note(request, 'guest diff', text('One.'));
		await request.put(`/api/notes/${id}`, {
			headers: asOwner,
			data: { title: `${MARK} guest diff`, content: text('Two.') }
		});
		for (const path of ['versions?diffs=true', 'diff?from=1&to=2']) {
			const body = await (await request.get(`/api/notes/${id}/${path}`)).text();
			expect(body, path).toContain('Two.');
			expect(body, path).not.toMatch(/guest\d@example/);
		}
	});

	test('a signer types their own email, and nobody else’s works', async ({ page, request }) => {
		const id = await note(request, 'ask', contract);
		const wrong = await sign(request, id, { email: BEN, signerIndex: '0' }, '192.0.2.41');
		expect(wrong.status()).toBe(409);

		await page.goto(`/${id}`, { waitUntil: 'networkidle' });
		await page.getByTitle('Sign this document').click();
		const box = page.getByRole('dialog');
		await expect(box.getByText('a•••@example.test').first()).toBeVisible();
		const pad = await box.locator('canvas').boundingBox();
		await page.mouse.move(pad!.x + 20, pad!.y + 20);
		await page.mouse.down();
		await page.mouse.move(pad!.x + 120, pad!.y + 60, { steps: 8 });
		await page.mouse.up();
		const submit = box.getByRole('button', { name: /^Sign/ }).last();
		await submit.click();
		await expect(box.getByText('Please enter the email')).toBeVisible();
		await box.getByLabel(/Your email/).fill(ANA);
		await submit.click();
		await expect
			.poll(
				async () =>
					(await db.execute(`select signer_email as e from signatures order by id desc limit 1`))
						.rows[0]?.e
			)
			.toBe(ANA);
	});

	test('a refused try doesn’t freeze the document', async ({ request }) => {
		const id = await note(
			request,
			'freeze',
			contract.replace('mdpubs-history: public', 'mdpubs-signer-fields:\n  - Title')
		);
		// Out of turn, then in turn with a required field missing.
		for (const f of [
			{ email: BEN, signerIndex: '1' },
			{ email: ANA, signerIndex: '0' }
		])
			expect((await sign(request, id, f, '192.0.2.42')).status()).toBe(409);
		const rows = await db.execute({
			sql: `select 1 from signature_requests where note_id = (select id from notes where public_id = ?)`,
			args: [id]
		});
		expect(rows.rows.length).toBe(0);
	});

	test('guesses at a signer’s email run out', async ({ request }) => {
		const id = await note(request, 'guess', contract);
		let last = 0;
		for (let i = 0; i < 17; i++)
			last = (
				await sign(request, id, { email: `x${i}@example.test`, signerIndex: '0' }, '192.0.2.43')
			).status();
		expect(last).toBe(429);
	});
});

test.describe('company invites', () => {
	const memberOf = async (userId: string) =>
		(
			await db.execute({
				sql: 'select role from org_members where org_id = ? and user_id = ?',
				args: [ORG.id, userId]
			})
		).rows[0]?.role;
	const invite = (request: APIRequestContext, email: string) =>
		request.post(`/api/org/${ORG.id}/members`, {
			headers: { ...cookieOf(OWNER.session), origin: BASE_URL },
			data: { email, role: 'member' }
		});
	test.beforeEach(async () => {
		await db.execute({
			sql: `insert into organizations (id, slug, name) values (?, ?, ?)`,
			args: [ORG.id, ORG.slug, ORG.name]
		});
		await db.execute({
			sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, 'owner')`,
			args: [`${ORG.id}-o`, ORG.id, OWNER.id]
		});
	});

	test('nobody is in a company until they accept', async ({ page, context, request }) => {
		const res = await invite(request, MEMBER.email.toUpperCase());
		expect((await res.json()).status).toBe('invited');
		expect(await memberOf(MEMBER.id)).toBeUndefined();

		// Someone else can't answer it.
		const [row] = (await db.execute(`select id from org_invites where org_id = '${ORG.id}'`)).rows;
		const other = await request.post('/api/invites', {
			headers: { ...cookieOf(OWNER.session), origin: BASE_URL },
			data: { inviteId: String(row.id), accept: true }
		});
		expect(other.status()).toBe(404);

		await context.addCookies([
			{ name: 'auth-session', value: MEMBER.session, domain: 'localhost', path: '/' }
		]);
		await page.goto('/notes', { waitUntil: 'networkidle' });
		const card = page.getByRole('region', { name: `Invite from ${ORG.name}` });
		await expect(card).toContainText(OWNER.email);
		expect(await memberOf(MEMBER.id)).toBeUndefined();
		await card.getByRole('button', { name: 'Accept' }).click();
		await expect(card).toBeHidden();
		expect(await memberOf(MEMBER.id)).toBe('member');
	});

	test('declining leaves them out', async ({ request }) => {
		await invite(request, MEMBER.email);
		const [row] = (await db.execute(`select id from org_invites where org_id = '${ORG.id}'`)).rows;
		const answer = (accept: boolean) =>
			request.post('/api/invites', {
				headers: { ...cookieOf(MEMBER.session), origin: BASE_URL },
				data: { inviteId: String(row.id), accept }
			});
		expect((await answer(false)).status()).toBe(200);
		expect((await answer(true)).status()).toBe(404);
		expect(await memberOf(MEMBER.id)).toBeUndefined();
	});
});

test('a stranger with an account can’t give a new address access by tagging it', async ({
	request
}) => {
	const id = await note(request, 'tag', '---\nmdpubs-comments: true\n---\n\nPublic line here.\n');
	const tag = (headers: Record<string, string>) =>
		request.post(`/api/notes/${id}/comments`, {
			headers,
			data: {
				body: 'cc @newcomer@example.test',
				anchor: {
					kind: 'text',
					tag: 'p',
					index: 0,
					text: 'Public line here.',
					quote: 'Public line here.'
				}
			}
		});
	expect((await tag(asMember)).status()).toBe(403);
	const guests = async () =>
		(
			await db.execute({
				sql: `select 1 from note_guests where note_id = (select id from notes where public_id = ?)`,
				args: [id]
			})
		).rows.length;
	expect(await guests()).toBe(0);
	expect((await tag(asOwner)).status()).toBe(201);
	expect(await guests()).toBe(1);
});
