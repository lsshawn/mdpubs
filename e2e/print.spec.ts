/**
 * A report as a PDF: a company block carrying an inline SVG chart, a cover
 * page, forced page breaks, and a running header, footer and page numbers on
 * every page but the cover. The PDF is read back with pdftotext.
 *
 * /api/pdf hands the page to Cloudflare Browser Run, which hangs under vite
 * dev, so this prints the same page with Playwright's Chromium and the same
 * options (A4, backgrounds, the page's own @page size). The route only
 * forwards; the layout under test is the page's print CSS.
 */
import { test, expect } from '@playwright/test';
import { createClient } from '@libsql/client';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DB_URL, OWNER } from './fixtures.ts';

const db = createClient({ url: DB_URL });
const asOwner = { authorization: `Bearer ${OWNER.session}` };
const ORG = { id: 'e2e-print-org', slug: 'e2e-printco', name: 'Print Co' };
const MARK = 'e2e-print';
const OUT = 'e2e/.tmp/results';

let hasPoppler = true;
try {
	execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
} catch {
	hasPoppler = false;
}

async function cleanup() {
	const mine = `select id from notes where title like '${MARK}%' or org_id = '${ORG.id}'`;
	for (const [t, c] of [
		['note_props', 'note_id'],
		['note_links', 'from_note_id'],
		['note_versions', 'note_id']
	])
		await db.execute(`delete from ${t} where ${c} in (${mine})`);
	await db.execute(`delete from notes where id in (${mine})`);
	await db.execute(`delete from org_blocks where org_id = '${ORG.id}'`);
	await db.execute(`delete from org_members where org_id = '${ORG.id}'`);
	await db.execute(`delete from organizations where id = '${ORG.id}'`);
}

// One line per element: a blank line would end the HTML block in markdown.
// The script and the onload are there to be removed.
const CHART = [
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 220" width="480" height="220" role="img" aria-label="Emissions by scope" onload="alert(1)">',
	'<defs><linearGradient id="bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0f766e"></stop><stop offset="100%" stop-color="#5eead4"></stop></linearGradient></defs>',
	'<line x1="40" y1="180" x2="460" y2="180" stroke="#555"></line>',
	'<rect x="70" y="60" width="80" height="120" fill="url(#bar)"></rect>',
	'<rect x="200" y="100" width="80" height="80" fill="url(#bar)"></rect>',
	'<rect x="330" y="30" width="80" height="150" fill="url(#bar)"></rect>',
	'<text x="110" y="200" text-anchor="middle" font-size="13">Scope 1</text>',
	'<text x="240" y="200" text-anchor="middle" font-size="13">Scope 2</text>',
	'<text x="370" y="200" text-anchor="middle" font-size="13">Scope 3</text>',
	'<text x="110" y="52" text-anchor="middle" font-size="12">412 t</text>',
	'<script>alert(1)</script>',
	'</svg>'
].join('\n');

const lorem =
	'We measured every site for the full year and checked each figure against the meter readings and the supplier invoices. Where a reading was missing we used the average of the months around it and marked the cell.';
const section = (n: number) =>
	Array.from({ length: n }, (_, i) => `${lorem} Paragraph ${i + 1}.`).join('\n\n');
const BREAK = '<div style="break-before: page"></div>';

const report = `---
title: ${MARK} report
mdpubs-company: ${ORG.slug}
mdpubs-header: none
mdpubs-print:
  header: Print Co ESG report 2026
  header-right: Draft
  footer: Confidential
  page-numbers: "Page {page} of {pages}"
  cover: true
  cover-background: "#23452F"
---

# Sustainability report 2026

Print Co Sdn. Bhd.

Prepared for the board, January 2027.

${BREAK}

## Emissions

<!-- mdpubs-block: emissions-chart -->

| Scope | 2025 | 2026 |
| --- | ---: | ---: |
| Scope 1 | 455 t | 412 t |
| Scope 2 | 301 t | 276 t |
| Scope 3 | 540 t | 515 t |

${section(3)}

${BREAK}

## Energy

${section(4)}

${BREAK}

## Water

${section(4)}
`;

test.beforeEach(async ({ context }) => {
	await cleanup();
	await db.execute({
		sql: `insert into organizations (id, slug, name) values (?, ?, ?)`,
		args: [ORG.id, ORG.slug, ORG.name]
	});
	await db.execute({
		sql: `insert into org_members (id, org_id, user_id, role) values (?, ?, ?, 'owner')`,
		args: [`${ORG.id}-owner`, ORG.id, OWNER.id]
	});
	await db.execute({
		sql: `insert into org_blocks (id, org_id, name, description, content) values (?, ?, ?, ?, ?)`,
		args: [`${ORG.id}-chart`, ORG.id, 'emissions-chart', 'The emissions chart', CHART]
	});
	await context.addCookies([
		{ name: 'auth-session', value: OWNER.session, domain: 'localhost', path: '/' }
	]);
});
test.afterAll(cleanup);

async function publishReport(request: import('@playwright/test').APIRequestContext) {
	const res = await request.post('/mcp', {
		headers: asOwner,
		data: {
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: {
				name: 'publish_document',
				arguments: { title: `${MARK} report`, markdown: report }
			}
		}
	});
	const out = (await res.json()).result;
	expect(out.isError, out.content[0].text).toBeFalsy();
	return (out.content[0].text as string).match(/id: (\S+)/)![1];
}

test('a block keeps its inline SVG chart, minus the script', async ({ page, request }) => {
	const id = await publishReport(request);
	await page.goto(`/${id}`);
	const chart = page.getByRole('img', { name: 'Emissions by scope' });
	await expect(chart).toBeVisible();
	await expect(chart.locator('rect')).toHaveCount(3);
	await expect(chart.locator('text').first()).toHaveText('Scope 1');
	await expect(chart.locator('linearGradient')).toHaveCount(1);
	await expect(chart.locator('rect').first()).toHaveAttribute('fill', 'url(#bar)');
	await expect(chart).not.toHaveAttribute('onload', /.*/);
	await expect(page.locator('article script')).toHaveCount(0);
	// The forced page breaks survive the cleaner as inline style.
	await expect(page.locator('article div[style*="break-before"]')).toHaveCount(3);
	await chart.screenshot({ path: `${OUT}/print-chart.png` });
});

test('PDF: cover page, then header, footer and page numbers', async ({ browser, request }) => {
	test.skip(!hasPoppler, 'needs pdftotext (poppler) to read the PDF back');
	const id = await publishReport(request);
	// A visitor without a login, the way /api/pdf renders a public note.
	const visitor = await browser.newContext();
	const page = await visitor.newPage();
	await page.goto(`/${id}`, { waitUntil: 'networkidle' });
	mkdirSync(OUT, { recursive: true });
	const file = `${OUT}/print-report.pdf`;
	writeFileSync(
		file,
		await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })
	);
	await visitor.close();

	const info = execFileSync('pdfinfo', [file]).toString();
	expect(info).toMatch(/Page size:\s+59[56]\.\d+ x 84[12]\.\d+ pts \(A4\)/);
	const pages = Number(info.match(/Pages:\s+(\d+)/)![1]);
	expect(pages).toBe(4);

	const text = (p: number) =>
		execFileSync('pdftotext', ['-layout', '-f', `${p}`, '-l', `${p}`, file, '-']).toString();

	const cover = text(1);
	expect(cover).toContain('Sustainability report 2026');
	expect(cover).not.toContain('Print Co ESG report 2026');
	expect(cover).not.toContain('Confidential');
	expect(cover).not.toMatch(/Page 1 of/);

	for (let p = 2; p <= pages; p++) {
		const t = text(p);
		expect(t, `page ${p}`).toContain('Print Co ESG report 2026');
		expect(t, `page ${p}`).toContain('Draft');
		expect(t, `page ${p}`).toContain('Confidential');
		expect(t, `page ${p}`).toContain(`Page ${p} of ${pages}`);
	}
	// Each forced break starts its section on a new page.
	expect(text(2)).toContain('Emissions');
	expect(text(3)).toContain('Energy');
	expect(text(4)).toContain('Water');
	// cover-background paints all of page 1, margins included; the rest stay white.
	const corner = (p: number) => {
		const ppm = execFileSync('pdftoppm', ['-r', '10', '-f', `${p}`, '-l', `${p}`, file]);
		// P6 header: magic, width height, maxval, then RGB bytes.
		const at = ppm.indexOf(0x0a, ppm.indexOf(0x0a, ppm.indexOf(0x0a) + 1) + 1) + 1;
		return [...ppm.subarray(at, at + 3)];
	};
	expect(corner(1)).toEqual([0x23, 0x45, 0x2f]);
	expect(corner(2)).toEqual([255, 255, 255]);
	// The chart is vector: its labels are text in the PDF, not pixels.
	expect(text(2)).toContain('Scope 3');
	expect(text(2)).toContain('412 t');
});
