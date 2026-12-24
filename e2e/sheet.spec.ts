/**
 * Sheet notes: a markdown file shown as a spreadsheet. Monthly S&G numbers are
 * collected from the people named in its Owner column by a form whose grid
 * points at the sheet (sheet: <id>).
 *
 * The fixture is a cut of Bursa's common indicators, Jan already collected,
 * Feb half done. ops@ has no account; the member does, so their saves show up
 * under their name in the history.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { createClient } from '@libsql/client';
import { BASE_URL, DB_URL, MEMBER, OWNER } from './fixtures.ts';
import { parseSheet } from '../src/lib/sheet/markdown.ts';

const db = createClient({ url: DB_URL });
const ID = 'e2e-sheet-esg';
const OPS = 'ops@acme.test';

const CONTENT = `---
title: FY2026 S&G data
mdpubs-sheet: true
mdpubs-sheet-key: Code
---

Fill in your rows each month.

## Environment

| Code | Metric | Unit | Owner | Jan | Feb | Mar | Total |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| C4(a) | Total energy consumption | MWh | ${OPS} | 120 | 118 |  | =SUM(E2:G2) |
| C9(a) | Total water used | ML | ${OPS} | 3.2 |  |  | =SUM(E3:G3) |
| C11(a) | Scope 1 emissions | tCO2e | ${MEMBER.email} | 40 |  |  | =SUM(E4:G4) |

## Social

| Code | Metric | Unit | Owner | Jan | Feb | Mar |
| --- | --- | --- | --- | ---: | ---: | ---: |
| C5(a) | Work-related fatalities | count | hr@acme.test | 0 | 0 |  |
`;

async function cleanup() {
	for (const t of ['form_invites', 'form_responses'])
		await db.execute(
			`delete from ${t} where note_id in (select id from notes where public_id = 'e2e-sheet-form' or (user_id = '${OWNER.id}' and title like '%: your numbers'))`
		);
	await db.execute(
		`delete from notes where public_id = 'e2e-sheet-form' or (user_id = '${OWNER.id}' and title like '%: your numbers')`
	);
	await db.execute(
		`delete from note_versions where note_id in (select id from notes where public_id = '${ID}' or (user_id = '${OWNER.id}' and title = 'Monthly data collection'))`
	);
	await db.execute(
		`delete from notes where public_id = '${ID}' or (user_id = '${OWNER.id}' and title = 'Monthly data collection')`
	);
}

test.beforeEach(async ({ context }) => {
	await cleanup();
	const now = Math.floor(Date.now() / 1000) + 5000;
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values (?, ?, 'FY2026 S&G data', ?, 'md', 1, ?, ?, '[]', 0)`,
		args: [ID, OWNER.id, CONTENT, now, now]
	});
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
});
test.afterAll(cleanup);

async function saved() {
	const r = await db.execute({
		sql: `select content, version from notes where public_id = ?`,
		args: [ID]
	});
	return { content: String(r.rows[0].content), version: Number(r.rows[0].version) };
}

async function cell(sheet: number, code: string, col: string) {
	const doc = parseSheet((await saved()).content);
	const t = doc.tables[sheet];
	return t.rows.find((r) => r[0] === code)?.[t.header.indexOf(col)];
}

async function open(page: Page, path = `/notes/${ID}/sheet`) {
	await page.goto(path);
	await page.waitForLoadState('networkidle');
}

const grid = (page: Page) => page.getByRole('grid');
const gridCell = (page: Page, name: string) =>
	grid(page).getByRole('gridcell', { name: new RegExp(`^${name}\\b`) });
const status = (page: Page) => page.getByRole('status').filter({ hasText: /Saved|Saving/ });

test('the notes list opens a sheet in the grid', async ({ page }) => {
	await open(page, '/notes');
	const link = page
		.getByRole('table', { name: 'Notes' })
		.getByRole('link', { name: /FY2026 S&G data/ });
	await expect(link.getByLabel('Sheet')).toBeVisible();
	await link.click();
	await expect(page).toHaveURL(`/notes/${ID}/sheet`);
	await expect(page.getByRole('heading', { name: 'FY2026 S&G data' })).toBeVisible();
});

test('every table is a tab, and formulas show their values', async ({ page }) => {
	await open(page);
	const tabs = page.getByRole('tablist', { name: 'Sheets' });
	await expect(tabs.getByRole('tab')).toHaveText(['Environment', 'Social']);
	await expect(gridCell(page, 'H2')).toHaveText('238');
	await expect(gridCell(page, 'H3')).toHaveText('3.2');

	await tabs.getByRole('tab', { name: 'Social' }).click();
	await expect(page).toHaveURL(/sheet=1/);
	await expect(gridCell(page, 'B2')).toHaveText('Work-related fatalities');
});

test('typing into a cell saves it to the markdown and updates the total', async ({ page }) => {
	await open(page);
	await gridCell(page, 'F3').click();
	await page.keyboard.type('3.5');
	await page.keyboard.press('Enter');

	await expect(gridCell(page, 'H3')).toHaveText('6.7');
	await expect(status(page)).toHaveText(/Saved/);
	expect(await cell(0, 'C9(a)', 'Feb')).toBe('3.5');
	// Enter moved down, like Excel.
	await expect(page.getByLabel('Selected cell')).toHaveText('F4');

	// A formula typed in the bar, and an error shown as a value.
	await page.keyboard.type('=E4*2');
	await page.keyboard.press('Enter');
	await expect(gridCell(page, 'F4')).toHaveText('80');
	await gridCell(page, 'G4').click();
	await page.keyboard.type('=1/0');
	await page.keyboard.press('Enter');
	await expect(gridCell(page, 'G4')).toHaveText('#DIV/0!');
	await expect(gridCell(page, 'H4')).toHaveText('#DIV/0!');
	await expect(status(page)).toHaveText(/Saved/);
	expect(await cell(0, 'C11(a)', 'Feb')).toBe('=E4*2');

	// The markdown around the tables is untouched.
	expect((await saved()).content).toContain('Fill in your rows each month.');
});

test('a paste from Excel fills a block of cells', async ({ page }) => {
	await open(page);
	await gridCell(page, 'G2').click();
	await page.evaluate(() => {
		const data = new DataTransfer();
		data.setData('text/plain', '119\n3.4\n42\n');
		document
			.querySelector('[role="grid"]')!
			.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
	});
	await expect(gridCell(page, 'H2')).toHaveText('357');
	await expect(status(page)).toHaveText(/Saved/);
	expect(await cell(0, 'C11(a)', 'Mar')).toBe('42');
});

test('two people editing different cells both keep their work', async ({ page }) => {
	await open(page);
	// Someone else (Neovim, a colleague) saves the March energy number meanwhile.
	const other = (await saved()).content.replace('| 120 | 118 |  |', '| 120 | 118 | 121 |');
	await db.execute({
		sql: `update notes set content = ?, version = version + 1 where public_id = ?`,
		args: [other, ID]
	});

	await gridCell(page, 'F3').click();
	await page.keyboard.type('3.1');
	await page.keyboard.press('Enter');
	await expect(status(page)).toHaveText(/Saved/);

	expect(await cell(0, 'C4(a)', 'Mar')).toBe('121');
	expect(await cell(0, 'C9(a)', 'Feb')).toBe('3.1');
	// The merged sheet came back, so their number shows here too.
	await expect(gridCell(page, 'G2')).toHaveText('121');
	await expect(gridCell(page, 'H2')).toHaveText('359');
});

test("other people's numbers show up without a reload", async ({ page }) => {
	await open(page);
	const other = (await saved()).content.replace('| 3.2 |  |', '| 3.2 | 2.9 |');
	await db.execute({
		sql: `update notes set content = ?, version = version + 1 where public_id = ?`,
		args: [other, ID]
	});
	await expect(gridCell(page, 'F3')).toHaveText('2.9', { timeout: 10_000 });
});

test('rows and columns can be added and deleted', async ({ page }) => {
	await open(page);
	await page.getByRole('button', { name: 'Add row' }).click();
	// The new row takes the total formula from the row above.
	await expect(gridCell(page, 'H5')).toHaveText('0');
	await gridCell(page, 'A5').click();
	await page.keyboard.type('C10(a)');
	await page.keyboard.press('Tab');
	await page.keyboard.type('Total waste generated');
	await page.keyboard.press('Enter');

	await page.getByRole('button', { name: 'Add column' }).click();
	await page.getByLabel('New column name').fill('Apr');
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(grid(page).getByRole('columnheader', { name: 'Apr' })).toBeVisible();

	await gridCell(page, 'A3').click();
	await page.getByRole('button', { name: 'Delete row 3' }).click();
	await expect(status(page)).toHaveText(/Saved/);

	const t = parseSheet((await saved()).content).tables[0];
	expect(t.header.at(-1)).toBe('Apr');
	expect(t.rows.map((r) => r[0])).toEqual(['C4(a)', 'C11(a)', 'C10(a)']);
	// Totals below the deleted row moved up with it.
	expect(t.rows[1][7]).toBe('=SUM(E3:G3)');
	expect(t.rows[2][7]).toBe('=SUM(E4:G4)');
	await expect(gridCell(page, 'H3')).toHaveText('40');
});

const FORM_ID = 'e2e-sheet-form';
const FORM = `---
title: S&G numbers
mdpubs-form: true
mdpubs-form-email: required
mdpubs-form-one-per-email: true
mdpubs-form-submit: Send
---

## Your numbers {#numbers}
type: grid
sheet: ${ID}
`;

/** The S&G form, with an invite link (by token) for each email given. */
async function sheetForm(invites: Record<string, string> = {}) {
	const now = Math.floor(Date.now() / 1000);
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values (?, ?, 'S&G numbers', ?, 'md', 1, ?, ?, '[]', 1)`,
		args: [FORM_ID, OWNER.id, FORM, now, now]
	});
	for (const [email, token] of Object.entries(invites))
		await db.execute({
			sql: `insert into form_invites (id, note_id, email, token, created_at) select ?, id, ?, ?, ? from notes where public_id = ?`,
			args: [`inv_${token}`, email, token, now, FORM_ID]
		});
}

/** Open a form link as someone with no account, and start. */
async function fill(browser: Browser, url: string) {
	const guest = await browser.newContext();
	const form = await guest.newPage();
	await form.goto(url);
	await form.waitForLoadState('networkidle');
	await form.getByRole('button', { name: 'Start' }).click();
	return { guest, form };
}

test('the collect panel shows who still owes numbers for the month', async ({ page }) => {
	await open(page, `/notes/${ID}/sheet?period=Feb`);
	const panel = page.getByRole('complementary', { name: 'Collect' });
	await expect(panel.getByLabel('Month to show')).toHaveValue('Feb');
	await expect(panel).toContainText('1 of 3 people have filled Feb.');
	const people = panel.getByRole('list', { name: 'People' });
	await expect(people.getByRole('listitem')).toHaveCount(3);
	await expect(people.getByRole('listitem').filter({ hasText: 'hr@acme.test' })).toContainText(
		'Done'
	);
	await expect(people.getByRole('listitem').filter({ hasText: OPS })).toContainText('1 of 2');

	// Filling the last cell in the grid moves them along.
	await gridCell(page, 'F3').click();
	await page.keyboard.type('3');
	await page.keyboard.press('Enter');
	await expect(people.getByRole('listitem').filter({ hasText: OPS })).toContainText('Done');
	await expect(panel).toContainText('2 of 3 people have filled Feb.');

	await panel.getByLabel('Month to show').selectOption('Mar');
	await expect(page).toHaveURL(/period=Mar/);
	await expect(panel).toContainText('0 of 3 people have filled Mar.');
});

test('asking with a form makes one that fills this sheet, ready to send to every owner', async ({
	page
}) => {
	await open(page, `/notes/${ID}/sheet?period=Feb`);
	const panel = page.getByRole('complementary', { name: 'Collect' });
	await panel.getByRole('button', { name: 'Ask people with a form' }).click();
	await expect(page).toHaveURL(/\/notes\/[^/]+\/responses\?invite=1/);
	const formId = page.url().split('/notes/')[1].split('/')[0];
	const made = await db.execute({
		sql: `select content from notes where public_id = ?`,
		args: [formId]
	});
	expect(String(made.rows[0].content)).toContain(`sheet: ${ID}`);

	const dialog = page.getByRole('dialog', { name: 'Invite people' });
	await expect(dialog).toBeVisible();
	const emails = (await dialog.getByLabel('Emails to invite').inputValue()).split('\n').sort();
	expect(emails).toEqual(['hr@acme.test', MEMBER.email, OPS].sort());
	await dialog.getByRole('button', { name: 'Send invites' }).click();
	await expect(page.getByRole('status')).toHaveText('Sent 3 invites.');
	const sent = await db.execute({
		sql: `select count(*) n from form_invites i join notes n on n.id = i.note_id where n.public_id = ? and i.sent_at is not null`,
		args: [formId]
	});
	expect(Number(sent.rows[0].n)).toBe(3);

	// The sheet now lists the form that fills it.
	await open(page, `/notes/${ID}/sheet`);
	await expect(page.getByRole('list', { name: 'Forms that fill this sheet' })).toContainText(
		'FY2026 S&G data: your numbers'
	);
});

test('an invited person sees only their rows, and what they send lands in the sheet', async ({
	page,
	browser
}) => {
	await sheetForm({ [OPS]: 'tok-ops' });
	const { guest, form } = await fill(browser, `/f/${FORM_ID}?invite=tok-ops`);
	// Feb is the first month ops@ still has an empty cell in.
	await expect(form.locator('#q-title')).toContainText('Your numbers (Feb)');
	await expect(
		form.getByText('Last time: C4(a) · Total energy consumption · MWh: 120')
	).toBeVisible();
	const energy = form.getByLabel('C4(a) · Total energy consumption · MWh Feb');
	await expect(energy).toHaveValue('118');
	await expect(form.getByLabel(/Scope 1 emissions/)).toHaveCount(0);
	await expect(form.getByLabel(/fatalities/)).toHaveCount(0);

	await form.getByLabel('C9(a) · Total water used · ML Feb').fill('3.3');
	await energy.fill('=SUM(E2:E9)');
	await form.getByRole('button', { name: 'Send' }).click();
	await expect(form.getByRole('heading', { name: /Thanks/ })).toBeVisible();

	expect(await cell(0, 'C9(a)', 'Feb')).toBe('3.3');
	// A formula from a respondent is kept as text, never run against other rows.
	expect(await cell(0, 'C4(a)', 'Feb')).toBe('SUM(E2:E9)');
	expect(await cell(0, 'C11(a)', 'Feb')).toBe('');
	// The answer is in the form's inbox too.
	const r = await db.execute({
		sql: `select r.email from form_responses r join notes n on n.id = r.note_id where n.public_id = ?`,
		args: [FORM_ID]
	});
	expect(r.rows.map((x) => x.email)).toEqual([OPS]);

	// The owner's grid picks it up.
	await open(page, `/notes/${ID}/sheet`);
	await expect(gridCell(page, 'F3')).toHaveText('3.3');
	await guest.close();
});

test("a member's answers are recorded under their name in the sheet's history", async ({
	browser
}) => {
	await sheetForm({ [MEMBER.email]: 'tok-member' });
	const { guest, form } = await fill(browser, `/f/${FORM_ID}?invite=tok-member`);
	await form.getByLabel('C11(a) · Scope 1 emissions · tCO2e Feb').fill('39');
	await form.getByRole('button', { name: 'Send' }).click();
	await expect(form.getByRole('heading', { name: /Thanks/ })).toBeVisible();
	expect(await cell(0, 'C11(a)', 'Feb')).toBe('39');
	const v = await db.execute({
		sql: `select v.user_id from note_versions v join notes n on n.id = v.note_id where n.public_id = ? order by v.version desc limit 1`,
		args: [ID]
	});
	expect(v.rows[0].user_id).toBe(MEMBER.id);
	await guest.close();
});

test('without an invite the rows stay hidden, and a revoked link stops working', async ({
	browser,
	request
}) => {
	await sheetForm({ [OPS]: 'tok-ops' });
	const { guest, form } = await fill(browser, `/f/${FORM_ID}`);
	await form.getByLabel('Your email').fill(OPS);
	await form.keyboard.press('Enter');
	await expect(
		form.getByText('Open this form from the link in your invite email to see your rows here.')
	).toBeVisible();
	await guest.close();

	// Someone else's row sent through the API is dropped: it isn't one of this person's rows.
	const res = await request.post(`/f/${FORM_ID}/submit`, {
		headers: { origin: BASE_URL },
		data: {
			invite: 'tok-ops',
			answers: { numbers: [{ _row: 'C11(a) · Scope 1 emissions · tCO2e', Feb: '999' }] }
		}
	});
	expect(res.status()).toBe(201);
	expect(await cell(0, 'C11(a)', 'Feb')).toBe('');

	await db.execute(`update form_invites set revoked_at = 1 where token = 'tok-ops'`);
	const dead = await request.post(`/f/${FORM_ID}/submit`, {
		headers: { origin: BASE_URL },
		data: { invite: 'tok-ops', answers: { numbers: [] } }
	});
	expect(dead.status()).toBe(403);
});

test('the published page shows the values, not the formulas', async ({ page }) => {
	await open(page, `/${ID}`);
	const body = page.locator('main');
	await expect(body.getByRole('cell', { name: '238', exact: true })).toBeVisible();
	await expect(body).not.toContainText('=SUM');
});

test('New sheet starts a monthly collection sheet', async ({ page }) => {
	await open(page, '/notes');
	await page.getByRole('button', { name: 'New sheet' }).click();
	await expect(page).toHaveURL(/\/notes\/[^/]+\/sheet$/);
	await expect(page.getByRole('heading', { name: 'Monthly data collection' })).toBeVisible();
	await expect(page.getByRole('tablist', { name: 'Sheets' }).getByRole('tab')).toHaveText([
		'Environment',
		'Social',
		'Governance'
	]);
	await expect(
		page.getByRole('complementary', { name: 'Collect' }).getByText('No rows have an owner yet.')
	).toBeVisible();

	// An owner typed into the grid shows up as someone to ask.
	await gridCell(page, 'D2').click();
	await page.keyboard.type(OPS);
	await page.keyboard.press('Enter');
	await expect(
		page.getByRole('complementary', { name: 'Collect' }).getByRole('list', { name: 'People' })
	).toContainText(OPS);
});
