import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyChanges,
	findRefs,
	notePrompt,
	paragraphAfter,
	paragraphAt,
	plainRewrite,
	resolve,
	type Change
} from './linked.ts';
import { noteLinks } from './records.ts';

const SHEET = `---
title: FY2026
mdpubs-sheet: true
mdpubs-sheet-key: Code
---

## Environment

| Code | Metric | Jan | Feb | Total |
| --- | --- | ---: | ---: | ---: |
| C4(a) | Energy | 120 | 118 | =SUM(C2:D2) |
| C9(a) | Water | 3.2 | 3.1 | =SUM(C3:D3) |

## Goals {#goal}

Net zero by 2040.

More detail here.

## Later

Nothing.
`;

const DOC = `---
title: Report
mdpubs-rewrite: esg-tone
---

We used [200](/k3x9#Environment/C4(a)/Total) MWh. That 200 MWh is our biggest cost.

Our aim: [old aim](https://mdpubs.com/k3x9#goal "live"). See [the goals](/k3x9#goal) too.

<!-- mdpubs:from /k3x9#Environment rows=C9(a) cols=Feb,Total rewrite=board-voice -->
stale
<!-- /mdpubs:from -->

Water stayed flat.

\`[9](/k3x9#Environment/C4(a)/Total)\` is code, so it stays.
`;

test('finds inline cells, live headings and blocks, and skips plain links and code', () => {
	const refs = findRefs(DOC, ['mdpubs.com']);
	assert.deepEqual(
		refs.map((r) => [r.kind, r.text.trim(), r.frag, r.prompt]),
		[
			['inline', '200', 'Environment/C4(a)/Total', null],
			['inline', 'old aim', 'goal', null],
			['block', 'stale', 'Environment', 'board-voice']
		]
	);
	assert.deepEqual(refs[2].kind === 'block' && refs[2].opts, {
		rows: 'C9(a)',
		cols: 'Feb,Total',
		rewrite: 'board-voice'
	});
	assert.equal(notePrompt(DOC), 'esg-tone');
	assert.deepEqual(noteLinks(DOC, ['mdpubs.com']), ['k3x9']);
	assert.deepEqual(noteLinks('<!-- mdpubs:from /zz99#T -->\nx\n<!-- /mdpubs:from -->', []), [
		'zz99'
	]);
});

test('resolves a computed cell, a heading line and a picked table', () => {
	const [cell, aim, block] = findRefs(DOC, ['mdpubs.com']);
	assert.equal(resolve(cell, SHEET), '238');
	assert.equal(resolve(aim, SHEET), 'Net zero by 2040.');
	assert.equal(
		resolve(block, SHEET),
		'| Code | Feb | Total |\n| --- | ---: | ---: |\n| C9(a) | 3.1 | 6.3 |\n'
	);
	assert.equal(resolve({ ...cell, frag: 'Environment/C99/Total' }, SHEET), null);
});

test('a block can hold a whole section, and changes go in place', () => {
	const doc = `<!-- mdpubs:from /k3x9#goal -->\nold\n<!-- /mdpubs:from -->\n`;
	const [ref] = findRefs(doc, []);
	const to = resolve(ref, SHEET)!;
	assert.equal(to, 'Net zero by 2040.\n\nMore detail here.\n');
	const out = applyChanges(doc, [{ ref, from: ref.text, to }]);
	assert.equal(
		out,
		`<!-- mdpubs:from /k3x9#goal -->\nNet zero by 2040.\n\nMore detail here.\n<!-- /mdpubs:from -->\n`
	);

	const refs = findRefs(DOC, ['mdpubs.com']);
	const changes: Change[] = refs.map((r) => ({ ref: r, from: r.text, to: resolve(r, SHEET)! }));
	const next = applyChanges(DOC, changes);
	assert.match(next, /We used \[238\]\(\/k3x9#Environment\/C4\(a\)\/Total\) MWh/);
	assert.match(next, /\[Net zero by 2040\.\]\(https:\/\/mdpubs\.com\/k3x9#goal "live"\)/);
	assert.match(next, /rewrite=board-voice -->\n\| Code \| Feb \| Total \|/);
	// Refreshing again changes nothing.
	const again = findRefs(next, ['mdpubs.com']).filter((r) => resolve(r, SHEET) !== r.text);
	assert.equal(again.length, 0);
});

test('without AI, the old value is swapped in the prose but not inside links', () => {
	const p = paragraphAt(DOC, DOC.indexOf('[200]'));
	assert.equal(
		p.text,
		'We used [200](/k3x9#Environment/C4(a)/Total) MWh. That 200 MWh is our biggest cost.'
	);
	assert.equal(
		plainRewrite(p.text, '200', '238'),
		'We used [200](/k3x9#Environment/C4(a)/Total) MWh. That 238 MWh is our biggest cost.'
	);
	assert.equal(plainRewrite('Up 1200 units.', '200', '238'), null);
	const block = findRefs(DOC, ['mdpubs.com'])[2];
	assert.equal(paragraphAfter(DOC, block.end)?.text, 'Water stayed flat.');
});
