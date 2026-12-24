import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardColumns, noteLinks, readProps, readView, setProp } from './records.ts';

const NOTE = `---
title: Fix login bug
tags: [sprint, auth]
status: Doing
assignee:
  - ana
  - "ben"
due: 2026-12-30 # end of sprint
mdpubs-company: acme
---

Body text.
`;

test('fields are read from the frontmatter, lists split, settings left out', () => {
	assert.deepEqual(readProps(NOTE), [
		{ key: 'tags', value: 'sprint' },
		{ key: 'tags', value: 'auth' },
		{ key: 'status', value: 'Doing' },
		{ key: 'assignee', value: 'ana' },
		{ key: 'assignee', value: 'ben' },
		{ key: 'due', value: '2026-12-30' }
	]);
});

test('setting a field changes one line and keeps the rest as written', () => {
	const out = setProp(NOTE, 'status', 'Done');
	assert.equal(out, NOTE.replace('status: Doing', 'status: Done'));
	// A block list is replaced whole.
	const two = setProp(NOTE, 'assignee', ['cat']);
	assert.ok(two.includes('assignee: [cat]\ndue:'));
	assert.ok(!two.includes('  - ana'));
	// New fields go at the end of the frontmatter; empty removes.
	assert.ok(
		setProp(NOTE, 'priority', 'high').includes('mdpubs-company: acme\npriority: high\n---')
	);
	assert.ok(!setProp(NOTE, 'due', '').includes('due:'));
	// Values YAML would misread are quoted.
	assert.ok(setProp(NOTE, 'status', 'In: review').includes('status: "In: review"'));
	assert.equal(setProp('Just text', 'status', 'Todo'), '---\nstatus: Todo\n---\n\nJust text');
});

test('a view note says what to list and how to group it', () => {
	const view = readView(`---
mdpubs-view: board
mdpubs-view-from: tag:Sprint, team=core
mdpubs-view-columns: [Todo, Doing, Done]
mdpubs-view-fields: [Assignee]
---`);
	assert.deepEqual(view, {
		kind: 'board',
		from: [{ tag: 'sprint' }, { key: 'team', value: 'core' }],
		group: 'status',
		columns: ['Todo', 'Doing', 'Done'],
		fields: ['assignee'],
		date: 'due'
	});
	assert.equal(readView(NOTE), null);
	assert.deepEqual(boardColumns(view!, ['doing', 'Blocked', '']), [
		'Todo',
		'Doing',
		'Done',
		'Blocked'
	]);
});

test('links to other notes are found in ordinary markdown links', () => {
	const md = `See [the plan](/k3x9q2ab), [the form](https://mdpubs.com/f/frm12345?x=1),
[edit](/notes/ed1t0001/edit) and [same again](https://www.mdpubs.com/k3x9q2ab#goals).
Not [google](https://google.com/abcdef12), not [login](/login), not \`[x](/c0de0001)\`.

\`\`\`
[nope](/fence001)
\`\`\`
`;
	assert.deepEqual(noteLinks(md, ['mdpubs.com']), ['k3x9q2ab', 'frm12345', 'ed1t0001']);
});
