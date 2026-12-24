<script lang="ts">
	/**
	 * A grid answer: fixed rows (labels from the form) or rows the respondent
	 * adds. Cells follow their column type: numbers, whole numbers, dates, or a
	 * pick from the column's options (units). A block pasted from Excel lands
	 * from the cell it's pasted into. With `import`, a CSV or XLSX file fills
	 * the grid through /f/<id>/import, for the respondent to check.
	 */
	import { FileSpreadsheet, Plus, X } from 'lucide-svelte';
	import type { Question } from '#lib/form/schema.js';
	import type { GridRow } from '#lib/form/answers.js';
	import { parseCsv } from '#lib/form/import.js';

	let {
		q,
		formId,
		value = $bindable()
	}: { q: Question; formId: string; value: GridRow[] | undefined } = $props();

	const fixed = $derived(q.rows.length > 0);
	const blankRow = (label?: string): GridRow => {
		const r: GridRow = label === undefined ? {} : { _row: label };
		for (const c of q.columns) r[c.name] = null;
		return r;
	};
	/** The rows to show: the answer, or blank rows shaped like the grid. */
	const rows = $derived.by(() => {
		const v = Array.isArray(value) ? value : [];
		if (fixed)
			return q.rows.map(
				(label) =>
					v.find((r) => String(r._row ?? '').toLowerCase() === label.toLowerCase()) ??
					blankRow(label)
			);
		return v.length ? v : [blankRow()];
	});

	function set(i: number, col: string, v: string) {
		const next = rows.map((r) => ({ ...r }));
		next[i][col] = v === '' ? null : v;
		value = next;
	}

	function addRow() {
		value = [...rows.map((r) => ({ ...r })), blankRow()];
	}

	function removeRow(i: number) {
		const next = rows.filter((_, j) => j !== i);
		value = next.length ? next : [blankRow()];
	}

	function onPaste(e: ClipboardEvent, i: number, c: number) {
		const text = e.clipboardData?.getData('text/plain') ?? '';
		if (!text.includes('\t') && !text.includes('\n')) return;
		e.preventDefault();
		const block = text
			.replace(/\r\n?/g, '\n')
			.replace(/\n$/, '')
			.split('\n')
			.map((l) => l.split('\t'));
		const next = rows.map((r) => ({ ...r }));
		block.forEach((line, di) => {
			const r = i + di;
			if (r >= next.length) {
				if (fixed) return;
				next.push(blankRow());
			}
			line.forEach((cell, dj) => {
				const col = q.columns[c + dj];
				if (col) next[r][col.name] = cell.trim() === '' ? null : cell.trim();
			});
		});
		value = next;
	}

	// ---------------------------------------------------------------- import

	let importing = $state(false);
	let importNote = $state('');
	let importError = $state('');

	async function readTable(file: File): Promise<string[][]> {
		if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
		const { readSheet } = await import('read-excel-file/browser');
		const sheet = await readSheet(file);
		return sheet.map((r) =>
			r.map((c) =>
				c === null || c === undefined
					? ''
					: c instanceof Date
						? c.toISOString().slice(0, 10)
						: String(c)
			)
		);
	}

	async function onImport(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		importing = true;
		importNote = '';
		importError = '';
		try {
			if (file.size > 10 * 1024 * 1024) throw new Error('Files up to 10 MB.');
			const table = await readTable(file);
			if (!table.length) throw new Error('That file looks empty.');
			const res = await fetch(`/f/${formId}/import`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				// A sheet grid's rows are this person's own, known only on this page.
				body: JSON.stringify({
					question: q.id,
					table,
					shape: q.sheet ? { rows: q.rows, columns: q.columns } : undefined
				})
			});
			const out = await res.json();
			if (!res.ok) throw new Error(out.error || 'Import failed.');
			if (!out.rows.length || out.score === 0) {
				importError = out.note || "We couldn't match this file to the table.";
				return;
			}
			value = out.rows;
			const gaps = [...out.missingRows, ...out.missingColumns];
			importNote =
				out.note ||
				`Filled from ${file.name}.${gaps.length ? ` Not found in the file: ${gaps.join(', ')}.` : ''} Check it before you go on.`;
		} catch (err) {
			importError = err instanceof Error ? err.message : 'Import failed.';
		} finally {
			importing = false;
		}
	}
</script>

{#if q.import}
	<div class="mb-3 flex flex-wrap items-center gap-3">
		<label class="btn btn-sm btn-outline gap-1.5 {importing ? 'btn-disabled' : ''}">
			{#if importing}<span class="loading loading-spinner loading-xs"></span>{:else}<FileSpreadsheet
					class="h-4 w-4"
				/>{/if}
			Fill from Excel or CSV
			<input
				type="file"
				accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
				class="hidden"
				aria-label="Spreadsheet for {q.title}"
				onchange={onImport}
			/>
		</label>
		<span class="text-xs text-base-content/60">Or paste a block straight from Excel.</span>
	</div>
	{#if importNote}<p class="mb-3 text-sm text-info" role="status">{importNote}</p>{/if}
	{#if importError}<p class="mb-3 text-sm text-error" role="alert">{importError}</p>{/if}
{/if}

<div class="overflow-x-auto rounded-box border border-base-300 bg-base-100">
	<table class="table table-sm" aria-label={q.title}>
		<thead>
			<tr>
				{#if fixed}<th></th>{/if}
				{#each q.columns as c (c.name)}
					<th class="font-medium">{c.name}{c.required ? ' *' : ''}</th>
				{/each}
				{#if !fixed}<th class="w-8"></th>{/if}
			</tr>
		</thead>
		<tbody>
			{#each rows as row, i (i)}
				<tr>
					{#if fixed}<th class="font-medium whitespace-nowrap">{row._row}</th>{/if}
					{#each q.columns as c, j (c.name)}
						{@const label = `${fixed ? row._row : `Row ${i + 1}`} ${c.name}`}
						<td class="min-w-28 p-1">
							{#if c.type === 'select'}
								<select
									class="select select-sm w-full"
									aria-label={label}
									value={row[c.name] ?? ''}
									onchange={(e) => set(i, c.name, e.currentTarget.value)}
								>
									<option value="">–</option>
									{#each c.options as o (o)}<option value={o}>{o}</option>{/each}
									{#if row[c.name] && !c.options.includes(String(row[c.name]))}
										<option value={row[c.name]}>{row[c.name]}</option>
									{/if}
								</select>
							{:else}
								<input
									class="input input-sm w-full {['number', 'integer', 'percent'].includes(c.type)
										? 'text-right tabular-nums'
										: ''}"
									type={c.type === 'date' ? 'date' : 'text'}
									inputmode={['number', 'integer', 'percent'].includes(c.type)
										? 'decimal'
										: undefined}
									aria-label={label}
									value={row[c.name] ?? ''}
									oninput={(e) => set(i, c.name, e.currentTarget.value)}
									onpaste={(e) => onPaste(e, i, j)}
								/>
							{/if}
						</td>
					{/each}
					{#if !fixed}
						<td class="p-1">
							<button
								type="button"
								class="btn btn-ghost btn-xs btn-square"
								aria-label="Remove row {i + 1}"
								onclick={() => removeRow(i)}><X class="h-3.5 w-3.5" /></button
							>
						</td>
					{/if}
				</tr>
			{/each}
		</tbody>
	</table>
</div>
{#if !fixed}
	<button type="button" class="btn btn-ghost btn-sm mt-2 gap-1" onclick={addRow}>
		<Plus class="h-4 w-4" /> Add row
	</button>
{/if}
