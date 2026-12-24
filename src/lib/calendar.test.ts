import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, daysBetween, monthGrid, startOfWeek, isDayKey } from './calendar.ts';
import { dayOf, hillOf, readView } from './records.ts';

test('day arithmetic', () => {
	assert.equal(addDays('2026-12-31', 1), '2027-01-01');
	assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
	assert.equal(daysBetween('2026-12-24', '2027-01-02'), 9);
	assert.equal(startOfWeek('2026-12-24'), '2026-12-21');
	const grid = monthGrid('2026-12-24');
	assert.equal(grid.length, 42);
	assert.equal(grid[0], '2026-11-30');
	assert.equal(isDayKey('2026-1-3'), false);
});

test('card dates and hill places', () => {
	assert.equal(dayOf('2026-12-24'), '2026-12-24');
	assert.equal(dayOf('2026-12-24T09:00'), '2026-12-24');
	assert.equal(dayOf('next week'), null);
	assert.equal(hillOf('40'), 40);
	assert.equal(hillOf('140%'), 100);
	assert.equal(hillOf(''), null);
	assert.equal(hillOf('half'), null);
});

test('a view can be a calendar, with its own date field', () => {
	const v = readView(
		'---\nmdpubs-view: calendar\nmdpubs-view-from: tag:x\nmdpubs-view-date: deadline\n---\n'
	);
	assert.equal(v?.kind, 'calendar');
	assert.equal(v?.date, 'deadline');
	assert.equal(readView('---\nmdpubs-view: board\n---\n')?.date, 'due');
});
