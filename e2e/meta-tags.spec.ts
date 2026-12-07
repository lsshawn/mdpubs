/**
 * Pages that write their own social meta must not also get the site-wide set
 * from +layout.svelte. svelte:head does not dedupe the og: and twitter: tags,
 * so both end up in the HTML and a link preview can pick the wrong one — the
 * layout's generic "MdPubs" one instead of the page's.
 */
import { test, expect } from '@playwright/test';

const OWN_META = [
	'/mcp',
	'/guides',
	'/guides/e-signature-mcp-server',
	'/alternatives',
	'/templates'
];

for (const path of OWN_META) {
	test(`${path} ships one of each social tag`, async ({ page }) => {
		await page.goto(path);

		for (const sel of [
			'meta[property="og:title"]',
			'meta[property="og:description"]',
			'meta[property="og:url"]',
			'meta[property="og:image"]',
			'meta[name="robots"]',
			'meta[name="description"]'
		]) {
			await expect(page.locator(sel), `${path} ${sel}`).toHaveCount(1);
		}

		// The page's own title, not the layout's site-wide one.
		await expect(page.locator('meta[property="og:title"]')).not.toHaveAttribute(
			'content',
			'MdPubs'
		);
	});
}

test('a page without its own meta still gets the site-wide set', async ({ page }) => {
	// The login screen writes no meta of its own, so the layout must supply it —
	// the guard must not strip tags from pages that are not in OWN_META.
	await page.goto('/login');
	await expect(page.locator('meta[property="og:title"]')).toHaveCount(1);
	await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
});
