/** Letterhead and the medium header, both set from frontmatter. */
import { test, expect } from '@playwright/test';

test('a letter: letterhead above a medium header', async ({ page }) => {
	await page.goto('/e2e-letter');
	const lh = page.getByTestId('letterhead');
	await expect(lh).toBeVisible();
	await expect(lh).toContainText('Example Labs Sdn. Bhd.');
	await expect(lh).toContainText('Company No. 202101012345');
	await expect(lh.getByRole('img', { name: 'Example Labs Sdn. Bhd.' })).toHaveAttribute(
		'src',
		'/favicon.png'
	);
	await expect(lh).toHaveCSS('border-bottom-color', 'rgb(15, 118, 110)');

	const header = page.getByTestId('medium-header');
	await expect(header.getByRole('heading', { level: 1 })).toHaveText('Proposal for Acme');
	await expect(header).toContainText('Onboarding and billing, built in ten weeks');
	await expect(header).toContainText('Dana Owner');
	await expect(header).toContainText('DO');
	await expect(page.getByTestId('header-facts')).toHaveText(/^\d+ min read · Dec 3, 2026$/);
	// The letterhead comes first.
	const [lhBox, hBox] = [await lh.boundingBox(), await header.boundingBox()];
	expect(lhBox!.y).toBeLessThan(hBox!.y);
	await page.screenshot({ path: 'e2e/.tmp/results/letter.png' });
});

test('long form: byline and cover, unsafe values dropped', async ({ page }) => {
	await page.goto('/e2e-medium');
	const header = page.getByTestId('medium-header');
	await expect(header).toContainText('Riley Member');
	await expect(header).toContainText('Engineer');
	await expect(page.getByTestId('header-facts')).not.toContainText('min read');
	await expect(header.locator('figure img')).toHaveAttribute('src', '/favicon.png');
	await expect(header.locator('figcaption')).toHaveText('The cover');

	const lh = page.getByTestId('letterhead');
	await expect(lh).toContainText('Unsafe Co');
	await expect(lh.locator('img')).toHaveCount(0);
	await expect(lh).not.toHaveAttribute('style', /evil/);
	await page.screenshot({ path: 'e2e/.tmp/results/medium.png', fullPage: false });
});

test('notes without the keys keep the old header', async ({ page }) => {
	await page.goto('/e2e-public');
	await expect(page.locator('article')).toBeVisible();
	await expect(page.getByTestId('letterhead')).toHaveCount(0);
	await expect(page.getByTestId('medium-header')).toHaveCount(0);
	await expect(page.locator('header[data-print-part="header"] h1')).toHaveText('Proposal');
});
