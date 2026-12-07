/**
 * /mcp serves two audiences at one URL: a person or crawler asking for HTML
 * gets the connect page, an MCP client posting JSON still gets the server.
 *
 * Before this page existed, GET /mcp answered 405 Method Not Allowed — the URL
 * every MCP directory listing, the /llms.txt connect line and the guides send
 * people to.
 */
import { test, expect } from '@playwright/test';

test('a visitor opening /mcp gets the connect page, not a 405', async ({ page }) => {
	const res = await page.goto('/mcp');
	expect(res?.status()).toBe(200);

	await expect(
		page.getByRole('heading', { name: 'The MdPubs MCP server', level: 1 })
	).toBeVisible();
	// The connector URL a directory listing sends people here to copy.
	await expect(page.getByText('https://mdpubs.com/mcp', { exact: true }).first()).toBeVisible();
	// Tools come from the server's own definitions.
	await expect(page.getByText('publish_document', { exact: true })).toBeVisible();
	await expect(page.getByText('signing_status', { exact: true })).toBeVisible();
});

test('the page carries the SEO tags a crawler needs', async ({ page }) => {
	await page.goto('/mcp');

	await expect(page).toHaveTitle(/MCP Server/);
	await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
		'href',
		'https://mdpubs.com/mcp'
	);
	await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'index, follow');

	const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
	expect(JSON.parse(ld ?? '{}')['@graph'][0]['@type']).toBe('SoftwareApplication');
});

test('the CTA is tracked so the funnel can see this page convert', async ({ page }) => {
	await page.goto('/mcp');
	const cta = page.locator('[data-umami-event=cta][data-umami-event-at=mcp]');
	await expect(cta).toBeVisible();
	await expect(cta).toHaveAttribute('data-umami-event-plan', 'monthly');
	// An empty href would reload this page instead of starting checkout.
	expect(await cta.getAttribute('href')).toBeTruthy();
});

test('an MCP client posting JSON still reaches the server, not the page', async ({ request }) => {
	// No token, so the server answers 401 and points at the OAuth metadata. That
	// is the MCP endpoint replying — a page would have rendered HTML instead.
	const res = await request.post('/mcp', {
		headers: { accept: 'application/json, text/event-stream' },
		data: { jsonrpc: '2.0', id: 1, method: 'initialize' }
	});

	expect(res.status()).toBe(401);
	expect(res.headers()['www-authenticate']).toContain('oauth-protected-resource');
	expect((await res.json()).error).toBe('unauthorized');
});

test('a crawler GET gets HTML, whatever Accept header it sends', async ({ request }) => {
	// SvelteKit prefers the endpoint when the request is not for text/html, so a
	// bot that sends */* (Googlebot and GPTBot both do) must still get the page.
	for (const accept of ['text/html,application/xhtml+xml', '*/*']) {
		const res = await request.get('/mcp', { headers: { accept } });
		expect(res.status(), accept).toBe(200);
		expect(res.headers()['content-type'], accept).toContain('text/html');
		expect(await res.text(), accept).toContain('The MdPubs MCP server');
	}
});

test('DELETE stays a 405 and never falls through to the page', async ({ request }) => {
	const res = await request.delete('/mcp');
	expect(res.status()).toBe(405);
	expect(res.headers()['allow']).toBe('POST');
});

test('/mcp is listed in the sitemap and open to AI crawlers in robots.txt', async ({ request }) => {
	const sitemap = await (await request.get('/sitemap.xml')).text();
	expect(sitemap).toContain('<loc>https://mdpubs.com/mcp</loc>');

	const robots = await (await request.get('/robots.txt')).text();
	expect(robots).toContain('Allow: /mcp$');

	const llms = await (await request.get('/llms.txt')).text();
	expect(llms).toContain('/mcp');
});
