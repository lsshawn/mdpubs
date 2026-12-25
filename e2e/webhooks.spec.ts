/**
 * Outgoing webhooks, the owner reaching embed-only comments with a key, and the
 * MCP comment tools: against the dev server, the throwaway database and a
 * receiver started here on localhost.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { createClient } from '@libsql/client';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';
import { verifySignature } from '../src/lib/helpers/webhook.ts';

const db = createClient({ url: DB_URL });
const asOwner = { authorization: `Bearer ${OWNER.session}` };

type Payload = {
	note: { id: string };
	data: { comment: Record<string, unknown> & { quote: string; noteVersion: number } };
};
type Got = { path: string; event: string; signature: string | null; raw: string; body: Payload };
let got: Got[] = [];
let server: Server;
let hookUrl = '';

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
	server = createServer((req, res) => {
		let raw = '';
		req.on('data', (c) => (raw += c));
		req.on('end', () => {
			got.push({
				path: req.url ?? '',
				event: String(req.headers['x-mdpubs-event']),
				signature: (req.headers['x-mdpubs-signature'] as string) ?? null,
				raw,
				body: JSON.parse(raw)
			});
			res.writeHead(200).end('ok');
		});
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	const addr = server.address();
	hookUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/hook`;
	await db.execute(`delete from webhooks`);
	await db.execute(`delete from note_comments`);
});

test.afterAll(async () => {
	await db.execute(`delete from webhooks`);
	await db.execute(`delete from org_members where org_id = 'e2e-org'`);
	await db.execute(`delete from notes where public_id = 'e2e-org-note'`);
	await db.execute(`delete from organizations where id = 'e2e-org'`);
	server.close();
});

async function addHook(request: APIRequestContext, data: Record<string, unknown>) {
	const res = await request.post('/api/webhooks', { headers: asOwner, data });
	expect(res.status(), await res.text()).toBe(201);
	return res.json();
}

async function mcp(request: APIRequestContext, name: string, args: Record<string, unknown>) {
	const res = await request.post('/mcp', {
		headers: asOwner,
		data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
	});
	expect(res.status()).toBe(200);
	const out = (await res.json()).result;
	return { text: out.content[0].text as string, isError: !!out.isError };
}

const anchor = {
	v: 1,
	kind: 'block',
	index: 1,
	tag: 'p',
	text: 'Payment is due within fourteen days of each invoice being issued. Late invoices pause the work until they are settled.',
	heading: 'Scope of work'
};

test('a comment reaches the webhook, signed, with the passage it is on', async ({ request }) => {
	const hook = await addHook(request, { url: hookUrl, events: ['comment.created'] });
	expect(hook.secret).toMatch(/^whsec_/);
	const listed = await (await request.get('/api/webhooks', { headers: asOwner })).json();
	expect(listed.webhooks[0].secret).toBeUndefined();

	got = [];
	const posted = await request.post('/api/notes/e2e-public/comments', {
		data: { body: 'Can we make it thirty days?', name: 'Maya Lin', anchor }
	});
	expect(posted.status()).toBe(201);

	await expect.poll(() => got.length).toBe(1);
	const [call] = got;
	expect(call.event).toBe('comment.created');
	expect(verifySignature(hook.secret, call.signature, call.raw)).toBe(true);
	expect(verifySignature('wrong', call.signature, call.raw)).toBe(false);
	expect(call.body.note.id).toBe('e2e-public');
	expect(call.body.data.comment).toMatchObject({
		body: 'Can we make it thirty days?',
		author: 'Maya Lin',
		heading: 'Scope of work',
		resolved: false,
		byOwner: false
	});
	expect(call.body.data.comment.quote).toContain('Payment is due');

	const ping = await (
		await request.post(`/api/webhooks/${hook.id}/ping`, { headers: asOwner })
	).json();
	expect(ping).toMatchObject({ ok: true, status: 200 });
	await request.delete(`/api/webhooks/${hook.id}`, { headers: asOwner });
});

test('a hook with a tag hears nothing from notes without it', async ({ request }) => {
	await addHook(request, { url: hookUrl, tag: 'cgpt-aisr' });
	got = [];
	await request.post('/api/notes/e2e-public/comments', {
		data: { body: 'Untagged note', name: 'Maya Lin', anchor }
	});
	await new Promise((r) => setTimeout(r, 1500));
	expect(got).toHaveLength(0);
	await db.execute(`delete from webhooks`);
});

test('Claude reads, answers and resolves comments through MCP', async ({ request }) => {
	await addHook(request, { url: hookUrl });
	const root = await (
		await request.post('/api/notes/e2e-public/comments', {
			data: { body: 'Is the deposit refundable?', name: 'Sam Guest', anchor }
		})
	).json();

	const list = await mcp(request, 'list_comments', { id: 'e2e-public' });
	expect(list.text).toContain(`[${root.id}]`);
	expect(list.text).toContain('Sam Guest');
	expect(list.text).toContain('Is the deposit refundable?');
	expect(list.text).toContain('Payment is due');

	got = [];
	const reply = await mcp(request, 'reply_to_comment', {
		id: 'e2e-public',
		comment_id: root.id,
		body: 'Yes, until work starts.'
	});
	expect(reply.isError, reply.text).toBe(false);
	await expect.poll(() => got.map((g) => g.event)).toEqual(['comment.replied']);
	expect(got[0].body.data.comment).toMatchObject({ threadId: root.id, byOwner: true });

	got = [];
	expect(
		(await mcp(request, 'resolve_comment', { id: 'e2e-public', comment_id: root.id })).text
	).toBe('Thread resolved.');
	await expect.poll(() => got.map((g) => g.event)).toEqual(['comment.resolved']);
	// Resolving again changes nothing, so nothing is sent.
	got = [];
	await mcp(request, 'resolve_comment', { id: 'e2e-public', comment_id: root.id });
	await new Promise((r) => setTimeout(r, 1000));
	expect(got).toHaveLength(0);

	expect((await mcp(request, 'list_comments', { id: 'e2e-public' })).text).not.toContain(root.id);
	expect(
		(await mcp(request, 'list_comments', { id: 'e2e-public', include_resolved: true })).text
	).toContain(`[${root.id}] RESOLVED`);
	await db.execute(`delete from webhooks`);
});

test('an embedded reader is named in the webhook, and the owner key reaches their comment', async ({
	request
}) => {
	await addHook(request, { url: hookUrl, events: ['comment.created'] });
	// Embed tokens are signed with the owner's API key.
	await db.execute({
		sql: `update users set api_key = ? where id = ?`,
		args: ['e2e-key-hash', OWNER.id]
	});
	const embed = await (
		await request.post('/api/notes/e2e-off/embed', {
			headers: asOwner,
			data: { viewer: { id: 'cgpt:7', name: 'Ana Client' }, comments: true }
		})
	).json();
	expect(embed.token).toBeTruthy();

	got = [];
	const posted = await request.post('/api/notes/e2e-off/comments', {
		headers: { 'x-embed-token': embed.token },
		data: { body: 'Board figure looks old', anchor }
	});
	expect(posted.status(), await posted.text()).toBe(201);
	await expect.poll(() => got.length).toBe(1);
	expect(got[0].body.data.comment).toMatchObject({ author: 'Ana Client', viewerId: 'cgpt:7' });
	expect(got[0].body.data.comment.noteVersion).toBeGreaterThan(0);

	// e2e-off has no mdpubs-comments frontmatter: a visitor sees nothing...
	const anon = await (await request.get('/api/notes/e2e-off/comments')).json();
	expect(anon.enabled).toBe(false);
	// ...the owner's key sees the embedded reader's comment, with who they are over there.
	const owner = await (
		await request.get('/api/notes/e2e-off/comments', { headers: asOwner })
	).json();
	expect(owner.comments).toHaveLength(1);
	expect(owner.comments[0]).toMatchObject({ authorName: 'Ana Client', viewerId: 'cgpt:7' });
	await db.execute({ sql: `update users set api_key = null where id = ?`, args: [OWNER.id] });
});

test('a webhook to plain http on another host is refused', async ({ request }) => {
	const res = await request.post('/api/webhooks', {
		headers: asOwner,
		data: { url: 'http://example.com/hook' }
	});
	expect(res.status()).toBe(400);
});

/** A company the owner runs and the member belongs to, with one note the member published under it. */
async function seedCompany() {
	const now = Math.floor(Date.now() / 1000);
	await db.execute({
		sql: `insert or ignore into organizations (id, slug, name, created_at) values ('e2e-org', 'acme-e2e', 'Acme', ?)`,
		args: [now]
	});
	for (const [id, user, role] of [
		['m-owner', OWNER.id, 'owner'],
		['m-member', MEMBER.id, 'member']
	]) {
		await db.execute({
			sql: `insert or ignore into org_members (id, org_id, user_id, role, created_at) values (?, 'e2e-org', ?, ?, ?)`,
			args: [id, user, role, now]
		});
	}
	await db.execute({
		sql: `insert or ignore into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private, org_id)
		      select 'e2e-org-note', ?, title, content, file_extension, 1, created_at, updated_at, '[]', 0, 'e2e-org'
		      from notes where public_id = 'e2e-public'`,
		args: [MEMBER.id]
	});
}

test("a company's hook hears its notes, whoever wrote them; a personal hook hears the rest", async ({
	request
}) => {
	await db.execute(`delete from webhooks`);
	await seedCompany();
	// A key limited to the company, as CarbonGPT would hold.
	const keyRes = await request.post('/api/orgs/acme-e2e/keys', {
		headers: asOwner,
		data: { name: 'CarbonGPT' }
	});
	expect(keyRes.status(), await keyRes.text()).toBe(201);
	const asCompany = { 'x-api-key': (await keyRes.json()).key };

	const made = await request.post('/api/orgs/acme-e2e/webhooks', {
		headers: asCompany,
		data: { url: hookUrl.replace('/hook', '/company'), events: ['comment.created'] }
	});
	expect(made.status(), await made.text()).toBe(201);
	expect((await made.json()).secret).toMatch(/^whsec_/);
	await addHook(request, {
		url: hookUrl.replace('/hook', '/personal'),
		events: ['comment.created']
	});

	// The company key can't reach personal hooks, and a plain member can't reach the company's.
	expect((await request.get('/api/webhooks', { headers: asCompany })).status()).toBe(403);
	expect(
		(
			await request.get('/api/orgs/acme-e2e/webhooks', {
				headers: { authorization: `Bearer ${MEMBER.session}` }
			})
		).status()
	).toBe(404);
	const listed = await (
		await request.get('/api/orgs/acme-e2e/webhooks', { headers: asCompany })
	).json();
	expect(listed.webhooks.map((h: { url: string }) => h.url)).toEqual([
		hookUrl.replace('/hook', '/company')
	]);

	got = [];
	await request.post('/api/notes/e2e-org-note/comments', {
		data: { body: 'On the company note', name: 'Maya Lin', anchor }
	});
	await expect.poll(() => got.map((g) => g.path)).toEqual(['/company']);
	expect(got[0].body.note.id).toBe('e2e-org-note');

	got = [];
	await request.post('/api/notes/e2e-public/comments', {
		data: { body: 'On a personal note', name: 'Maya Lin', anchor }
	});
	await expect.poll(() => got.map((g) => g.path)).toEqual(['/personal']);
	await db.execute(`delete from webhooks`);
});

test('an owner adds, pings and removes a company webhook on the company page', async ({ page }) => {
	await seedCompany();
	await page
		.context()
		.addCookies([{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }]);
	await page.goto('/orgs/e2e-org');
	const section = page.locator('#webhooks');
	await expect(section.getByRole('heading', { name: 'Webhooks' })).toBeVisible();

	await section.getByLabel('URL').fill(hookUrl);
	await section.getByLabel('Only notes tagged (optional)').fill('client-reports');
	await section.getByLabel('All events').uncheck();
	await section.getByLabel('comment.created').check();
	await section.getByLabel('comment.replied').check();
	await section.getByRole('button', { name: 'Add webhook' }).click();

	const secret = section.getByTestId('webhook-secret');
	await expect(secret).toContainText('whsec_');
	const row = section.getByTestId('webhook-row');
	await expect(row).toContainText(hookUrl);
	await expect(row).toContainText('comment.created, comment.replied');
	await expect(row).toContainText('client-reports');
	await page.screenshot({ path: 'e2e/.tmp/org-webhooks.png', fullPage: true });

	got = [];
	await row.getByRole('button', { name: 'Ping' }).click();
	await expect(row).toContainText('Ping: Answered 200');
	expect(got.map((g) => g.event)).toEqual(['ping']);

	// Reloaded, the hook is there and the secret is not.
	await page.reload();
	await expect(section.getByTestId('webhook-row')).toContainText(hookUrl);
	await expect(section.getByTestId('webhook-secret')).toHaveCount(0);

	// The page has to be live, or the click does nothing.
	await page.waitForLoadState('networkidle');
	page.once('dialog', (d) => d.accept());
	await section.getByTestId('webhook-row').getByRole('button', { name: 'Remove' }).click();
	await expect(section.getByTestId('webhook-row')).toHaveCount(0);
	expect((await db.execute(`select count(*) as n from webhooks`)).rows[0].n).toBe(0);
});

test('a member who is not an admin sees no webhooks on the company page', async ({ page }) => {
	await seedCompany();
	await page
		.context()
		.addCookies([{ name: 'auth-session', value: MEMBER.session, domain: 'localhost', path: '/' }]);
	await page.goto('/orgs/e2e-org');
	await expect(page.locator('#webhooks')).toContainText(
		'Only owners and admins can manage webhooks.'
	);
	await expect(page.getByLabel('URL')).toHaveCount(0);
});
