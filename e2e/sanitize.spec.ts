/** Raw HTML in a markdown pub is cleaned; interactive HTML goes in an embedded, sandboxed pub. */
import { test, expect } from '@playwright/test';

test('raw HTML in a markdown pub keeps its look but never runs', async ({ page }) => {
	await page.goto('/e2e-embedder');
	const raw = page.locator('#raw');
	await expect(raw).toHaveText('styled text');
	await expect(raw).toHaveCSS('color', 'rgb(15, 118, 110)');
	await expect(raw).not.toHaveAttribute('style', /url/);
	await expect(raw).not.toHaveAttribute('onmouseover', /.*/);
	await raw.hover();
	// Escaped markup the page decodes back into a tag is cleaned too: no handler survives.
	await expect(page.locator('article img[onerror]')).toHaveCount(0);
	expect(
		await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
	).toBeUndefined();
	await expect(page.locator('article script')).toHaveCount(0);
});

test('<!-- mdpubs-embed --> shows the HTML pub in a sandbox, sized to fit', async ({ page }) => {
	await page.goto('/e2e-embedder');
	const frameEl = page.locator('iframe[data-mdpubs-embed="e2e-widget"]');
	await expect(frameEl).toHaveAttribute(
		'sandbox',
		'allow-scripts allow-popups allow-popups-to-escape-sandbox'
	);
	const frame = page.frameLocator('iframe[data-mdpubs-embed="e2e-widget"]');
	// Its own script runs, and so do its handlers.
	await expect(frame.locator('#out')).toHaveText('script ran');
	await frame.locator('#go').click();
	await expect(frame.locator('#out')).toHaveText('clicked');
	// It grows to its content (900px box plus the button), from the 480px default.
	await expect.poll(async () => (await frameEl.boundingBox())!.height).toBeGreaterThan(900);
	// The text around it is still there, in order.
	await expect(page.locator('article')).toContainText('Before the widget.');
	await expect(page.locator('article')).toContainText('After the widget.');
});

test('the embed url is sandboxed even when opened on its own', async ({ request }) => {
	const res = await request.get('/api/notes/e2e-widget/raw?frame=embed');
	expect(res.status()).toBe(200);
	const csp = res.headers()['content-security-policy'];
	expect(csp).toMatch(/^sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox;/);
	expect(csp).toContain("default-src 'none'");
	expect(csp).not.toContain('allow-same-origin');
	// The standalone view still runs no scripts.
	const plain = await request.get('/api/notes/e2e-widget/raw');
	expect(plain.headers()['content-security-policy']).toContain("script-src 'none'");
});
