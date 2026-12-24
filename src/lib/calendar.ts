/**
 * Day keys (YYYY-MM-DD) for the calendar layout of a view, ported from the
 * company-os calendar (src/lib/calendar.ts there). Cards carry a date, not a
 * time, so everything here is civil-calendar arithmetic: no time zones.
 *
 * Pure: no DOM, no server.
 */

export type CalMode = 'month' | 'agenda';

const DAY_MS = 86400000;
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) =>
	`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export const isDayKey = (s: string | null | undefined): s is string =>
	!!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function addDays(key: string, n: number): string {
	const [y, m, d] = key.split('-').map(Number);
	return keyOf(new Date(Date.UTC(y, m - 1, d) + n * DAY_MS));
}

export function addMonths(key: string, n: number): string {
	const [y, m, d] = key.split('-').map(Number);
	const target = new Date(Date.UTC(y, m - 1 + n, 1));
	const last = new Date(
		Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
	).getUTCDate();
	return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
}

/** Days between two keys, b minus a. */
export const daysBetween = (a: string, b: string) =>
	Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** Today in this browser's own zone (or the server's, before hydration). */
export function localToday(now = new Date()): string {
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 0=Sun..6=Sat. */
export function weekdayOf(key: string): number {
	const [y, m, d] = key.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function startOfWeek(key: string, weekStartsOn = 1): string {
	return addDays(key, -((weekdayOf(key) - weekStartsOn + 7) % 7));
}

export const startOfMonth = (key: string) => `${key.slice(0, 7)}-01`;

/** The 6x7 grid a month view renders: always 42 cells, so the page doesn't jump. */
export function monthGrid(key: string, weekStartsOn = 1): string[] {
	const start = startOfWeek(startOfMonth(key), weekStartsOn);
	return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function formatDayLabel(key: string, opts: Intl.DateTimeFormatOptions = {}): string {
	const [y, m, d] = key.split('-').map(Number);
	return new Intl.DateTimeFormat('en-GB', {
		timeZone: 'UTC',
		day: 'numeric',
		month: 'short',
		...opts
	}).format(new Date(Date.UTC(y, m - 1, d)));
}

export const monthLabel = (key: string) =>
	formatDayLabel(key, { day: undefined, month: 'long', year: 'numeric' });

/** Mon, Tue, ... starting on weekStartsOn. */
export function weekdayLabels(weekStartsOn = 1): string[] {
	return Array.from({ length: 7 }, (_, i) =>
		new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(
			// 2026-08-23 is a Sunday.
			new Date(Date.UTC(2026, 7, 23 + ((weekStartsOn + i) % 7)))
		)
	);
}

/** One step back or forward: a month in the month view, 30 days in the agenda. */
export const stepKey = (mode: CalMode, key: string, delta: number) =>
	mode === 'month' ? addMonths(key, delta) : addDays(key, delta * 30);
