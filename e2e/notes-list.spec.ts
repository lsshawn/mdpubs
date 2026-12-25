/**
 * The dashboard: sidebar, workspace switcher and the notes table.
 *
 * Adds two companies and a handful of notes of its own, and removes them after,
 * so the seed notes other specs use are never moved or deleted. Creating and
 * purging notes is safe here: e2e runs on local R2 (E2E_LOCAL_BINDINGS).
 */
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@libsql/client';
import { DB_URL, MEMBER, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });

const ACME = { id: 'e2e-org-acme', slug: 'e2e-acme', name: 'Acme Inc' };
const BETA = { id: 'e2e-org-beta', slug: 'e2e-beta', name: 'Beta Labs' };

/** publicId → [title, org, private]. Newer than the seed notes, so they sort first. */
const LIST_NOTES: Record<string, [string, string | null, boolean]> = {
	'e2e-list-roadmap': ['Roadmap for spring', null, false],
	'e2e-list-diary': ['Private diary', null, true],
	'e2e-list-move': ['Move me to Acme', null, false],
	'e2e-list-del-a': ['Delete me A', null, false],
	'e2e-list-del-b': ['Delete me B', null, false],
	'e2e-list-acme-1': ['Acme pricing sheet', ACME.id, false],
	'e2e-list-acme-2': ['Acme onboarding guide', ACME.id, true]
};

async function seed() {
	await cleanup();
	const now = Math.floor(Date.now() / 1000);
	for (const org of [ACME, BETA]) {
		await db.execute({
			sql: `insert into organizations (id, slug, name, created_at, updated_at) values (?, ?, ?, ?, ?)`,
			args: [org.id, org.slug, org.name, now, now]
		});
		await db.execute({
			sql: `insert into org_members (id, org_id, user_id, role, created_at) values (?, ?, ?, 'owner', ?)`,
			args: [`${org.id}-owner`, org.id, OWNER.id, now]
		});
	}
	let i = 0;
	for (const [publicId, [title, orgId, isPrivate]] of Object.entries(LIST_NOTES)) {
		const at = now + 1000 + i++;
		await db.execute({
			sql: `insert into notes (public_id, user_id, org_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
			      values (?, ?, ?, ?, ?, 'md', 1, ?, ?, '[]', ?)`,
			args: [
				publicId,
				OWNER.id,
				orgId,
				title,
				`---\ntitle: ${title}\n---\n\nThe body of ${title}. It mentions a zebra crossing.\n`,
				at,
				at,
				isPrivate ? 1 : 0
			]
		});
	}
	await seedExtras(now);
}

const SIGNERS =
	'mdpubs-signers:\n  - Dana Owner <owner@example.test>\n  - Pat Client <pat@example.test>\n';
/** `last`: the signer list is the final frontmatter key, which used to read as no signers. */
const SIGNABLE = (title: string, last = false) =>
	last
		? `---\ntitle: ${title}\nmdpubs-sign: true\n${SIGNERS}---\n\nTerms.\n`
		: `---\nmdpubs-sign: true\n${SIGNERS}title: ${title}\n---\n\nTerms.\n`;

/** A free-plan user, for the note limit on restore. */
const FREE = {
	id: 'e2e-list-free',
	session: '5a016646491aa5ae27e4ca4dd938822898499e91002523aeae5988c20931c835'
};

async function insertNote(publicId: string, title: string, content: string, at: number) {
	const r = await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values (?, ?, ?, ?, 'md', 1, ?, ?, '[]', 0) returning id`,
		args: [publicId, OWNER.id, title, content, at, at]
	});
	return Number(r.rows[0].id);
}

/** Tags, signing notes and editors, on top of the plain notes above. */
async function seedExtras(now: number) {
	const tag = (id: string, tags: string[]) =>
		db.execute({
			sql: `update notes set tags = ? where public_id = ?`,
			args: [JSON.stringify(tags), id]
		});
	await tag('e2e-list-roadmap', ['planning', 'q2']);
	await tag('e2e-list-diary', ['planning']);

	await insertNote(
		'e2e-list-sign-wait',
		'Contract awaiting Pat',
		SIGNABLE('Contract awaiting Pat', true),
		now + 900
	);
	const done = await insertNote(
		'e2e-list-sign-done',
		'Contract all signed',
		SIGNABLE('Contract all signed'),
		now + 901
	);
	const req = await db.execute({
		sql: `insert into signature_requests (note_id, content_hash, signed_content, sign_order, signers, created_at)
		      values (?, 'h', 'Terms.', 'parallel', ?, ?) returning id`,
		args: [
			done,
			JSON.stringify([
				{ name: 'Dana Owner', email: 'owner@example.test' },
				{ name: 'Pat Client', email: 'pat@example.test' }
			]),
			now
		]
	});
	for (const [i, name] of ['Dana Owner', 'Pat Client'].entries()) {
		await db.execute({
			sql: `insert into signatures (request_id, note_id, signer_name, signer_email, signer_index, content_hash)
			      values (?, ?, ?, ?, ?, 'h')`,
			args: [
				Number(req.rows[0].id),
				done,
				name,
				`${name.split(' ')[0].toLowerCase()}@example.test`,
				i
			]
		});
	}

	// A colleague saved the pricing sheet last; the owner saved the guide.
	await db.execute({
		sql: `insert into org_members (id, org_id, user_id, role, created_at) values (?, ?, ?, 'member', ?)`,
		args: [`${ACME.id}-member`, ACME.id, MEMBER.id, now]
	});
	for (const [publicId, userId] of [
		['e2e-list-acme-1', OWNER.id],
		['e2e-list-acme-1', MEMBER.id],
		['e2e-list-acme-2', OWNER.id]
	]) {
		await db.execute({
			sql: `insert into note_versions (note_id, version, title, content, user_id, created_at)
			      select id, 1, title, content, ?, ? from notes where public_id = ?`,
			args: [userId, now, publicId]
		});
	}
}

async function cleanup() {
	const ids = `(select id from notes where public_id like 'e2e-list-%')`;
	await db.execute(`delete from signatures where note_id in ${ids}`);
	await db.execute(`delete from signature_requests where note_id in ${ids}`);
	await db.execute(`delete from note_versions where note_id in ${ids}`);
	await db.execute(`delete from notes where public_id like 'e2e-list-%'`);
	// Notes the tests create through the app get generated ids.
	await db.execute(
		`delete from note_versions where note_id in (select id from notes where org_id in ('${ACME.id}', '${BETA.id}') or user_id = '${FREE.id}')`
	);
	await db.execute(
		`delete from notes where org_id in ('${ACME.id}', '${BETA.id}') or user_id = '${FREE.id}'`
	);
	await db.execute(`delete from sessions where user_id = '${FREE.id}'`);
	await db.execute(`delete from users where id = '${FREE.id}'`);
	await db.execute(`delete from org_members where org_id in ('${ACME.id}', '${BETA.id}')`);
	await db.execute(`delete from organizations where id in ('${ACME.id}', '${BETA.id}')`);
}

async function noteRow(publicId: string) {
	const r = await db.execute({
		sql: `select org_id, deleted_at from notes where public_id = ?`,
		args: [publicId]
	});
	return r.rows[0] as unknown as { org_id: string | null; deleted_at: number | null };
}

test.beforeEach(seed);
test.afterAll(cleanup);

test.beforeEach(async ({ context }) => {
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
});

/**
 * Open a page and wait for it to hydrate: a click before that lands on plain
 * HTML (a checkbox ticks, but no handler runs).
 */
async function open(page: Page, path: string) {
	await page.goto(path);
	await page.waitForLoadState('networkidle');
}

const table = (page: Page) => page.getByRole('table', { name: 'Notes' });
const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' });

async function switchTo(page: Page, name: string) {
	await sidebar(page).getByTestId('workspace-switcher').click();
	await page.getByRole('list', { name: 'Workspaces' }).getByRole('button', { name }).click();
}

test('the personal list shows the shell, the table and pages', async ({ page }) => {
	await open(page, '/notes');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('My notes');
	await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveText(
		/Personal\s*\/\s*Notes/
	);
	await expect(sidebar(page).getByRole('link', { name: 'Notes' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	// No company picked: no Company group.
	await expect(sidebar(page).getByRole('link', { name: 'Members' })).toHaveCount(0);

	await expect(table(page).getByRole('link', { name: 'Roadmap for spring' })).toBeVisible();
	// Company notes stay in their company.
	await expect(table(page).getByRole('link', { name: 'Acme pricing sheet' })).toHaveCount(0);

	// The seed notes plus ours run past one page of 20.
	await expect(page.getByText('Page 1 of 2')).toBeVisible();
	await page.getByRole('link', { name: 'Next page' }).click();
	await expect(page).toHaveURL(/page=2/);
	await expect(page.getByText('Page 2 of 2')).toBeVisible();
});

test('a junk page number falls back to the first page', async ({ page }) => {
	await open(page, '/notes?page=abc');
	await expect(table(page).getByRole('link', { name: 'Roadmap for spring' })).toBeVisible();
	await open(page, '/notes?page=-3');
	await expect(table(page).getByRole('link', { name: 'Roadmap for spring' })).toBeVisible();
});

test('switching workspace scopes the list and drops the page', async ({ page }) => {
	await open(page, '/notes?page=2');
	await switchTo(page, ACME.name);

	await expect(page).toHaveURL(`/notes?org=${ACME.slug}`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(ACME.name);
	await expect(table(page).getByRole('row')).toHaveCount(3); // header + 2 company notes
	await expect(table(page).getByRole('link', { name: 'Acme pricing sheet' })).toBeVisible();
	await expect(sidebar(page).getByTestId('workspace-switcher')).toContainText(ACME.name);

	// "New note" files the note in the company it was started from.
	await expect(page.locator('form:has(button:text("New note"))')).toHaveAttribute(
		'action',
		`?org=${ACME.slug}&/create`
	);

	await switchTo(page, 'Personal');
	await expect(page).toHaveURL('/notes');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('My notes');
});

test('account pages keep the selected company', async ({ page }) => {
	await open(page, `/notes?org=${ACME.slug}`);
	for (const [name, path] of [
		['Companies', '/orgs'],
		['API keys', '/account'],
		['Guests', '/account/guests']
	]) {
		await sidebar(page).getByRole('link', { name, exact: true }).click();
		await expect(page).toHaveURL(`${path}?org=${ACME.slug}`);
		await expect(sidebar(page).getByTestId('workspace-switcher')).toContainText(ACME.name);
	}
});

test('company pages keep the company, and switching follows to the new one', async ({ page }) => {
	await open(page, `/notes?org=${ACME.slug}`);
	await sidebar(page).getByRole('link', { name: 'Members' }).click();
	await expect(page).toHaveURL(new RegExp(`/orgs/${ACME.id}/members\\?org=${ACME.slug}`));
	// The bug: this page used to show Personal in the switcher and drop the Company group.
	await expect(sidebar(page).getByTestId('workspace-switcher')).toContainText(ACME.name);
	await expect(sidebar(page).getByRole('link', { name: 'Members' })).toHaveAttribute(
		'aria-current',
		'page'
	);

	// Opened without ?org (an old bookmark): the path still names the company.
	await open(page, `/orgs/${ACME.id}/members`);
	await expect(sidebar(page).getByTestId('workspace-switcher')).toContainText(ACME.name);

	await switchTo(page, BETA.name);
	await expect(page).toHaveURL(new RegExp(`/orgs/${BETA.id}/members\\?org=${BETA.slug}`));
	await expect(sidebar(page).getByTestId('workspace-switcher')).toContainText(BETA.name);

	await switchTo(page, 'Personal');
	await expect(page).toHaveURL('/notes');
});

test('search, the visibility filter and sorting live in the URL', async ({ page }) => {
	await open(page, '/notes');
	await page.keyboard.press('/');
	await expect(page.getByRole('searchbox', { name: /Search notes/ })).toBeFocused();
	await page.keyboard.type('zebra');
	await expect(page).toHaveURL(/q=zebra/);
	await expect(page.getByText('5 results for “zebra”.')).toBeVisible();
	await expect(table(page).locator('mark').first()).toHaveText('zebra');

	await page.getByRole('button', { name: 'Private', exact: true }).click();
	await expect(page).toHaveURL(/vis=private/);
	await expect(table(page).getByRole('link', { name: 'Private diary' })).toBeVisible();
	await expect(table(page).getByRole('link', { name: 'Roadmap for spring' })).toHaveCount(0);

	await page.getByRole('button', { name: 'Public', exact: true }).click();
	await expect(table(page).getByRole('link', { name: 'Private diary' })).toHaveCount(0);
	await expect(table(page).getByRole('link', { name: 'Roadmap for spring' })).toBeVisible();

	await page.getByRole('button', { name: /Last updated/ }).click();
	await page.getByRole('button', { name: 'Title A to Z' }).click();
	await expect(page).toHaveURL(/sort=title/);
	const titles = await table(page).locator('tbody tr td:nth-child(2) a').allTextContents();
	expect(titles.map((t) => t.trim())).toEqual(
		[...titles.map((t) => t.trim())].sort((a, b) => a.localeCompare(b))
	);

	// A copied link reopens the same view.
	await page.reload();
	await page.waitForLoadState('networkidle');
	await expect(page.getByRole('searchbox', { name: /Search notes/ })).toHaveValue('zebra');
	await expect(page.getByRole('button', { name: 'Public', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);

	await page.getByRole('button', { name: 'Clear search' }).click();
	await expect(page).not.toHaveURL(/q=/);
});

test('the row menu moves a note to a company', async ({ page }) => {
	await open(page, '/notes');
	await page.getByRole('button', { name: 'Actions for Move me to Acme' }).click();
	await page.getByRole('button', { name: 'Move to…' }).click();
	const dialog = page.getByRole('dialog', { name: 'Move note' });
	await dialog.getByRole('combobox', { name: 'Destination workspace' }).selectOption(ACME.id);
	await dialog.getByRole('button', { name: 'Move' }).click();

	await expect(page.getByText('Note moved.')).toBeVisible();
	await expect(dialog).toBeHidden();
	await expect(table(page).getByRole('link', { name: 'Move me to Acme' })).toHaveCount(0);
	expect((await noteRow('e2e-list-move')).org_id).toBe(ACME.id);
});

test('the row menu copies the public link', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await open(page, '/notes');
	await page.getByRole('button', { name: 'Actions for Roadmap for spring' }).click();
	await page.getByRole('button', { name: 'Copy link' }).click();
	await expect(page.getByText('Link copied.')).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/e2e-list-roadmap$/);
});

test('bulk delete removes the selected notes', async ({ page }) => {
	await open(page, '/notes');
	await page.getByRole('checkbox', { name: 'Select note Delete me A' }).check();
	await page.getByRole('checkbox', { name: 'Select note Delete me B' }).check();
	const bar = page.getByRole('toolbar', { name: 'Bulk actions' });
	await expect(bar).toContainText('2 selected');
	await bar.getByRole('button', { name: 'Delete' }).click();

	const dialog = page.getByRole('dialog', { name: 'Delete 2 notes?' });
	await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(page.getByText('Moved to the trash: 2 notes.')).toBeVisible();
	await expect(bar).toBeHidden();
	await expect(table(page).getByRole('link', { name: /Delete me/ })).toHaveCount(0);
	expect((await noteRow('e2e-list-del-a')).deleted_at).not.toBeNull();
	expect((await noteRow('e2e-list-del-b')).deleted_at).not.toBeNull();
});

test('select all picks every row on the page', async ({ page }) => {
	await open(page, `/notes?org=${ACME.slug}`);
	await page.getByRole('checkbox', { name: 'Select all notes' }).check();
	await expect(page.getByRole('toolbar', { name: 'Bulk actions' })).toContainText('2 selected');
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(page.getByRole('searchbox', { name: /Search notes/ })).toBeVisible();
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('the drawer switches workspace and the row menu still opens', async ({ page }) => {
		await open(page, '/notes');
		await page.getByRole('button', { name: 'Actions for Roadmap for spring' }).click();
		await expect(page.getByRole('link', { name: 'Edit' })).toBeVisible();
		await page.keyboard.press('Escape');

		await page.locator('label[aria-label="Open menu"]').click();
		await switchTo(page, ACME.name);
		await expect(page).toHaveURL(`/notes?org=${ACME.slug}`);
		await expect(table(page).getByRole('link', { name: 'Acme pricing sheet' })).toBeVisible();
	});
});

test('deleted notes go to the trash and come back', async ({ page }) => {
	await open(page, '/notes');
	for (const name of ['Delete me A', 'Delete me B']) {
		await page.getByRole('button', { name: `Actions for ${name}` }).click();
		await page.getByRole('button', { name: 'Delete', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Delete this note?' });
		await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
		await expect(dialog).toBeHidden();
	}
	await expect(page.getByRole('link', { name: 'Trash (2)' })).toBeVisible();

	await sidebar(page).getByRole('link', { name: 'Trash' }).click();
	await expect(page).toHaveURL('/notes?view=trash');
	await expect(sidebar(page).getByRole('link', { name: 'Trash' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	await expect(sidebar(page).getByRole('link', { name: 'Notes' })).not.toHaveAttribute(
		'aria-current'
	);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trash');
	await expect(table(page).getByRole('row')).toHaveCount(3);
	await expect(table(page).getByRole('columnheader', { name: 'Deleted' })).toBeVisible();

	// One from its row menu.
	await page.getByRole('button', { name: 'Actions for Delete me A' }).click();
	await page.getByRole('button', { name: 'Restore' }).click();
	await expect(page.getByText('Restored 1 note.')).toBeVisible();
	await expect(table(page).getByRole('link', { name: 'Delete me A' })).toHaveCount(0);
	expect((await noteRow('e2e-list-del-a')).deleted_at).toBeNull();

	// The rest from the bulk bar.
	await page.getByRole('checkbox', { name: 'Select all notes' }).check();
	await page
		.getByRole('toolbar', { name: 'Bulk actions' })
		.getByRole('button', { name: 'Restore' })
		.click();
	await expect(page.getByText('Restored 1 note.')).toBeVisible();
	await expect(page.getByText('The trash is empty.')).toBeVisible();
	expect((await noteRow('e2e-list-del-b')).deleted_at).toBeNull();
});

test('emptying the trash asks twice, then purges the rows', async ({ page }) => {
	await db.execute(
		`update notes set deleted_at = 1 where public_id in ('e2e-list-del-a', 'e2e-list-del-b')`
	);
	await open(page, '/notes?view=trash');
	await page.getByRole('button', { name: 'Empty trash' }).click();
	expect(await noteRow('e2e-list-del-a')).toBeTruthy();
	await page.getByRole('button', { name: 'Click again to delete 2 for good' }).click();

	await expect(page.getByText('Permanently deleted 2 notes.')).toBeVisible();
	await expect(page.getByText('The trash is empty.')).toBeVisible();
	expect(await noteRow('e2e-list-del-a')).toBeUndefined();
	expect(await noteRow('e2e-list-del-b')).toBeUndefined();
	// Live notes are untouched.
	expect(await noteRow('e2e-list-roadmap')).toBeTruthy();
});

test('a single note can be deleted for good from the trash', async ({ page }) => {
	await db.execute(`update notes set deleted_at = 1 where public_id = 'e2e-list-del-a'`);
	await open(page, '/notes?view=trash');
	await page.getByRole('button', { name: 'Actions for Delete me A' }).click();
	await page.getByRole('button', { name: 'Delete permanently' }).click();
	const dialog = page.getByRole('dialog', { name: 'Delete this note for good?' });
	// In the trash the only way out is permanent, and it still asks twice.
	await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Delete permanently' }).click();
	await dialog.getByRole('button', { name: 'Click again to delete permanently' }).click();

	await expect(page.getByText('Note permanently deleted.')).toBeVisible();
	await expect(dialog).toBeHidden();
	expect(await noteRow('e2e-list-del-a')).toBeUndefined();
});

test.describe('on the free plan', () => {
	test.beforeEach(async ({ context }) => {
		const now = Math.floor(Date.now() / 1000);
		await db.execute({
			sql: `insert into users (id, email, name, plan, is_verified, created_at) values (?, ?, 'Free User', 'free', 1, ?)`,
			args: [FREE.id, 'free@example.test', now]
		});
		await db.execute({
			sql: `insert into sessions (id, user_id, expires_at) values (?, ?, ?)`,
			args: [FREE.session, FREE.id, now + 86400]
		});
		// Four live notes and two in the trash: room to restore one of them.
		for (let i = 0; i < 6; i++) {
			await db.execute({
				sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private, deleted_at)
				      values (?, ?, ?, '', 'md', 1, ?, ?, '[]', 0, ?)`,
				args: [
					`e2e-list-free-${i}`,
					FREE.id,
					`Free note ${i}`,
					now + i,
					now + i,
					i >= 4 ? now + i : null
				]
			});
		}
		await context.clearCookies();
		await context.addCookies([
			{ name: 'auth-session', value: FREE.session, domain: 'localhost', path: '/' }
		]);
	});

	test('restore brings back only what fits under the note limit', async ({ page }) => {
		await open(page, '/notes?view=trash');
		await page.getByRole('checkbox', { name: 'Select all notes' }).check();
		await page
			.getByRole('toolbar', { name: 'Bulk actions' })
			.getByRole('button', { name: 'Restore' })
			.click();
		await expect(page.getByText("Restored 1 note. 1 didn't fit in the free plan.")).toBeVisible();
		await expect(table(page).getByRole('row')).toHaveCount(2);

		// Now full: the last one can't come back.
		await page.getByRole('button', { name: /^Actions for Free note/ }).click();
		await page.getByRole('button', { name: 'Restore' }).click();
		await expect(page.getByText(/The free plan holds 5 notes/)).toBeVisible();
		await expect(table(page).getByRole('row')).toHaveCount(2);
	});
});

test('tags show on rows and filter the list', async ({ page }) => {
	await open(page, '/notes');
	const roadmap = table(page).locator('tr', { hasText: 'Roadmap for spring' });
	await expect(roadmap.getByRole('button', { name: 'q2' })).toBeVisible();

	// From the Filter menu, with each tag's count.
	await page.getByRole('button', { name: /^Filter/ }).click();
	const menu = page.getByRole('list', { name: 'Filters' });
	await expect(menu.getByRole('button', { name: /planning\s*2/ })).toBeVisible();
	await menu.getByRole('button', { name: /planning/ }).click();
	await expect(page).toHaveURL(/tag=planning/);
	await expect(table(page).getByRole('row')).toHaveCount(3);
	await expect(table(page).getByRole('link', { name: 'Private diary' })).toBeVisible();

	// A row's chip narrows further: it swaps the tag.
	await roadmap.getByRole('button', { name: 'q2' }).click();
	await expect(page).toHaveURL(/tag=q2/);
	await expect(table(page).getByRole('row')).toHaveCount(2);

	await page.getByRole('button', { name: 'Remove filter tag q2' }).click();
	await expect(page).not.toHaveURL(/tag=/);
});

test('signing progress shows on rows and filters the list', async ({ page }) => {
	await open(page, '/notes');
	const waiting = table(page).locator('tr', { hasText: 'Contract awaiting Pat' });
	const done = table(page).locator('tr', { hasText: 'Contract all signed' });
	await expect(waiting.locator('.badge', { hasText: '0 of 2 signed' })).toBeVisible();
	await expect(done.locator('.badge', { hasText: '2 of 2 signed' })).toBeVisible();

	await page.getByRole('button', { name: /^Filter/ }).click();
	await page.getByRole('button', { name: 'Waiting for signatures' }).click();
	await expect(page).toHaveURL(/signing=waiting/);
	await expect(table(page).getByRole('row')).toHaveCount(2);
	await expect(waiting).toBeVisible();

	await page.getByRole('button', { name: /^Filter/ }).click();
	await page.getByRole('button', { name: 'Fully signed' }).click();
	await expect(page).toHaveURL(/signing=signed/);
	await expect(table(page).getByRole('row')).toHaveCount(2);
	await expect(done).toBeVisible();
});

test('a company list says who saved each note last', async ({ page }) => {
	await open(page, `/notes?org=${ACME.slug}`);
	await expect(table(page).locator('tr', { hasText: 'Acme pricing sheet' })).toContainText(
		`by ${MEMBER.name}`
	);
	await expect(table(page).locator('tr', { hasText: 'Acme onboarding guide' })).toContainText(
		'by You'
	);
	// Personal: every note is yours, so no names.
	await open(page, '/notes');
	await expect(table(page)).not.toContainText('by You');
});

test('the command palette finds notes and runs commands', async ({ page }) => {
	await open(page, '/notes');
	await page.keyboard.press('Control+k');
	const palette = page.getByRole('dialog', { name: 'Command menu' });
	await expect(palette).toBeVisible();

	// Notes from every workspace, Acme's included.
	await page.keyboard.type('pricing');
	const option = palette.getByRole('option', { name: /Acme pricing sheet/ });
	await expect(option).toContainText(ACME.name);
	await expect(option).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL('/notes/e2e-list-acme-1/edit');

	await open(page, '/notes');
	await sidebar(page)
		.getByRole('button', { name: /Search/ })
		.click();
	await page.keyboard.type('beta');
	await palette.getByRole('option', { name: 'Switch to Beta Labs' }).click();
	await expect(page).toHaveURL(`/notes?org=${BETA.slug}`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(BETA.name);

	await page.keyboard.press('Control+k');
	await page.keyboard.type('trash');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`/notes?view=trash&org=${BETA.slug}`);
});

test('the palette starts a note in the workspace you are in', async ({ page }) => {
	await open(page, `/notes?org=${BETA.slug}`);
	await page.keyboard.press('Control+k');
	await page.keyboard.type('new note');
	await page
		.getByRole('dialog', { name: 'Command menu' })
		.getByRole('option', { name: `New note in ${BETA.name}` })
		.click();

	await expect(page).toHaveURL(/\/notes\/[^/]+\/edit$/);
	const publicId = page.url().split('/notes/')[1].split('/')[0];
	const r = await db.execute({
		sql: `select org_id, content from notes where public_id = ?`,
		args: [publicId]
	});
	expect(r.rows[0].org_id).toBe(BETA.id);
	expect(String(r.rows[0].content)).toContain(`mdpubs-company: ${BETA.slug}`);
});
