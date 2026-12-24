/**
 * Form notes: a markdown questionnaire filled in one question at a time at
 * /f/<id>, with the responses inbox, webhooks, the JSON submit API and the MCP
 * tools. Everything it makes is removed after.
 */
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { createClient } from '@libsql/client';
import { createServer, type Server } from 'node:http';
import { strToU8, zipSync } from 'fflate';
import { BASE_URL, DB_URL, MEMBER, OWNER } from './fixtures.ts';
import { verifySignature } from '../src/lib/helpers/webhook.ts';

const db = createClient({ url: DB_URL });
const ID = 'e2e-form-supplier';
const ORG_FORM = 'e2e-form-org';
const ORG = { id: 'e2e-form-orgco', slug: 'e2e-formco', name: 'Form Co' };
const asOwner = { authorization: `Bearer ${OWNER.session}` };

const FORM = (extra = '') => `---
title: Supplier check-in
mdpubs-form: true
mdpubs-form-email: required
mdpubs-form-one-per-email: true
mdpubs-form-hidden: [ref]
mdpubs-form-submit: Send my answers
${extra}---

We collect a few numbers each month.

## What's your company called? {#company}
type: text
required: true

## Which sites does this cover? {#sites}
type: choice
multiple: true
other: true

- Kuala Lumpur
- Penang

## Your sector {#sector}
type: dropdown

- Manufacturing
- Logistics

## Do you meter your energy use? {#metered}
type: yesno
required: true

## Energy use this month {#energy}
type: grid
show-if: metered = yes
rows: Electricity, Diesel
columns:
- Amount: number
- Unit: select(kWh, MWh, L)
import: true

## Staff on site {#staff}
type: number
unit: people
min: 0

## Reporting date {#date}
type: date

## How easy was this? {#ease}
type: rating
max: 5

## How likely are you to recommend us? {#nps}
type: nps
labels: Not likely, Very likely

## That's the numbers done. {#break}
type: statement

## Anything else? {#notes}
type: long

## Supporting documents {#docs}
type: file
accept: .pdf, .csv
`;

// ------------------------------------------------------------------ webhooks

type Got = {
	event: string;
	signature: string | null;
	raw: string;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- webhook bodies are read field by field in asserts
	body: Record<string, any>;
};
let got: Got[] = [];
let server: Server;
let hookUrl = '';
let hookSecret = '';

async function cleanup() {
	await db.execute(
		`delete from form_invites where note_id in (select id from notes where public_id in ('${ID}', '${ORG_FORM}') or (user_id = '${OWNER.id}' and title in ('Monthly supplier data request', 'Site safety check')))`
	);
	await db.execute(
		`delete from form_responses where note_id in (select id from notes where public_id in ('${ID}', '${ORG_FORM}') or (user_id = '${OWNER.id}' and title in ('Monthly supplier data request', 'Site safety check')))`
	);
	await db.execute(
		`delete from note_versions where note_id in (select id from notes where public_id in ('${ID}', '${ORG_FORM}') or (user_id = '${OWNER.id}' and title in ('Monthly supplier data request', 'Site safety check')))`
	);
	await db.execute(
		`delete from notes where public_id in ('${ID}', '${ORG_FORM}') or (user_id = '${OWNER.id}' and title in ('Monthly supplier data request', 'Site safety check'))`
	);
	await db.execute(`delete from org_members where org_id = '${ORG.id}'`);
	await db.execute(`delete from organizations where id = '${ORG.id}'`);
}

async function seed(content = FORM()) {
	await cleanup();
	const now = Math.floor(Date.now() / 1000) + 6000;
	await db.execute({
		sql: `insert into notes (public_id, user_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
		      values (?, ?, 'Supplier check-in', ?, 'md', 3, ?, ?, '[]', 1)`,
		args: [ID, OWNER.id, content, now, now]
	});
	// Ana and Ben were sent the form.
	for (const who of ['ana', 'ben'])
		await db.execute({
			sql: `insert into form_invites (id, note_id, email, token, sent_at, created_at) select ?, id, ?, ?, ?, ? from notes where public_id = ?`,
			args: [`inv_e2e_${who}`, `${who}@acme.test`, `tok-${who}`, now, now, ID]
		});
}

test.beforeAll(async ({ request }) => {
	server = createServer((req, res) => {
		let raw = '';
		req.on('data', (c) => (raw += c));
		req.on('end', () => {
			got.push({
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
	const res = await request.post('/api/webhooks', {
		headers: asOwner,
		data: {
			url: hookUrl,
			events: [
				'form.submitted',
				'form.updated',
				'form.archived',
				'form.unarchived',
				'form.deleted',
				'form.restored'
			]
		}
	});
	expect(res.status(), await res.text()).toBe(201);
	hookSecret = (await res.json()).secret;
});

test.beforeEach(async () => {
	got = [];
	await seed();
});

test.afterAll(async () => {
	await cleanup();
	await db.execute(`delete from webhooks`);
	server.close();
});

// ------------------------------------------------------------------ helpers

async function responses(publicId = ID) {
	const r = await db.execute({
		sql: `select r.* from form_responses r join notes n on n.id = r.note_id where n.public_id = ? order by r.created_at`,
		args: [publicId]
	});
	return r.rows.map((row) => ({ ...row, answers: JSON.parse(String(row.answers)) }));
}

const ok = (page: Page) => page.getByRole('button', { name: /^(OK|Send my answers)/ });
const title = (page: Page) => page.locator('#q-title');

async function openForm(page: Page, query = '') {
	await page.goto(`/f/${ID}${query}`);
	await page.waitForLoadState('networkidle');
}

/** Each seeded invite's link token: tok-<name>. */
const inviteToken = (_publicId: string, email: string) => `tok-${email.split('@')[0]}`;

/** A real .xlsx: inline-string and number cells, one sheet. */
function xlsx(rows: (string | number)[][]): Buffer {
	const col = (i: number) => String.fromCharCode(65 + i);
	const cells = rows
		.map(
			(r, i) =>
				`<row r="${i + 1}">${r
					.map((v, j) =>
						typeof v === 'number'
							? `<c r="${col(j)}${i + 1}"><v>${v}</v></c>`
							: `<c r="${col(j)}${i + 1}" t="inlineStr"><is><t>${v}</t></is></c>`
					)
					.join('')}</row>`
		)
		.join('');
	const files = {
		'[Content_Types].xml': strToU8(
			'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
		),
		'_rels/.rels': strToU8(
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
		),
		'xl/workbook.xml': strToU8(
			'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Energy" sheetId="1" r:id="rId1"/></sheets></workbook>'
		),
		'xl/_rels/workbook.xml.rels': strToU8(
			'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
		),
		'xl/worksheets/sheet1.xml': strToU8(
			`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells}</sheetData></worksheet>`
		)
	};
	return Buffer.from(zipSync(files));
}

/** Answer the steps up to the grid: email, company, sites, sector, metered = yes. */
async function upToGrid(page: Page, email = 'ana@acme.test') {
	await openForm(page);
	await page.getByRole('button', { name: 'Start' }).click();
	await page.getByLabel('Your email').fill(email);
	await page.keyboard.press('Enter');
	await page.getByLabel("What's your company called?").fill('Acme Sdn Bhd');
	await page.keyboard.press('Enter');
	await expect(title(page)).toContainText('Which sites');
	await page.getByRole('button', { name: /Penang/ }).click();
	await ok(page).click();
	await page.getByLabel('Your sector').selectOption('Logistics');
	await ok(page).click();
	await expect(title(page)).toContainText('Do you meter');
	await page.keyboard.press('y');
	await expect(title(page)).toContainText('Energy use this month');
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

async function submitApi(request: APIRequestContext, body: Record<string, unknown>, id = ID) {
	return request.post(`/f/${id}/submit`, { data: body, headers: { origin: BASE_URL } });
}

const goodAnswers = {
	company: 'Beta Bhd',
	sites: ['Kuala Lumpur'],
	metered: true,
	energy: [
		{ _row: 'Electricity', Amount: '1,200', Unit: 'kwh' },
		{ _row: 'Diesel', Amount: 50, Unit: 'L' }
	],
	staff: 40,
	ease: 5,
	nps: 9
};

// ------------------------------------------------------------------ filling in

test('a respondent fills in every kind of question, one at a time', async ({ page }) => {
	await openForm(page, '?ref=crm-42');
	await expect(page.getByRole('heading', { name: 'Supplier check-in' })).toBeVisible();
	await expect(page.getByText('We collect a few numbers each month.')).toBeVisible();
	await expect(page.getByText('11 questions')).toBeVisible();
	await page.keyboard.press('Enter');

	// Email first, since the form asks for one.
	await expect(title(page)).toHaveText("What's your email?");
	await page.getByLabel('Your email').fill('not an email');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toHaveText('That email address looks wrong.');
	await page.getByLabel('Your email').fill('ana@acme.test');
	await page.keyboard.press('Enter');

	// Required text: an empty OK is refused.
	await expect(title(page)).toContainText(/What's your company called\?\s*\*/);
	await ok(page).click();
	await expect(page.getByRole('alert')).toHaveText('This one is required.');
	await page.getByLabel("What's your company called?").fill('Acme Sdn Bhd');
	await page.keyboard.press('Enter');

	// Choice by letter keys, plus an Other.
	await expect(title(page)).toContainText('Which sites');
	await page.keyboard.press('a');
	await page.keyboard.press('b');
	await expect(page.getByRole('button', { name: /Kuala Lumpur/ })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.getByLabel('Other answer').fill('Melaka');
	await page.getByLabel('Other answer').press('Enter');

	await page.getByLabel('Your sector').selectOption('Manufacturing');
	await ok(page).click();

	// Y answers yes and moves on by itself.
	await expect(title(page)).toContainText('Do you meter');
	await page.keyboard.press('y');

	// The grid: typed cells, a unit picked from its options.
	await expect(title(page)).toContainText('Energy use this month');
	await page.getByLabel('Electricity Amount').fill('1,200');
	await page.getByLabel('Electricity Unit').selectOption('kWh');
	await page.getByLabel('Diesel Amount').fill('lots');
	await ok(page).click();
	await expect(page.getByRole('alert')).toHaveText('Diesel: Amount must be a number.');
	await page.getByLabel('Diesel Amount').fill('50');
	await page.getByLabel('Diesel Unit').selectOption('L');
	await expect(page.getByLabel('Diesel Amount')).toHaveValue('50');
	await ok(page).click();

	await expect(title(page)).toContainText('Staff on site');
	await expect(page.getByText('people', { exact: true })).toBeVisible();
	await page.getByLabel('Staff on site').fill('-3');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toHaveText('The smallest is 0.');
	await page.getByLabel('Staff on site').fill('42');
	await page.keyboard.press('Enter');

	await page.getByLabel('Reporting date').fill('2026-12-01');
	await page.keyboard.press('Enter');

	// Digits pick a rating and a 0 to 10 scale.
	await expect(title(page)).toContainText('How easy was this?');
	await page.keyboard.press('4');
	await expect(title(page)).toContainText('How likely');
	await expect(page.getByText('Not likely')).toBeVisible();
	await page.keyboard.press('9');

	await expect(title(page)).toHaveText("That's the numbers done.");
	await ok(page).click();

	await page.getByLabel('Anything else?').fill('Diesel is an estimate.');
	await page.getByLabel('Anything else?').press('Shift+Enter');
	await page.getByLabel('Anything else?').press('Enter');

	await expect(title(page)).toContainText('Supporting documents');
	await page.getByLabel('Upload for Supporting documents').setInputFiles({
		name: 'report.exe',
		mimeType: 'application/octet-stream',
		buffer: Buffer.from('nope')
	});
	await expect(page.getByRole('alert')).toHaveText('Only .pdf, .csv files.');
	await page.getByLabel('Upload for Supporting documents').setInputFiles({
		name: 'report.pdf',
		mimeType: 'application/pdf',
		buffer: Buffer.from('%PDF-1.4 test')
	});
	await expect(page.getByRole('list', { name: 'Uploaded files' })).toContainText('report.pdf');
	await page.getByRole('button', { name: 'Send my answers' }).click();

	await expect(page.getByRole('heading', { name: 'Thanks. Your answers are in.' })).toBeVisible();
	await expect(page.getByLabel('Edit link')).toHaveValue(new RegExp(`/f/${ID}\\?r=rsp_`));

	const [r] = await responses();
	expect(r.email).toBe('ana@acme.test');
	expect(r.form_version).toBe(3);
	const a = r.answers;
	expect(a.company).toBe('Acme Sdn Bhd');
	expect(a.sites).toEqual(['Kuala Lumpur', 'Penang', 'Melaka']);
	expect(a.sector).toBe('Manufacturing');
	expect(a.metered).toBe(true);
	expect(a.energy).toEqual([
		{ _row: 'Electricity', Amount: 1200, Unit: 'kWh' },
		{ _row: 'Diesel', Amount: 50, Unit: 'L' }
	]);
	expect([a.staff, a.date, a.ease, a.nps]).toEqual([42, '2026-12-01', 4, 9]);
	expect(a.notes).toBe('Diesel is an estimate.');
	expect(a.docs[0]).toMatchObject({ name: 'report.pdf', type: 'application/pdf' });
	expect(a._hidden).toEqual({ ref: 'crm-42' });

	// The webhook carried it, signed, with readable answers.
	await expect.poll(() => got.length).toBeGreaterThan(0);
	const hook = got[0];
	expect(hook.event).toBe('form.submitted');
	expect(verifySignature(hookSecret, hook.signature, hook.raw)).toBe(true);
	expect(hook.body.data.response.text['Energy use this month']).toBe(
		'Electricity: Amount 1200, Unit kWh; Diesel: Amount 50, Unit L'
	);
	expect(hook.body.data.response.hidden).toEqual({ ref: 'crm-42' });
	expect(hook.body.data.form.url).toBe(`${BASE_URL}/f/${ID}`);
});

test('answering no skips the question that depends on it', async ({ page }) => {
	await openForm(page);
	await page.getByRole('button', { name: 'Start' }).click();
	await page.getByLabel('Your email').fill('ben@acme.test');
	await page.keyboard.press('Enter');
	await page.getByLabel("What's your company called?").fill('Ben Co');
	await page.keyboard.press('Enter');
	await ok(page).click();
	await ok(page).click();
	await page.keyboard.press('n');
	await expect(title(page)).toContainText('Staff on site');
	await page.getByRole('button', { name: 'Previous question' }).click();
	await expect(title(page)).toContainText('Do you meter');
});

test('a draft survives a reload', async ({ page }) => {
	await upToGrid(page);
	await page.reload();
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'Start' }).click();
	await page.keyboard.press('Enter');
	await expect(page.getByLabel("What's your company called?")).toHaveValue('Acme Sdn Bhd');
});

// ------------------------------------------------------------------ importing a spreadsheet

test('a CSV with its own headers fills the grid by name', async ({ page }) => {
	await upToGrid(page);
	await page.getByLabel('Spreadsheet for Energy use this month').setInputFiles({
		name: 'energy.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(
			'Energy report,,\nSource,Amount used,Unit\nDiesel,"1,050",l\nElectricity,120,mwh\n'
		)
	});
	await expect(page.getByRole('status')).toContainText('Filled from energy.csv.');
	await expect(page.getByLabel('Electricity Amount')).toHaveValue('120');
	await expect(page.getByLabel('Electricity Unit')).toHaveValue('MWh');
	await expect(page.getByLabel('Diesel Amount')).toHaveValue('1050');
	await expect(page.getByLabel('Diesel Unit')).toHaveValue('L');
});

test('an Excel file fills the grid too, and says what it could not find', async ({ page }) => {
	await upToGrid(page);
	await page.getByLabel('Spreadsheet for Energy use this month').setInputFiles({
		name: 'energy.xlsx',
		mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		buffer: xlsx([
			['Fuel', 'Amount'],
			['Electricity', 98.5]
		])
	});
	await expect(page.getByRole('status')).toContainText('Not found in the file: Diesel, Unit.');
	await expect(page.getByLabel('Electricity Amount')).toHaveValue('98.5');
	await expect(page.getByLabel('Diesel Amount')).toHaveValue('');
});

test("a sheet the rules can't read says so (no AI here) and leaves the grid alone", async ({
	page
}) => {
	await upToGrid(page);
	await page.getByLabel('Electricity Amount').fill('7');
	await page.getByLabel('Spreadsheet for Energy use this month').setInputFiles({
		name: 'ledger.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from('Date,Description,Debit\n2026-11-02,TNB bill,840.10\n')
	});
	await expect(page.getByRole('alert')).toContainText("We couldn't match this file's columns");
	await expect(page.getByLabel('Electricity Amount')).toHaveValue('7');
});

// ------------------------------------------------------------------ editing and rules

test('the edit link brings the answers back to change', async ({ page, request }) => {
	const res = await submitApi(request, { email: 'ana@acme.test', answers: goodAnswers });
	expect(res.status()).toBe(201);
	const { editUrl, response } = await res.json();
	expect(response.answers.energy[0]).toEqual({ _row: 'Electricity', Amount: 1200, Unit: 'kWh' });

	await page.goto(editUrl);
	await page.waitForLoadState('networkidle');
	await expect(page.getByText("You're changing the answers you sent before.")).toBeVisible();
	await page.getByRole('button', { name: 'Change answers' }).click();
	// The email is known, so it starts at the first question.
	await expect(page.getByLabel("What's your company called?")).toHaveValue('Beta Bhd');
	await page.getByLabel("What's your company called?").fill('Beta Holdings');
	for (let i = 0; i < 12; i++) {
		if (await page.getByRole('button', { name: 'Send my answers' }).isVisible()) break;
		await ok(page).click();
	}
	await page.getByRole('button', { name: 'Send my answers' }).click();
	await expect(page.getByRole('heading', { name: 'Your answers are updated.' })).toBeVisible();

	const rows = await responses();
	expect(rows).toHaveLength(1);
	expect(rows[0].answers.company).toBe('Beta Holdings');
	await expect.poll(() => got.map((g) => g.event)).toContain('form.updated');

	// A wrong key is refused.
	const bad = await page.goto(editUrl.replace(/k=[^&]+/, 'k=wrong'));
	expect(bad?.status()).toBe(403);
});

test('the submit API checks answers and returns field errors', async ({ request }) => {
	const res = await submitApi(request, {
		answers: {
			sites: ['Mars'],
			ease: 9,
			energy: [{ _row: 'Electricity', Unit: 'gallons' }],
			metered: true
		}
	});
	expect(res.status()).toBe(422);
	const body = await res.json();
	expect(body.errors).toMatchObject({
		_email: 'Your email is required.',
		company: 'This one is required.',
		ease: 'Pick 1 to 5.',
		energy: 'Electricity: Unit must be one of kWh, MWh, L.'
	});
	// "Other" is on, so an unknown site is kept as typed rather than refused.
	expect(body.errors.sites).toBeUndefined();
	expect(await responses()).toHaveLength(0);
});

test('one response per email: a second send without the edit key is refused', async ({
	request
}) => {
	expect(
		(await submitApi(request, { email: 'ana@acme.test', answers: goodAnswers })).status()
	).toBe(201);
	const again = await submitApi(request, { email: 'ANA@acme.test', answers: goodAnswers });
	expect(again.status()).toBe(409);
	expect((await again.json()).error).toContain('already a response from this email');

	// An invite proves who it is, so it updates the same response.
	const invited = await submitApi(request, {
		answers: { ...goodAnswers, company: 'Via invite' },
		invite: inviteToken(ID, 'ana@acme.test')
	});
	expect(invited.status()).toBe(200);
	const rows = await responses();
	expect(rows).toHaveLength(1);
	expect(rows[0].answers.company).toBe('Via invite');
});

test('invite-only and closed forms turn people away', async ({ page, request }) => {
	await seed(FORM('mdpubs-form-invite-only: true\n'));
	await openForm(page);
	await expect(page.getByText('This form is by invite only.')).toBeVisible();
	expect((await submitApi(request, { email: 'x@acme.test', answers: goodAnswers })).status()).toBe(
		403
	);

	// With an invite the email is fixed and the email step is skipped.
	await openForm(page, `?invite=${inviteToken(ID, 'ben@acme.test')}`);
	await page.getByRole('button', { name: 'Start' }).click();
	await expect(title(page)).toContainText("What's your company called?");

	await openForm(page, `?invite=${inviteToken(ID, 'ben@acme.test')}x`);
	await expect(page.getByText('This invite link is not valid.')).toBeVisible();

	await seed(FORM('mdpubs-form-closed: true\n'));
	await openForm(page);
	await expect(page.getByText('This form is closed.')).toBeVisible();
	expect((await submitApi(request, { email: 'x@acme.test', answers: goodAnswers })).status()).toBe(
		403
	);
});

test("a form's published page is the form", async ({ page }) => {
	await page.goto(`/${ID}?ref=abc`);
	await expect(page).toHaveURL(`/f/${ID}?ref=abc`);
});

// ------------------------------------------------------------------ the inbox

test.describe('the responses inbox', () => {
	test.beforeEach(async ({ context, request }) => {
		await context.addCookies([
			{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
		]);
		const upload = await request.post(`/f/${ID}/upload`, {
			multipart: {
				question: 'docs',
				file: { name: 'meter.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') }
			},
			headers: { origin: BASE_URL }
		});
		expect(upload.status(), await upload.text()).toBe(201);
		const file = await upload.json();
		for (const [email, company, ease, extra] of [
			['ana@acme.test', 'Acme', 4, { docs: [file] }],
			['cat@acme.test', 'Cat Co', 2, {}],
			['dan@acme.test', 'Dan Ltd', 5, { metered: false }]
		] as const) {
			const res = await submitApi(request, {
				email,
				answers: { ...goodAnswers, company, ease, ...extra }
			});
			expect(res.status(), await res.text()).toBe(201);
		}
		got = [];
	});

	test('lists responses, opens one, and downloads its file', async ({ page }) => {
		await page.goto(`/notes/${ID}/responses`);
		await page.waitForLoadState('networkidle');
		const list = page.getByRole('table', { name: 'Responses list' });
		await expect(list.getByRole('row')).toHaveCount(4);
		await expect(page.getByRole('tab', { name: /Inbox\s*3/ })).toBeVisible();
		// Who has answered, of the people invited.
		await expect(page.getByText('1 of 2 invited people have answered.')).toBeVisible();
		await expect(page.getByText('Waiting on ben@acme.test.')).toBeVisible();

		await list.getByRole('link', { name: 'ana@acme.test' }).click();
		await expect(page).toHaveURL(/r=rsp_/);
		const detail = page.getByRole('complementary', { name: 'Response' });
		await expect(detail).toContainText('Acme');
		await expect(detail.getByRole('table')).toContainText('Electricity');
		await expect(detail.getByRole('table')).toContainText('1200');
		const download = page.waitForEvent('download');
		await detail.getByRole('link', { name: 'meter.csv' }).click();
		expect((await download).suggestedFilename()).toBe('meter.csv');

		await page.getByLabel('Search responses').fill('Cat Co');
		await page.getByLabel('Search responses').press('Enter');
		await expect(list.getByRole('row')).toHaveCount(2);
	});

	test('archive, delete, restore and delete for good', async ({ page }) => {
		await page.goto(`/notes/${ID}/responses`);
		await page.waitForLoadState('networkidle');
		const list = page.getByRole('table', { name: 'Responses list' });
		const bulk = page.getByRole('toolbar', { name: 'Bulk actions' });

		await page.getByLabel('Select response from cat@acme.test').check();
		await bulk.getByRole('button', { name: 'Archive' }).click();
		await expect(page.getByRole('status')).toHaveText('Archived 1 response.');
		await expect(list.getByRole('row')).toHaveCount(3);
		await page.getByRole('tab', { name: /Archived/ }).click();
		await expect(list).toContainText('cat@acme.test');
		await page.getByLabel('Select response from cat@acme.test').check();
		await bulk.getByRole('button', { name: 'Move to inbox' }).click();
		await expect(page.getByRole('status')).toHaveText('Moved back to the inbox: 1 response.');

		await page.getByRole('tab', { name: /Inbox/ }).click();
		await page.getByLabel('Select response from dan@acme.test').check();
		await bulk.getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByRole('status')).toHaveText('Moved to the trash: 1 response.');
		const rows = await responses();
		expect(rows.find((r) => r.email === 'dan@acme.test')?.deleted_at).not.toBeNull();

		await page.getByRole('tab', { name: /Trash/ }).click();
		await page.getByLabel('Select response from dan@acme.test').check();
		await bulk.getByRole('button', { name: 'Restore' }).click();
		await expect(page.getByRole('status')).toHaveText('Restored 1 response.');

		await page.getByRole('tab', { name: /Inbox/ }).click();
		await page.getByLabel('Select response from dan@acme.test').check();
		await bulk.getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByRole('status')).toHaveText('Moved to the trash: 1 response.');
		await page.getByRole('tab', { name: /Trash/ }).click();
		await page.getByLabel('Select response from dan@acme.test').check();
		await bulk.getByRole('button', { name: 'Delete for good' }).click();
		await bulk.getByRole('button', { name: 'Click again to delete for good' }).click();
		await expect(page.getByRole('status')).toHaveText('Deleted for good: 1 response.');
		expect((await responses()).map((r) => r.email)).not.toContain('dan@acme.test');

		await expect
			.poll(() => got.map((g) => g.event))
			.toEqual([
				'form.archived',
				'form.unarchived',
				'form.deleted',
				'form.restored',
				'form.deleted'
			]);
		expect(got[0].body.data.response.archived).toBe(true);
	});

	test('the summary adds up answers', async ({ page }) => {
		await page.goto(`/notes/${ID}/responses?view=summary`);
		const summary = page.getByRole('region', { name: 'Summary' });
		const ease = summary.getByRole('article').filter({ hasText: 'How easy was this?' });
		await expect(ease).toContainText('3 of 3 answered · average 3.67');
		const energy = summary.getByRole('article').filter({ hasText: 'Energy use this month' });
		// Dan said they don't meter, so only two grids count.
		await expect(energy.getByRole('row').filter({ hasText: 'Electricity' })).toContainText('2400');
	});

	test('CSV export spreads grids into columns', async ({ page }) => {
		const res = await page.request.get(`/notes/${ID}/responses/export`);
		expect(res.status()).toBe(200);
		expect(res.headers()['content-disposition']).toContain('Supplier check-in.csv');
		const csv = (await res.text()).replace(/^\uFEFF/, '');
		const [header, ...lines] = csv.split('\r\n');
		expect(header).toContain('energy / Electricity / Amount');
		expect(header).toContain('energy / Diesel / Unit');
		expect(header.split(',').slice(0, 6)).toEqual([
			'id',
			'email',
			'name',
			'submitted',
			'updated',
			'ref'
		]);
		expect(lines).toHaveLength(3);
		expect(lines.join('\n')).toContain('Cat Co');
	});

	test('invites go out by email, and reminders to who has not answered', async ({ page }) => {
		await page.goto(`/notes/${ID}/responses`);
		await page.waitForLoadState('networkidle');
		await page.getByRole('button', { name: 'Remind 1' }).click();
		await expect(page.getByRole('status')).toHaveText('Sent 1 reminders.');

		await page.getByRole('button', { name: 'Invite people' }).click();
		const dialog = page.getByRole('dialog', { name: 'Invite people' });
		await expect(dialog.getByLabel('Emails to invite')).toHaveValue('');
		await dialog.getByLabel('Emails to invite').fill('eve@acme.test, not-an-email');
		await dialog.getByRole('button', { name: 'Send invites' }).click();
		await expect(dialog.getByRole('alert')).toContainText(
			"These don't look like emails: not-an-email."
		);
		await dialog.getByLabel('Emails to invite').fill('eve@acme.test\nfay@acme.test');
		await dialog.getByRole('button', { name: 'Send invites' }).click();
		await expect(page.getByRole('status')).toHaveText('Sent 2 invites.');
		const tokens = await db.execute(
			`select email, token from form_invites where email in ('eve@acme.test', 'fay@acme.test') and sent_at is not null`
		);
		expect(tokens.rows).toHaveLength(2);
	});

	test("revoking an invite kills that person's link and nobody else's", async ({
		page,
		request
	}) => {
		await page.goto(`/notes/${ID}/responses`);
		await page.waitForLoadState('networkidle');
		await page.getByText('1 of 2 invited people have answered.').click();
		const invited = page.getByRole('list', { name: 'Invited people' });
		await expect(invited.getByRole('listitem').filter({ hasText: 'ana@acme.test' })).toContainText(
			'Answered'
		);
		await invited.getByRole('button', { name: 'Revoke the link for ben@acme.test' }).click();
		await expect(page.getByRole('status')).toHaveText('Revoked the link for ben@acme.test.');
		await expect(invited.getByRole('listitem').filter({ hasText: 'ben@acme.test' })).toContainText(
			'Link revoked'
		);
		const dead = await submitApi(request, { answers: goodAnswers, invite: 'tok-ben' });
		expect(dead.status()).toBe(403);
		const live = await submitApi(request, { answers: goodAnswers, invite: 'tok-ana' });
		expect(live.status()).toBe(200);
	});

	test('only the people who manage a form see its responses', async ({ browser }) => {
		const ctx = await browser.newContext();
		await ctx.addCookies([
			{ name: 'auth-session', value: MEMBER.session, domain: 'localhost', path: '/' }
		]);
		const page = await ctx.newPage();
		expect((await page.goto(`/notes/${ID}/responses`))?.status()).toBe(404);
		expect((await page.request.get(`/notes/${ID}/responses/export`)).status()).toBe(404);

		// A company form: its owners and admins see the answers.
		const now = Math.floor(Date.now() / 1000);
		await db.execute({
			sql: `insert into organizations (id, slug, name, created_at, updated_at) values (?, ?, ?, ?, ?)`,
			args: [ORG.id, ORG.slug, ORG.name, now, now]
		});
		await db.execute({
			sql: `insert into org_members (id, org_id, user_id, role, created_at) values (?, ?, ?, 'admin', ?)`,
			args: [`${ORG.id}-m`, ORG.id, MEMBER.id, now]
		});
		await db.execute({
			sql: `insert into notes (public_id, user_id, org_id, title, content, file_extension, version, created_at, updated_at, tags, is_private)
			      values (?, ?, ?, 'Site safety check', ?, 'md', 1, ?, ?, '[]', 0)`,
			args: [ORG_FORM, OWNER.id, ORG.id, FORM(), now, now]
		});
		const res = await page.goto(`/notes/${ORG_FORM}/responses`);
		expect(res?.status()).toBe(200);
		await expect(page.getByText('No responses yet.')).toBeVisible();
		await ctx.close();
	});
});

// ------------------------------------------------------------------ creating one, and MCP

test('New form starts a form note with every kind of question', async ({ page, context }) => {
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
	await page.goto('/notes');
	await page.waitForLoadState('networkidle');
	await page.getByRole('button', { name: 'New form' }).click();
	await expect(page).toHaveURL(/\/notes\/[^/]+\/edit\?mode=edit$/);
	const id = page.url().split('/notes/')[1].split('/')[0];
	await expect(page.getByRole('link', { name: 'Responses' })).toBeVisible();

	await page.goto('/notes');
	const link = page
		.getByRole('table', { name: 'Notes' })
		.getByRole('link', { name: /Monthly supplier data request/ });
	await expect(link.getByLabel('Form')).toBeVisible();
	await link.click();
	await expect(page).toHaveURL(`/notes/${id}/responses`);

	await page.goto(`/f/${id}`);
	await expect(page.getByText('8 questions')).toBeVisible();
});

test('MCP: publish a form, read, summarise and archive its responses', async ({ request }) => {
	const made = await mcp(request, 'publish_form', {
		title: 'Site safety check',
		markdown:
			'---\ntitle: Site safety check\nmdpubs-form: true\nmdpubs-form-email: optional\n---\n\n## Any incidents this month? {#incidents}\ntype: yesno\nrequired: true\n\n## How many? {#count}\ntype: number\nshow-if: incidents = yes\n\n## Odd one\ntype: wobble\n'
	});
	expect(made.isError).toBe(false);
	const id = made.text.match(/id: (\S+)/)![1];
	expect(made.text).toContain(`Form link (send this): ${BASE_URL}/f/${id}`);
	expect(made.text).toContain('incidents (yesno), count (number), odd-one (text)');
	expect(made.text).toContain('unknown type "wobble"');

	const notForm = await mcp(request, 'publish_form', {
		title: 'x',
		markdown: '---\ntitle: x\n---\n'
	});
	expect(notForm.isError).toBe(true);

	for (const [incidents, count] of [
		[true, 2],
		[false, undefined],
		[true, 1]
	] as const)
		expect((await submitApi(request, { answers: { incidents, count } }, id)).status()).toBe(201);

	const listed = await mcp(request, 'list_form_responses', { id });
	const data = JSON.parse(listed.text);
	expect(data.total).toBe(3);
	expect(data.responses[0].text).toEqual({ 'Any incidents this month?': 'Yes', 'How many?': '1' });

	const summary = JSON.parse((await mcp(request, 'form_summary', { id })).text);
	const count = summary.questions.find((q: { id: string }) => q.id === 'count');
	expect([count.answered, count.sum]).toEqual([2, 3]);

	const ids = data.responses.slice(0, 2).map((r: { id: string }) => r.id);
	const archived = await mcp(request, 'update_form_responses', {
		id,
		response_ids: ids,
		action: 'archive'
	});
	expect(archived.text).toBe('2 of 2 responses changed.');
	expect(JSON.parse((await mcp(request, 'list_form_responses', { id })).text).total).toBe(1);
	expect(
		JSON.parse((await mcp(request, 'list_form_responses', { id, view: 'archived' })).text).total
	).toBe(2);

	const deleted = await mcp(request, 'update_form_responses', {
		id,
		response_ids: [ids[0]],
		action: 'delete'
	});
	expect(deleted.text).toBe('1 of 1 response changed.');

	const invites = await mcp(request, 'send_form_invites', { id, emails: ['gus@acme.test'] });
	expect(invites.text).toBe('Sent to 1: gus@acme.test');
	// Gus hasn't answered, so a reminder goes to him with the same link.
	const before = await db.execute(`select token from form_invites where email = 'gus@acme.test'`);
	const remind = await mcp(request, 'send_form_invites', { id, remind: true });
	expect(remind.text).toBe('Sent to 1: gus@acme.test');
	const after = await db.execute(
		`select token, reminded_at from form_invites where email = 'gus@acme.test'`
	);
	expect(after.rows[0].token).toBe(before.rows[0].token);
	expect(after.rows[0].reminded_at).not.toBeNull();
});
