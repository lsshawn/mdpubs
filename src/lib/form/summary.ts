/**
 * Per-question totals over many responses, for the Summary tab and the MCP
 * tool: counts for choices, average and spread for ratings and scales, sum and
 * average for numbers, column sums for numeric grid columns.
 */
import type { Answers, GridRow } from './answers.ts';
import type { FormDef, QuestionType } from './schema.ts';

export type QuestionSummary = {
	id: string;
	title: string;
	type: QuestionType;
	answered: number;
	/** Choice, dropdown, yes/no, rating and scale: how many picked each value, in order. */
	counts?: { label: string; n: number }[];
	average?: number;
	sum?: number;
	/** Grid: per row label (or "All rows") and numeric column, the sum. */
	grid?: { row: string; column: string; sum: number }[];
	/** Text answers: the latest few. */
	samples?: string[];
};

const round = (n: number) => Math.round(n * 100) / 100;

export function summarize(form: FormDef, responses: Answers[]): QuestionSummary[] {
	return form.questions
		.filter((q) => q.type !== 'statement')
		.map((q) => {
			const values = responses
				.map((r) => r[q.id])
				.filter((v) => v !== undefined && v !== null && v !== '');
			const s: QuestionSummary = {
				id: q.id,
				title: q.title,
				type: q.type,
				answered: values.length
			};
			if (q.type === 'choice' || q.type === 'dropdown') {
				const tally = new Map<string, number>(q.options.map((o) => [o, 0]));
				for (const v of values)
					for (const x of Array.isArray(v) ? v : [v])
						tally.set(String(x), (tally.get(String(x)) ?? 0) + 1);
				s.counts = [...tally].map(([label, n]) => ({ label, n }));
			} else if (q.type === 'yesno') {
				s.counts = [
					{ label: 'Yes', n: values.filter((v) => v === true).length },
					{ label: 'No', n: values.filter((v) => v === false).length }
				];
			} else if (q.type === 'rating' || q.type === 'scale' || q.type === 'number') {
				const ns = values.map(Number).filter(Number.isFinite);
				s.sum = round(ns.reduce((a, b) => a + b, 0));
				s.average = ns.length ? round(s.sum / ns.length) : undefined;
				if (q.type !== 'number') {
					const min = q.min ?? 1;
					s.counts = Array.from({ length: (q.max ?? 5) - min + 1 }, (_, i) => ({
						label: String(i + min),
						n: ns.filter((n) => n === i + min).length
					}));
				}
			} else if (q.type === 'grid') {
				const numeric = q.columns.filter((c) => ['number', 'integer', 'percent'].includes(c.type));
				const labels = q.rows.length ? q.rows : ['All rows'];
				s.grid = labels.flatMap((row) =>
					numeric.map((c) => ({
						row,
						column: c.name,
						sum: round(
							values
								.flatMap((v) => (Array.isArray(v) ? (v as GridRow[]) : []))
								.filter((r) => !q.rows.length || r._row === row)
								.reduce(
									(a, r) => a + (typeof r[c.name] === 'number' ? (r[c.name] as number) : 0),
									0
								)
						)
					}))
				);
			} else if (
				q.type === 'text' ||
				q.type === 'long' ||
				q.type === 'email' ||
				q.type === 'date'
			) {
				s.samples = values.slice(0, 5).map(String);
			}
			return s;
		});
}
