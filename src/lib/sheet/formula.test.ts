import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	SheetEvaluator,
	cellName,
	colIndex,
	colName,
	display,
	formulaAfterRowDelete,
	shiftFormula
} from './formula.ts';

/** Evaluate a grid of typed cells; returns what each cell shows. */
function run(rows: string[][]) {
	const ev = new SheetEvaluator((r, c) => rows[r]?.[c], rows.length, rows[0].length);
	return rows.map((row, r) => row.map((_, c) => display(ev.value(r, c))));
}

test('addresses follow Excel: A..Z, AA, and the header is row 1', () => {
	assert.equal(colName(0), 'A');
	assert.equal(colName(25), 'Z');
	assert.equal(colName(26), 'AA');
	assert.equal(colIndex('AB'), 27);
	assert.equal(cellName(0, 1), 'B2');
});

test('a monthly total sums across the row and skips blanks and text', () => {
	// Code | Jan | Feb | Mar | Total
	const out = run([['C4(a)', '120', '', 'n/a', '=SUM(B2:D2)']]);
	assert.equal(out[0][4], '120');
});

test('arithmetic, precedence, percentages and float noise', () => {
	const out = run([['10', '4', '=A2+B2*2', '=(A2+B2)/4', '=2^3^2', '=0.1+0.2', '=50%*A2', '=-A2']]);
	assert.deepEqual(out[0].slice(2), ['18', '3.5', '512', '0.3', '5', '-10']);
});

test('functions: AVERAGE, MIN, MAX, COUNT, COUNTA, ROUND, ABS, IF', () => {
	const out = run([
		['3', '5', '', 'x', '=AVERAGE(A2:D2)', '=MIN(A2:B2)', '=MAX(A2:B2)', '=COUNT(A2:D2)'],
		['=COUNTA(A2:D2)', '=ROUND(2/3,2)', '=ABS(-4)', '=IF(A2>B2,"up","down")', '=A2&"t"', '', '', '']
	]);
	assert.deepEqual(out[0].slice(4), ['4', '3', '5', '2']);
	assert.deepEqual(out[1].slice(0, 5), ['3', '0.67', '4', 'down', '3t']);
});

test('errors are values: #DIV/0!, #VALUE!, #REF!, #NAME?, #CYCLE!', () => {
	const out = run([['=1/0', '="a"*2', '=Z99', '=NOPE(1)', '=F2', '=E2', '=SUM(A2:B2)']]);
	assert.deepEqual(out[0], [
		'#DIV/0!',
		'#VALUE!',
		'#REF!',
		'#NAME?',
		'#CYCLE!',
		'#CYCLE!',
		'#DIV/0!'
	]);
});

test('numbers with thousands separators count as numbers', () => {
	assert.equal(run([['1,200', '300', '=A2+B2']])[0][2], '1500');
});

test('copying a formula moves its relative refs and keeps the pinned ones', () => {
	assert.equal(shiftFormula('=SUM(B2:M2)', 1, 0), '=SUM(B3:M3)');
	assert.equal(shiftFormula('=B2*$A$1+$C2', 2, 1), '=C4*$A$1+$C4');
	assert.equal(shiftFormula('=IF(A2>0,"B2","")', 1, 0), '=IF(A3>0,"B2","")');
});

test('deleting a row moves refs below it up and breaks refs to it', () => {
	// Data row 1 is sheet row 3.
	assert.equal(formulaAfterRowDelete('=SUM(B4:M4)', 1), '=SUM(B3:M3)');
	assert.equal(formulaAfterRowDelete('=B3*2', 1), '=#REF!*2');
	assert.equal(formulaAfterRowDelete('=SUM(B2:B5)', 1), '=SUM(B2:B4)');
	assert.equal(formulaAfterRowDelete('=SUM(B2:M2)', 1), '=SUM(B2:M2)');
	const out = run([['=#REF!*2']]);
	assert.equal(out[0][0], '#REF!');
});
