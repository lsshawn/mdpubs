import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMath } from './progress-math.ts';
import { parseCustomComponents } from './custom-components-parser.ts';

const helpers = { getDayOfYear: () => 100, getTotalDaysInYear: () => 365 };

test('sums with the date helpers work', () => {
	assert.equal(evaluateMath('getDayOfYear()', helpers), 100);
	assert.equal(evaluateMath('getTotalDaysInYear() - getDayOfYear()', helpers), 265);
	assert.equal(evaluateMath('(2 + 3) * -4 / 2', helpers), -10);
});

test('nothing else is read, let alone run', () => {
	for (const bad of [
		'globalThis.__pwned = 1',
		'(()=>1)()',
		'process.exit()',
		'constructor()',
		'toString()',
		'getDayOfYear',
		'1; 2',
		'1 +',
		'1/0'
	])
		assert.equal(evaluateMath(bad, helpers), null, bad);
});

test('a note can not run code through a progress bar', () => {
	const g = globalThis as { __pwned?: number };
	delete g.__pwned;
	parseCustomComponents('::progress[{globalThis.__pwned=1}/100]');
	assert.equal(g.__pwned, undefined);
	assert.match(parseCustomComponents('::progress[{getTotalWeeks()}/52]'), /data-value="52"/);
});
