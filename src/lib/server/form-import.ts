/**
 * Filling a form grid from an uploaded spreadsheet. The browser reads the file
 * (CSV or XLSX) into rows of text and sends them here; the rules in
 * src/lib/form/import.ts go first, and Workers AI only when they place less
 * than half the grid. Without the AI binding (local dev, e2e) the rules'
 * result comes back as it is, with what they couldn't place.
 */
import { env } from 'cloudflare:workers';
import { aiPrompt, aiRows, mapTable, type ImportResult } from '#lib/form/import.js';
import type { Question } from '#lib/form/schema.js';

export const IMPORT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

export type ImportReply = ImportResult & { via: 'rules' | 'ai'; note: string | null };

/** The text a Workers AI chat model answered with, whatever shape it came in. */
function replyText(out: unknown): string {
	if (typeof out === 'string') return out;
	const r = (out as { response?: unknown })?.response;
	if (typeof r === 'string') return r;
	if (r && typeof r === 'object') return JSON.stringify(r);
	return '';
}

export async function importTable(q: Question, table: string[][]): Promise<ImportReply> {
	const rules = mapTable(table, q);
	if (rules.score >= 0.5) return { ...rules, via: 'rules', note: null };
	// Without AI, or when it fails, the rules' partial fill is still worth keeping.
	const fallback = (): ImportReply => ({
		...rules,
		via: 'rules',
		note: rules.score
			? null
			: "We couldn't match this file's columns to the table. Check its headers, or type the numbers in."
	});
	if (!env.AI) return fallback();
	try {
		const { system, user } = aiPrompt(q, table);
		const out = await env.AI.run(IMPORT_MODEL, {
			messages: [
				{ role: 'system', content: system },
				{ role: 'user', content: user }
			],
			response_format: { type: 'json_object' },
			max_tokens: 4096,
			temperature: 0
		});
		const rows = aiRows(q, replyText(out));
		return {
			rows,
			score: 1,
			missingColumns: [],
			missingRows: [],
			via: 'ai',
			note: 'Filled in by AI from your file. Check the numbers before you send.'
		};
	} catch (e) {
		console.error('[form-import] AI import failed', e);
		return fallback();
	}
}
