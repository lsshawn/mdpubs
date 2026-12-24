import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isForm, parseForm } from './schema.ts';
import { answerText, checkAnswers, csvField, flatColumns, flatRow, isVisible } from './answers.ts';
import { aiPrompt, aiRows, mapTable, norm, parseCsv } from './import.ts';

const FORM = `---
title: Supplier sustainability questionnaire
mdpubs-form: true
mdpubs-form-email: required
mdpubs-form-hidden: [ref]
mdpubs-form-submit: Send my answers
---

Thanks for helping. It takes about 5 minutes.

## What's your company called? {#company}
type: text
required: true
placeholder: Acme Sdn Bhd

## How would you rate our onboarding? {#onboarding}
type: rating
max: 5

## How likely are you to recommend us?
type: nps
labels: Not likely, Very likely

## Which sites do you run? {#sites}
type: choice
multiple: true
other: true

- Kuala Lumpur
- Penang

## Do you track energy? {#tracks}
type: yesno
required: true

## Monthly energy use {#energy}
type: grid
show-if: tracks = yes
rows: Electricity, Diesel
columns:
- Jan: number
- Feb: number
- Unit: select(kWh, MWh, L)
import: true

Note: use the meter readings, not the bill.

## Your latest report {#report}
type: file
accept: pdf, .xlsx
`;

test('a form note is recognised by its frontmatter', () => {
	assert.ok(isForm(FORM));
	assert.ok(!isForm('---\ntitle: x\n---\n## Q'));
});

test('every ## heading is a question with its settings, options and help text', () => {
	const f = parseForm(FORM);
	assert.equal(f.title, 'Supplier sustainability questionnaire');
	assert.equal(f.intro, 'Thanks for helping. It takes about 5 minutes.');
	assert.deepEqual(f.config.hidden, ['ref']);
	assert.equal(f.config.submit, 'Send my answers');
	assert.deepEqual(
		f.questions.map((q) => [q.id, q.type]),
		[
			['company', 'text'],
			['onboarding', 'rating'],
			['how-likely-are-you-to-recommend-us', 'scale'],
			['sites', 'choice'],
			['tracks', 'yesno'],
			['energy', 'grid'],
			['report', 'file']
		]
	);
	const [company, , nps, sites, , energy, report] = f.questions;
	assert.equal(company.required, true);
	assert.equal(company.placeholder, 'Acme Sdn Bhd');
	assert.deepEqual([nps.min, nps.max, nps.labels], [0, 10, ['Not likely', 'Very likely']]);
	assert.deepEqual(sites.options, ['Kuala Lumpur', 'Penang']);
	assert.ok(sites.multiple && sites.other);
	assert.deepEqual(energy.rows, ['Electricity', 'Diesel']);
	assert.deepEqual(energy.columns[2], {
		name: 'Unit',
		type: 'select',
		options: ['kWh', 'MWh', 'L'],
		required: false
	});
	// "Note:" isn't a setting, so it stays in the help text.
	assert.equal(energy.help, 'Note: use the meter readings, not the bill.');
	assert.deepEqual(energy.showIf, { id: 'tracks', op: '=', value: 'yes' });
	assert.deepEqual(report.accept, ['.pdf', '.xlsx']);
	assert.deepEqual(f.warnings, []);
});

test('mistakes in the form become warnings, not crashes', () => {
	const f = parseForm(
		'---\nmdpubs-form: true\n---\n## A\ntype: wobble\n## A\ntype: grid\n## C\nshow-if: zzz = 1\n'
	);
	assert.equal(f.questions[1].id, 'a-2');
	assert.equal(f.questions[1].type, 'long');
	assert.equal(f.warnings.length, 4);
});

test('answers are checked and cleaned; hidden questions drop out', () => {
	const f = parseForm(FORM);
	const { answers, errors } = checkAnswers(f, {
		company: '  Acme  ',
		onboarding: '4',
		'how-likely-are-you-to-recommend-us': 11,
		sites: ['penang', 'Melaka'],
		tracks: 'no',
		energy: [{ _row: 'Electricity', Jan: '1,200' }],
		nope: 'x'
	});
	assert.deepEqual(errors, { 'how-likely-are-you-to-recommend-us': 'Pick 0 to 10.' });
	assert.equal(answers.company, 'Acme');
	assert.equal(answers.onboarding, 4);
	assert.deepEqual(answers.sites, ['Penang', 'Melaka']);
	assert.equal(answers.tracks, false);
	// tracks = no hides the grid, so its answer is dropped.
	assert.equal(answers.energy, undefined);
	assert.equal(answers.nope, undefined);
});

test('a grid answer: numbers, unit options ignoring case, and its errors', () => {
	const f = parseForm(FORM);
	const ok = checkAnswers(f, {
		company: 'Acme',
		tracks: true,
		energy: [
			{ _row: 'electricity', Jan: '1,200', Feb: 1100, Unit: 'kwh' },
			{ _row: 'Diesel', Jan: '', Feb: null, Unit: '' }
		]
	});
	assert.deepEqual(ok.errors, {});
	assert.deepEqual(ok.answers.energy, [
		{ _row: 'Electricity', Jan: 1200, Feb: 1100, Unit: 'kWh' },
		{ _row: 'Diesel', Jan: null, Feb: null, Unit: null }
	]);
	const bad = checkAnswers(f, {
		company: 'Acme',
		tracks: true,
		energy: [{ _row: 'Diesel', Jan: 'lots', Unit: 'gallons' }]
	});
	assert.match(bad.errors.energy, /Diesel: Jan must be a number\. Diesel: Unit must be one of kWh/);
	const missing = checkAnswers(f, {});
	assert.deepEqual(Object.keys(missing.errors), ['company', 'tracks']);
});

test('show-if handles !=, includes and answered', () => {
	const q = (showIf: string) =>
		parseForm(`---\nmdpubs-form: true\n---\n## X\nshow-if: ${showIf}\n`).questions[0];
	assert.ok(isVisible(q('sites includes Penang'), { sites: ['Penang'] }));
	assert.ok(!isVisible(q('sites includes Penang'), { sites: ['Kuala Lumpur'] }));
	assert.ok(isVisible(q('size != Large'), { size: 'Small' }));
	assert.ok(!isVisible(q('company answered'), {}));
});

test('answers read back as text and flat CSV columns', () => {
	const f = parseForm(FORM);
	const energy = f.questions[5];
	const a = {
		company: 'Acme',
		energy: [
			{ _row: 'Electricity', Jan: 1200, Feb: null, Unit: 'kWh' },
			{ _row: 'Diesel', Jan: null, Feb: null, Unit: null }
		]
	};
	assert.equal(answerText(energy, a.energy), 'Electricity: Jan 1200, Unit kWh; Diesel: blank');
	const cols = flatColumns(f, [a]);
	assert.ok(cols.includes('energy / Electricity / Jan'));
	assert.equal(flatRow(f, a)['energy / Electricity / Unit'], 'kWh');
	assert.equal(csvField('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
	assert.equal(csvField('-12'), '-12');
});

test('CSV parsing: quotes, semicolons and blank lines', () => {
	assert.deepEqual(parseCsv('a,"b, c"\n\n1,"say ""hi"""\n'), [
		['a', 'b, c'],
		['1', 'say "hi"']
	]);
	assert.deepEqual(parseCsv('Name;Jan\nX;3'), [
		['Name', 'Jan'],
		['X', '3']
	]);
});

test('month headers match however they are written', () => {
	assert.equal(norm('January 2026'), 'jan');
	assert.equal(norm('2026-02'), 'feb');
	assert.equal(norm('Sept'), 'sep');
	assert.equal(norm('Unit (kWh)'), 'unitkwh');
});

test('a spreadsheet maps onto a fixed-row grid by headers and labels', () => {
	const energy = parseForm(FORM).questions[5];
	const sheet = parseCsv(
		'Energy report FY2026,,,\nSource,January 2026,February 2026,Unit\nDiesel,"1,050",990,l\nElectricity,120,118,MWh\nTotal,,,\n'
	);
	const r = mapTable(sheet, energy);
	assert.equal(r.score, 1);
	assert.deepEqual(r.rows, [
		{ _row: 'Electricity', Jan: 120, Feb: 118, Unit: 'MWh' },
		{ _row: 'Diesel', Jan: 1050, Feb: 990, Unit: 'L' }
	]);
});

test('a sheet the rules cannot read scores low, so the AI is asked', () => {
	const energy = parseForm(FORM).questions[5];
	const sideways = parseCsv('Month,Electricity kWh,Diesel L\nJan,120000,1050\nFeb,118000,990\n');
	assert.ok(mapTable(sideways, energy).score < 0.5);

	const { system, user } = aiPrompt(energy, sideways);
	assert.match(system, /JSON only/);
	assert.match(user, /"Unit": select \(one of: kWh, MWh, L\)/);
	assert.match(user, /Jan,120000,1050/);

	const reply =
		'Here you go: {"rows":[{"_row":"Electricity","Jan":120000,"Feb":"118,000","Unit":"kwh"},{"_row":"Diesel","Jan":1050,"Feb":990,"Unit":"litres"}]}';
	assert.deepEqual(aiRows(energy, reply), [
		{ _row: 'Electricity', Jan: 120000, Feb: 118000, Unit: 'kWh' },
		// "litres" isn't an option: kept as typed, so the check shows it to the respondent.
		{ _row: 'Diesel', Jan: 1050, Feb: 990, Unit: 'litres' }
	]);
	assert.throws(() => aiRows(energy, 'sorry'));
});

test('open-row grids keep every non-blank row', () => {
	const q = parseForm(
		'---\nmdpubs-form: true\n---\n## Sites\ntype: grid\ncolumns:\n- Site: text\n- Staff: integer\n'
	).questions[0];
	const r = mapTable(parseCsv('site,staff\nKL,12\n,\nPenang,4\n'), q);
	assert.deepEqual(r.rows, [
		{ Site: 'KL', Staff: 12 },
		{ Site: 'Penang', Staff: 4 }
	]);
});

test('the summary counts choices, averages ratings and sums grid columns', async () => {
	const { summarize } = await import('./summary.ts');
	const f = parseForm(FORM);
	const s = summarize(f, [
		{
			company: 'A',
			onboarding: 5,
			sites: ['Penang'],
			tracks: true,
			energy: [{ _row: 'Electricity', Jan: 100, Feb: 50, Unit: 'kWh' }]
		},
		{ company: 'B', onboarding: 3, sites: ['Penang', 'Kuala Lumpur'], tracks: false },
		{
			company: 'C',
			sites: ['Melaka'],
			tracks: true,
			energy: [{ _row: 'Electricity', Jan: 20, Feb: null, Unit: 'kWh' }]
		}
	]);
	const by = Object.fromEntries(s.map((x) => [x.id, x]));
	assert.equal(by.onboarding.average, 4);
	assert.deepEqual(
		by.onboarding.counts?.map((c) => c.n),
		[0, 0, 1, 0, 1]
	);
	assert.deepEqual(by.sites.counts, [
		{ label: 'Kuala Lumpur', n: 1 },
		{ label: 'Penang', n: 2 },
		{ label: 'Melaka', n: 1 }
	]);
	assert.deepEqual(by.tracks.counts, [
		{ label: 'Yes', n: 2 },
		{ label: 'No', n: 1 }
	]);
	assert.deepEqual(by.energy.grid?.slice(0, 2), [
		{ row: 'Electricity', column: 'Jan', sum: 120 },
		{ row: 'Electricity', column: 'Feb', sum: 50 }
	]);
	assert.deepEqual(by.company.samples, ['A', 'B', 'C']);
});
