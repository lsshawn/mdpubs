/** The author's gear menu on their own published note. */
import { test, expect } from '@playwright/test';
import { createClient } from '@libsql/client';
import { DB_URL, NOTES, OWNER } from './fixtures.ts';

const ID = 'e2e-gear';
const db = createClient({ url: DB_URL });

async function row() {
	const r = await db.execute({
		sql: `select content, is_private, deleted_at from notes where public_id = ?`,
		args: [ID]
	});
	return r.rows[0] as unknown as { content: string; is_private: number; deleted_at: unknown };
}

test.beforeEach(async () => {
	await db.execute({
		sql: `update notes set content = ?, is_private = 0, deleted_at = null where public_id = ?`,
		args: [NOTES[ID].content, ID]
	});
});

test('readers get no gear', async ({ page }) => {
	await page.goto(`/${ID}`);
	await expect(page.locator('article')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Note settings' })).toHaveCount(0);
});

test('the author switches settings, which land in the frontmatter', async ({ page, context }) => {
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
	await page.goto(`/${ID}`);
	await expect(page.locator('.mc-layer')).toBeAttached();
	await page.getByRole('button', { name: 'Note settings' }).click();
	await expect(page.getByRole('menuitem', { name: 'Edit' })).toHaveAttribute(
		'href',
		`/notes/${ID}/edit`
	);

	// Flip a switch and wait for the save.
	const flip = async (name: RegExp) => {
		const saved = page.waitForResponse((r) => r.url().includes('?/setting'), { timeout: 30_000 });
		await page.getByRole('menuitemcheckbox', { name }).click();
		expect((await saved).status()).toBe(200);
	};
	const comments = page.getByRole('menuitemcheckbox', { name: /Comments/ });
	await expect(comments).toHaveAttribute('aria-checked', 'true');

	await flip(/Live/);
	await expect(page.getByRole('menuitemcheckbox', { name: /Live/ })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	expect((await row()).content).toContain('mdpubs-live: true\n---');

	await flip(/Private/);
	expect((await row()).is_private).toBe(1);
	expect((await row()).content).toContain('mdpubs-is-private: true');

	await flip(/Comments/);
	await expect(comments).toHaveAttribute('aria-checked', 'false');
	expect((await row()).content).not.toContain('mdpubs-comments');
	// The body is untouched.
	expect((await row()).content).toContain('Either party may end this agreement');
});

test('delete asks twice, then goes to the notes list', async ({ page, context }) => {
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
	await page.goto(`/${ID}`);
	await expect(page.locator('.mc-layer')).toBeAttached();
	await page.getByRole('button', { name: 'Note settings' }).click();
	await page.getByRole('menuitem', { name: 'Delete' }).click();
	expect((await row()).deleted_at).toBeNull();
	await page.getByRole('menuitem', { name: 'Click again to delete' }).click();
	await expect(page).toHaveURL(/\/notes$/);
	expect((await row()).deleted_at).not.toBeNull();
});
