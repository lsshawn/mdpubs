/**
 * A company's own look: a stylesheet (`mdpubs-style`), fonts, raw notes
 * (`mdpubs-raw`), paper margins, and embedding for an owner with no API key.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const auth = (session: string) => ({ authorization: `Bearer ${session}` });
const ORG = { id: 'e2e-style-org', slug: 'e2e-styleco' };
const MARK = 'e2e-style';

async function cleanup() {
	const mine = `select id from notes where org_id = '${ORG.id}'`;
	for (const [t, c] of [
		['note_props', 'note_id'],
		['note_links', 'from_note_id'],
		['note_versions', 'note_id']
	])
		await db.execute(`delete from ${t} where ${c} in (${mine})`);
	await db.execute(`delete from notes where org_id = '${ORG.id}'`);
	await db.execute(
		`delete from org_block_versions where block_id in (select id from org_blocks where org_id = '${ORG.id}')`
	);
	await db.execute(`delete from org_blocks where org_id = '${ORG.id}'`);
	await db.execute(`delete from org_members where org_id = '${ORG.id}'`);
	await db.execute(`delete from organizations where id = '${ORG.id}'`);
}

test.beforeAll(async () => {
	await cleanup();
	await db.execute({
		sql: `insert into organizations (id, slug, name) values (?, ?, 'Style Co')`,
		args: [ORG.id, ORG.slug]
	});
	await db.execute({
		sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, 'owner')`,
		args: [`${ORG.id}-owner`, ORG.id, OWNER.id]
	});
});
test.afterAll(cleanup);

const saveCss = (request: APIRequestContext, name: string, content: string) =>
	request.put(`/api/orgs/${ORG.slug}/blocks/${name}`, {
		headers: auth(OWNER.session),
		data: { content }
	});

async function publish(request: APIRequestContext, frontmatter: string, body: string) {
	const res = await request.post('/api/notes', {
		headers: auth(OWNER.session),
		multipart: {
			title: `${MARK} doc`,
			file_extension: 'md',
			content: `---\ntitle: ${MARK} doc\nmdpubs-company: ${ORG.slug}\n${frontmatter}\n---\n\n${body}`
		}
	});
	expect(res.ok(), await res.text()).toBeTruthy();
	return (await res.json()).publicId as string;
}

const BODY =
	'<section class="page"><h2>Results</h2><table class="t"><tbody><tr><td>One</td><td>Two</td></tr></tbody></table><img class="mid" src="/favicon.png" alt="logo"></section>';

test('a stylesheet styles the document and nothing around it', async ({ page, request }) => {
	const res = await saveCss(
		request,
		'report-css',
		`body { color: rgb(1, 2, 3) }
		 h2, button { color: rgb(200, 0, 0); text-transform: uppercase }
		 .t { border: 5px solid rgb(0, 0, 200) }
		 .x { position: fixed; background: url(https://evil.example/x.png) }
		 ~ div, + div { display: none }`
	);
	expect(res.status()).toBe(200);
	const { dropped } = await res.json();
	expect(dropped).toHaveLength(3);
	expect(dropped.join()).toContain('position: fixed');

	const id = await publish(request, 'mdpubs-style: report', BODY);
	const asked: string[] = [];
	page.on('request', (r) => asked.push(r.url()));
	await page.goto(`/${id}`);
	const doc = page.locator('article');
	await expect(doc.locator('h2')).toHaveCSS('color', 'rgb(200, 0, 0)');
	await expect(doc.locator('.t')).toHaveCSS('border-top-width', '5px');
	await expect(doc).toHaveCSS('color', 'rgb(1, 2, 3)');
	// The page's own title and buttons keep theirs.
	await expect(page.locator('header h1')).not.toHaveCSS('color', 'rgb(1, 2, 3)');
	const button = page.locator('button:visible').first();
	await expect(button).not.toHaveCSS('text-transform', 'uppercase');
	expect(asked.filter((u) => u.includes('evil.example'))).toEqual([]);

	// An edit reaches the document at once.
	await saveCss(request, 'report-css', 'h2 { color: rgb(0, 128, 0) }');
	await page.reload();
	await expect(doc.locator('h2')).toHaveCSS('color', 'rgb(0, 128, 0)');
});

test('a raw note keeps its own tables and images, edge to edge', async ({ page, request }) => {
	await saveCss(request, 'plain-css', '.t { width: 300px } .mid { margin: 0 auto }');
	const plain = await publish(request, 'mdpubs-style: plain', BODY);
	const raw = await publish(
		request,
		'mdpubs-style: plain\nmdpubs-raw: true\nmdpubs-header: none',
		BODY
	);
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto(`/${plain}`);
	await expect(page.locator('article .t')).toHaveCSS('display', 'block');
	await page.goto(`/${raw}`);
	const t = page.locator('article .t');
	await expect(t).toHaveCSS('display', 'table');
	expect((await t.boundingBox())!.width).toBe(300);
	const box = (await page.locator('article .page').boundingBox())!;
	expect([box.x, box.width]).toEqual([0, 390]);
});

test('a stylesheet belongs to its company; a marker cannot print it', async ({ page, request }) => {
	await saveCss(request, 'report-css', 'h2 { color: rgb(9, 9, 9) }');
	const id = await publish(
		request,
		'mdpubs-style: report',
		`<!-- mdpubs-block: report-css -->\n\n${BODY}`
	);
	await db.execute(`update notes set org_id = null where public_id = '${id}'`);
	await page.goto(`/${id}`);
	await expect(page.locator('article h2')).not.toHaveCSS('color', 'rgb(9, 9, 9)');
	await expect(page.locator('article')).not.toContainText('rgb(9');
	await db.execute(`delete from notes where public_id = '${id}'`);
	expect(
		(
			await request.put(`/api/orgs/${ORG.slug}/blocks/report-css`, {
				headers: auth(MEMBER.session),
				data: { content: 'h2{}' }
			})
		).status()
	).toBe(404);
});

test('fonts: members upload WOFF2, any page can load it', async ({ request }) => {
	const url = `/api/orgs/${ORG.slug}/fonts`;
	const file = (buffer: Buffer, name = 'Brand Sans.woff2') => ({
		file: { name, mimeType: 'font/woff2', buffer }
	});
	const good = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(200, 1)]);
	const up = (session: string, multipart: ReturnType<typeof file>) =>
		request.post(url, { headers: auth(session), multipart });
	expect((await request.post(url, { multipart: file(good) })).status()).toBe(401);
	expect((await up(MEMBER.session, file(good))).status()).toBe(404);
	expect((await up(OWNER.session, file(Buffer.from('<html><script>')))).status()).toBe(400);
	expect(
		(await up(OWNER.session, file(Buffer.concat([good, Buffer.alloc(1024 * 1024)])))).status()
	).toBe(400);

	const font = await (await up(OWNER.session, file(good))).json();
	expect(font.url).toMatch(/\/org-fonts\/e2e-style-org\/brand-sans-[0-9a-f]{12}\.woff2$/);
	expect(font.css).toContain('@font-face');
	// The rule it hands back is one a stylesheet accepts.
	const saved = await saveCss(request, 'font-css', font.css);
	expect((await saved.json()).dropped).toEqual([]);
	const { fonts } = await (await request.get(url, { headers: auth(OWNER.session) })).json();
	expect(fonts).toHaveLength(1);

	const res = await request.get(new URL(font.url).pathname, {
		headers: { host: 'img.mdpubs.com' }
	});
	expect(res.status()).toBe(200);
	expect(res.headers()['access-control-allow-origin']).toBe('*');
	expect(res.headers()['content-type']).toBe('font/woff2');
});

test('paper: a full-bleed page, then pages with a header', async ({ page, request }) => {
	await saveCss(
		request,
		'paper-css',
		`@page bleed { margin: 0; @top-left { content: none } @bottom-right { content: none } }
		 .cover { page: bleed; height: 297mm; background: rgb(35, 69, 47); color: #fff }
		 .text { padding: 0 16mm }`
	);
	const id = await publish(
		request,
		'mdpubs-style: paper\nmdpubs-raw: true\nmdpubs-header: none\nmdpubs-print:\n  margin: 16mm 0\n  header: Style Co report',
		`<section class="cover">Cover words</section><section class="text">${'<p>Body words go on for a while here.</p>'.repeat(70)}</section>`
	);
	await page.goto(`/${id}`, { waitUntil: 'networkidle' });
	mkdirSync('e2e/.tmp/results', { recursive: true });
	const file = 'e2e/.tmp/results/style.pdf';
	writeFileSync(
		file,
		await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })
	);
	const text = (p: number) =>
		execFileSync('pdftotext', ['-layout', '-f', `${p}`, '-l', `${p}`, file, '-']).toString();
	expect(text(1)).toContain('Cover words');
	expect(text(1)).not.toContain('Style Co report');
	expect(text(1)).not.toContain('Body words');
	expect(text(2)).toContain('Style Co report');
	expect(text(2)).toContain('Body words');
	// The cover is green up to the paper's edge: no white margin.
	const ppm = execFileSync('pdftoppm', ['-r', '20', '-f', '1', '-l', '1', file]);
	const [, w, h] = ppm
		.subarray(0, 20)
		.toString('latin1')
		.match(/^P6\s(\d+)\s(\d+)\s/)!
		.map(Number);
	const rgb = (x: number, y: number) => {
		const at = ppm.length - (h - y) * w * 3 + x * 3;
		return [...ppm.subarray(at, at + 3)];
	};
	for (const [x, y] of [
		[1, 1],
		[w - 2, 1],
		[1, h - 2],
		[w - 2, h - 2]
	])
		expect(rgb(x, y), `${x},${y}`).toEqual([35, 69, 47]);
});

test('an owner with no API key can embed a note', async ({ page, request }) => {
	const [had] = (await db.execute(`select api_key from users where id = '${OWNER.id}'`)).rows;
	await db.execute(`update users set api_key = null where id = '${OWNER.id}'`);
	try {
		const id = await publish(request, 'mdpubs-is-private: true', BODY);
		expect((await page.goto(`/${id}`))!.status()).toBe(403);
		const res = await request.post(`/api/notes/${id}/embed`, {
			headers: auth(OWNER.session),
			data: { viewer: { id: 'u1', name: 'Priya Shah' } }
		});
		expect(res.status(), await res.text()).toBe(200);
		const { token } = await res.json();
		const read = (t: string) =>
			request.get(`/api/notes/${id}`, { headers: { 'x-embed-token': t } }).then((r) => r.status());
		expect(await read(token)).toBe(200);
		expect(await read(token.slice(0, -2) + 'xx')).not.toBe(200);
		await page.goto(`/${id}?embed=${token}`);
		await expect(page.locator('article h2')).toHaveText('Results');
		// Their PDF is made with the same token.
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Print or save as PDF' }).first().hover();
		await expect(page.locator('a[download][href*="/api/pdf/"]').first()).toHaveAttribute(
			'href',
			new RegExp(`embed=${token}`)
		);
	} finally {
		await db.execute({
			sql: `update users set api_key = ? where id = ?`,
			args: [had.api_key, OWNER.id]
		});
	}
});
