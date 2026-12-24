/**
 * A new sheet note: monthly data collection, seeded with a cut of Bursa
 * Malaysia's common sustainability indicators. The Owner column is left blank
 * for whoever sets it up to fill with emails.
 */

export const MONTHS = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec'
];

export type TemplateRow = { code: string; metric: string; unit: string; owner?: string };

export const STARTER_SHEETS: { name: string; rows: TemplateRow[] }[] = [
	{
		name: 'Environment',
		rows: [
			{ code: 'C4(a)', metric: 'Total energy consumption', unit: 'MWh' },
			{ code: 'C9(a)', metric: 'Total water used', unit: 'ML' },
			{ code: 'C10(a)', metric: 'Total waste generated', unit: 't' },
			{ code: 'C11(a)', metric: 'Scope 1 emissions', unit: 'tCO2e' },
			{ code: 'C11(b)', metric: 'Scope 2 emissions', unit: 'tCO2e' }
		]
	},
	{
		name: 'Social',
		rows: [
			{ code: 'C5(a)', metric: 'Work-related fatalities', unit: 'count' },
			{ code: 'C5(c)', metric: 'Employees trained on health and safety', unit: 'count' },
			{ code: 'C6(a)', metric: 'Training hours', unit: 'hours' },
			{ code: 'C6(c)', metric: 'Employee turnover', unit: 'count' }
		]
	},
	{
		name: 'Governance',
		rows: [
			{ code: 'C1(c)', metric: 'Confirmed incidents of corruption', unit: 'count' },
			{ code: 'C8(a)', metric: 'Customer privacy complaints', unit: 'count' }
		]
	}
];

/** One sheet as a markdown table, with a Total that sums the months. */
export function sheetTable(rows: TemplateRow[], months = MONTHS): string {
	const first = 'E';
	const last = String.fromCharCode(first.charCodeAt(0) + months.length - 1);
	const header = ['Code', 'Metric', 'Unit', 'Owner', ...months, 'Total'];
	const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
	return [
		line(header),
		line(header.map((_, i) => (i >= 4 ? '---:' : '---'))),
		...rows.map((r, i) =>
			line([
				r.code,
				r.metric,
				r.unit,
				r.owner ?? '',
				...months.map(() => ''),
				`=SUM(${first}${i + 2}:${last}${i + 2})`
			])
		)
	].join('\n');
}

export function sheetTemplate(opts: {
	title?: string;
	company?: string | null;
	sheets?: { name: string; rows: TemplateRow[] }[];
	months?: string[];
}): string {
	const sheets = opts.sheets ?? STARTER_SHEETS;
	return [
		'---',
		`title: ${opts.title ?? 'Monthly data collection'}`,
		'mdpubs-sheet: true',
		'mdpubs-sheet-key: Code',
		...(opts.company ? [`mdpubs-company: ${opts.company}`] : []),
		'---',
		'',
		"Put each person's email in the Owner column, then ask them with a form from the Collect panel. " +
			'Each person sees only their own rows.',
		'',
		...sheets.flatMap((s) => [`## ${s.name}`, '', sheetTable(s.rows, opts.months), '']),
		''
	].join('\n');
}
