import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	allPeriods,
	applyOps,
	computed,
	isSheet,
	parseSheet,
	periodStatus,
	rowRef,
	rowsOwnedBy,
	serializeSheet,
	withComputedValues
} from './markdown.ts';

/** A cut of Bursa's common indicators, collected monthly. */
const ESG = `---
title: FY2026 S&G data
mdpubs-sheet: true
mdpubs-sheet-key: Code
---

Fill in your rows each month. Totals add up by themselves.

## Environment

| Code | Metric | Unit | Owner | Jan | Feb | Mar | Total |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| C4(a) | Total energy consumption | MWh | ops@acme.test | 120 | 118 |  | =SUM(E2:G2) |
| C9(a) | Total water used | ML | ops@acme.test | 3.2 |  |  | =SUM(E3:G3) |
| C11(a) | Scope 1 emissions | tCO2e | esg@acme.test, ops@acme.test | 40 | 41 |  | =SUM(E4:G4) |

## Social

| Code | Metric | Unit | Owner | Jan | Feb | Mar |
| --- | --- | --- | --- | --- | --- | --- |
| C5(a) | Work-related fatalities | count | hr@acme.test | 0 |  |  |

\`\`\`
| not | a sheet |
| --- | --- |
\`\`\`
`;

test('a sheet note is recognised by its frontmatter', () => {
	assert.ok(isSheet(ESG));
	assert.ok(!isSheet('---\ntitle: x\n---\n| a |\n| --- |'));
	assert.ok(!isSheet('---\nmdpubs-sheet: false\n---\n'));
});

test('every table is a sheet named by the heading above it; code blocks are not', () => {
	const doc = parseSheet(ESG);
	assert.deepEqual(
		doc.tables.map((t) => t.name),
		['Environment', 'Social']
	);
	assert.equal(doc.tables[0].rows.length, 3);
	assert.equal(doc.tables[0].rows[0][1], 'Total energy consumption');
	assert.equal(doc.config.key, 'Code');
});

test('an unchanged sheet serialises to the same text outside its tables', () => {
	const doc = parseSheet(ESG);
	const out = serializeSheet(doc);
	assert.ok(out.startsWith(ESG.split('## Environment')[0]));
	assert.ok(out.includes('Fill in your rows each month.'));
	assert.ok(out.includes('| not | a sheet |'));
	// Alignment markers survive.
	assert.ok(out.includes('| --- | --- | --- | --- | ---: | ---: | ---: | ---: |'));
	assert.deepEqual(parseSheet(out).tables, doc.tables);
});

test('pipes in a cell are escaped and read back', () => {
	const doc = parseSheet(ESG);
	applyOps(doc, [{ t: 'set', sheet: 1, row: { index: 0 }, col: 'Metric', value: 'a | b' }]);
	const out = serializeSheet(doc);
	assert.ok(out.includes('a \\| b'));
	assert.equal(parseSheet(out).tables[1].rows[0][1], 'a | b');
});

test('totals compute, and the published markdown shows values not formulas', () => {
	const doc = parseSheet(ESG);
	assert.deepEqual(
		computed(doc.tables[0]).map((r) => r[7]),
		['238', '3.2', '81']
	);
	const shown = withComputedValues(ESG);
	assert.ok(!shown.includes('=SUM'));
	assert.ok(shown.includes('| 238 |'));
});

test('an edit lands on its row by key even after rows above it moved', () => {
	const seen = parseSheet(ESG);
	const ref = rowRef(seen, 0, 2); // C11(a), third row when the editor loaded it
	// Meanwhile someone else deleted the first row.
	const latest = parseSheet(ESG);
	applyOps(latest, [{ t: 'deleteRow', sheet: 0, row: rowRef(latest, 0, 0) }]);
	applyOps(latest, [{ t: 'set', sheet: 0, row: ref, col: 'Mar', value: '39' }]);
	const t = latest.tables[0];
	assert.equal(t.rows[1][0], 'C11(a)');
	assert.equal(t.rows[1][6], '39');
	// Its total followed it up a row.
	assert.equal(t.rows[1][7], '=SUM(E3:G3)');
	assert.equal(computed(t)[1][7], '120');
});

test('an edit to a row that is gone is skipped, not written somewhere else', () => {
	const doc = parseSheet(ESG);
	const { applied, skipped } = applyOps(doc, [
		{ t: 'set', sheet: 0, row: { key: 'C99', index: 0 }, col: 'Jan', value: '1' },
		{ t: 'set', sheet: 0, row: { key: 'C4(a)', index: 0 }, col: 'Nope', value: '1' }
	]);
	assert.equal(applied, 0);
	assert.equal(skipped.length, 2);
	assert.equal(doc.tables[0].rows[0][4], '120');
});

test('a new row takes the formulas of the row above; a new column is blank', () => {
	const doc = parseSheet(ESG);
	applyOps(doc, [
		{ t: 'addRow', sheet: 0, values: { Code: 'C10(a)', Metric: 'Total waste generated' } },
		{ t: 'addCol', sheet: 0, name: 'Apr' },
		{ t: 'addCol', sheet: 0, name: 'Jan' }
	]);
	const t = doc.tables[0];
	assert.deepEqual(t.rows[3].slice(0, 2), ['C10(a)', 'Total waste generated']);
	assert.equal(t.rows[3][7], '=SUM(E5:G5)');
	assert.equal(t.header.at(-1), 'Apr');
	assert.equal(t.header.filter((h) => h === 'Jan').length, 1);
});

test('periods are found by name, and status counts each owner by period', () => {
	const doc = parseSheet(ESG);
	assert.deepEqual(allPeriods(doc), ['Jan', 'Feb', 'Mar']);
	const feb = periodStatus(doc, 'Feb');
	assert.deepEqual(feb[0].owners, [
		{ email: 'ops@acme.test', rows: 3, filled: 2 },
		{ email: 'esg@acme.test', rows: 1, filled: 1 }
	]);
	assert.deepEqual(feb[1].owners, [{ email: 'hr@acme.test', rows: 1, filled: 0 }]);
});

test('a person owns the rows that name them, case and brackets aside', () => {
	const doc = parseSheet(ESG);
	assert.deepEqual(rowsOwnedBy(doc, 0, 'OPS@acme.test'), [0, 1, 2]);
	assert.deepEqual(rowsOwnedBy(doc, 0, 'Esg Team <esg@acme.test>'), [2]);
	assert.deepEqual(rowsOwnedBy(doc, 1, 'ops@acme.test'), []);
});

test('periods can be set in the frontmatter, inline or as a list', () => {
	const inline = parseSheet('---\nmdpubs-sheet: true\nmdpubs-sheet-periods: [Jan, Feb]\n---\n');
	assert.deepEqual(inline.config.periods, ['Jan', 'Feb']);
	const list = parseSheet(
		'---\nmdpubs-sheet: true\nmdpubs-sheet-periods:\n  - "2026-01"\n  - 2026-02\n---\n'
	);
	assert.deepEqual(list.config.periods, ['2026-01', '2026-02']);
});

test('a save keeps hand-aligned rows as written and rewrites only the edited row', () => {
	const doc = `---
mdpubs-sheet: true
---

| Metric      | Jan | Feb |
|-------------|----:|----:|
| Energy      | 120 | 118 |
| Water       |   3 |     |
`;
	const parsed = parseSheet(doc);
	applyOps(parsed, [{ t: 'set', sheet: 0, row: { index: 1 }, col: 'Feb', value: '4' }]);
	const out = serializeSheet(parsed).split('\n');
	assert.equal(out[4], '| Metric      | Jan | Feb |');
	assert.equal(out[5], '|-------------|----:|----:|');
	assert.equal(out[6], '| Energy      | 120 | 118 |');
	assert.equal(out[7], '| Water | 3 | 4 |');
});
