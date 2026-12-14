/**
 * The landing page links the template, guide and comparison pages from its
 * body, not only from the footer. Google reaches those pages through the
 * sitemap and one footer link; a body section that names each page is a much
 * stronger signal, and it is how a visitor who is not ready to pay finds the
 * free templates.
 *
 * The links must be in the server-rendered HTML: a crawler that does not run
 * the scroll demo's JS still has to see them.
 */
import { test, expect } from '@playwright/test';

test('the landing body lists every template, guide and comparison page', async ({ page }) => {
	await page.goto('/');

	const body = page.locator('section.more-pages');
	await expect(body).toBeVisible();

	// Every page the hubs list, by its own link, inside the body section.
	// resolve() renders these relative to the page, as the footer links are.
	for (const href of [
		'./templates/photography-contract-template',
		'./guides/get-a-contract-signed-from-chatgpt',
		'./guides/e-signature-mcp-server',
		'./alternatives/docusign-alternative',
		'./mcp'
	]) {
		await expect(body.locator(`a[href="${href}"]`), href).toHaveCount(1);
	}

	// The lists come from the content files, so every template on the hub is
	// here too: adding one must not need a second edit on this page.
	const slugs = await body
		.locator('a[href^="./templates/"]')
		.evaluateAll((as) => as.map((a) => a.getAttribute('href')!.split('/').pop()));
	expect(slugs.length).toBeGreaterThan(1);

	await page.goto('/templates');
	const onHub = await page
		.locator('a[href^="/templates/"], a[href^="./templates/"]')
		.evaluateAll((as) => as.map((a) => a.getAttribute('href')!.split('/').pop()));
	expect(new Set(slugs)).toEqual(new Set(onHub));
});

test('the body links are in the HTML before any JS runs', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const noJs = await context.newPage();
	await noJs.goto('/');
	await expect(noJs.locator('section.more-pages a[href="./mcp"]')).toHaveCount(1);
	await expect(
		noJs.locator('section.more-pages a[href="./alternatives/pandadoc-alternative"]')
	).toHaveCount(1);
	await context.close();
});

test('each body link carries its Umami event', async ({ page }) => {
	await page.goto('/');
	const link = page.locator('section.more-pages a[href="./mcp"]');
	await expect(link).toHaveAttribute('data-umami-event', 'body-link');
	await expect(link).toHaveAttribute('data-umami-event-to', 'mcp');
});
