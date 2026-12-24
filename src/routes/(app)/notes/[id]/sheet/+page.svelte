<script lang="ts">
	/**
	 * The spreadsheet view of a sheet note.
	 *
	 * The markdown is where the sheet lives; the grid is a view of it. Every
	 * change is a cell operation, applied here at once and sent to
	 * ./ops, which applies it to the latest saved copy and sends the merged
	 * sheet back. A refresh every few seconds brings in other people's cells.
	 */
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		ArrowLeft,
		Check,
		ClipboardList,
		FileText,
		Lock,
		Rows3,
		Columns3,
		Trash2,
		TriangleAlert
	} from 'lucide-svelte';
	import {
		applyOps,
		computed,
		ownerCol,
		parseSheet,
		periodCols,
		periodStatus,
		rowRef,
		serializeSheet,
		type SheetOp
	} from '#lib/sheet/markdown.js';
	import { cellName, colName, isError } from '#lib/sheet/formula.js';

	let { data, form } = $props();

	// ---------------------------------------------------------------- document

	// Seeded once from the load; after that this copy is the newest (it has our
	// unsaved cells), and refresh() brings in other people's.
	let content = $state(data.note.content);
	let version = $state(data.note.version);
	let doc = $derived(parseSheet(content));
	let readOnly = $derived(!data.canEdit || data.locked);

	let sheetIndex = $derived(
		Math.min(
			Math.max(0, Number(page.url.searchParams.get('sheet')) || 0),
			Math.max(0, doc.tables.length - 1)
		)
	);
	let table = $derived(doc.tables[sheetIndex]);
	let shown = $derived(table ? computed(table) : []);
	let periodSet = $derived(new Set(table ? periodCols(doc, table) : []));
	let owner = $derived(table ? ownerCol(doc, table) : -1);
	let periodCol = $derived(
		table && data.period
			? table.header.findIndex((h) => h.trim().toLowerCase() === data.period!.toLowerCase())
			: -1
	);

	/** This page's URL with one search param set (or removed, for null). */
	function withParam(name: string, value: string | null) {
		const kept = page.url.search
			.slice(1)
			.split('&')
			.filter((kv) => kv && decodeURIComponent(kv.split('=')[0]) !== name);
		if (value !== null) kept.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
		return `${page.url.pathname}${kept.length ? `?${kept.join('&')}` : ''}`;
	}
	const tabUrl = (i: number) => withParam('sheet', i ? String(i) : null);

	// ---------------------------------------------------------------- saving

	let pending: SheetOp[] = [];
	let inFlight = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let saveState = $state<'saved' | 'saving' | 'error'>('saved');
	let saveError = $state('');
	let skippedNote = $state('');

	function change(ops: SheetOp[]) {
		if (readOnly || !ops.length) return;
		const d = parseSheet(content);
		applyOps(d, ops);
		content = serializeSheet(d);
		pending.push(...ops);
		saveState = 'saving';
		clearTimeout(timer);
		timer = setTimeout(flush, 400);
	}

	async function flush() {
		if (inFlight || !pending.length) return;
		inFlight = true;
		const batch = pending.splice(0);
		try {
			const res = await fetch(`${page.url.pathname}/ops`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ops: batch })
			});
			const body = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(body.error || `Save failed (${res.status}).`);
			// The merged sheet, plus anything typed while this was on its way.
			const d = parseSheet(body.content);
			applyOps(d, pending);
			content = serializeSheet(d);
			version = body.version;
			skippedNote = body.skipped
				? `${body.skipped} ${body.skipped === 1 ? 'edit' : 'edits'} landed on a row someone else deleted, so ${body.skipped === 1 ? 'it was' : 'they were'} dropped.`
				: '';
			saveError = '';
			saveState = pending.length ? 'saving' : 'saved';
		} catch (e) {
			pending.unshift(...batch);
			saveError = e instanceof Error ? e.message : 'Save failed.';
			saveState = 'error';
		} finally {
			inFlight = false;
			if (pending.length && saveState !== 'error') flush();
		}
	}

	async function refresh() {
		if (inFlight || pending.length || editing || document.hidden) return;
		const res = await fetch(`${page.url.pathname}/ops`).catch(() => null);
		if (!res?.ok) return;
		const body = await res.json();
		if (body.version !== version && !pending.length && !editing) {
			content = body.content;
			version = body.version;
		}
	}

	// A timer and a window listener: the two things $effect is for.
	$effect(() => {
		const id = setInterval(refresh, 4000);
		const beforeUnload = (e: BeforeUnloadEvent) => {
			if (pending.length || inFlight) e.preventDefault();
		};
		window.addEventListener('beforeunload', beforeUnload);
		return () => {
			clearInterval(id);
			window.removeEventListener('beforeunload', beforeUnload);
		};
	});

	// ---------------------------------------------------------------- selection and editing

	let sel = $state({ r: 0, c: 0 });
	let editing = $state<{ r: number; c: number; draft: string } | null>(null);
	let grid = $state<HTMLDivElement>();

	let raw = $derived(table?.rows[sel.r]?.[sel.c] ?? '');
	let rows = $derived(table?.rows.length ?? 0);
	let cols = $derived(table?.header.length ?? 0);
	let colIndexes = $derived(Array.from({ length: cols }, (v, i) => i));
	let rowIndexes = $derived(Array.from({ length: rows }, (v, i) => i));

	function select(r: number, c: number) {
		sel = { r: Math.max(0, Math.min(rows - 1, r)), c: Math.max(0, Math.min(cols - 1, c)) };
		queueMicrotask(() =>
			grid
				?.querySelector(`[data-cell="${sel.r}:${sel.c}"]`)
				?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
		);
	}

	function startEdit(initial?: string) {
		if (readOnly || !table || !rows) return;
		editing = { r: sel.r, c: sel.c, draft: initial ?? raw };
	}

	function setCell(r: number, c: number, value: string): SheetOp {
		return {
			t: 'set',
			sheet: sheetIndex,
			row: rowRef(doc, sheetIndex, r),
			col: table!.header[c],
			value
		};
	}

	function commit(move: 'down' | 'right' | 'none' = 'none') {
		if (!editing || !table) return;
		const { r, c, draft } = editing;
		editing = null;
		if (draft !== (table.rows[r]?.[c] ?? '')) change([setCell(r, c, draft)]);
		if (move === 'down') select(r + 1, c);
		if (move === 'right') select(r, c + 1);
		grid?.focus();
	}

	function cancel() {
		editing = null;
		grid?.focus();
	}

	function onGridKey(e: KeyboardEvent) {
		if (editing || !table) return;
		const k = e.key;
		const moves: Record<string, [number, number]> = {
			ArrowUp: [-1, 0],
			ArrowDown: [1, 0],
			ArrowLeft: [0, -1],
			ArrowRight: [0, 1]
		};
		if (moves[k]) {
			e.preventDefault();
			select(sel.r + moves[k][0], sel.c + moves[k][1]);
		} else if (k === 'Tab') {
			e.preventDefault();
			select(sel.r, sel.c + (e.shiftKey ? -1 : 1));
		} else if (k === 'Enter' || k === 'F2') {
			e.preventDefault();
			startEdit();
		} else if (k === 'Delete' || k === 'Backspace') {
			e.preventDefault();
			if (raw !== '') change([setCell(sel.r, sel.c, '')]);
		} else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
			e.preventDefault();
			startEdit(k);
		}
	}

	function onEditKey(e: KeyboardEvent) {
		// The grid listens for Enter too: without this it would reopen the editor.
		e.stopPropagation();
		if (e.key === 'Enter') {
			e.preventDefault();
			commit('down');
		} else if (e.key === 'Tab') {
			e.preventDefault();
			commit('right');
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancel();
		}
	}

	function focusOnMount(node: HTMLInputElement) {
		node.focus();
		node.setSelectionRange(node.value.length, node.value.length);
	}

	// Excel's clipboard: tab between cells, newline between rows.
	function onCopy(e: ClipboardEvent) {
		if (editing || !table) return;
		e.preventDefault();
		e.clipboardData?.setData('text/plain', raw.startsWith('=') ? shown[sel.r][sel.c] : raw);
	}

	function onPaste(e: ClipboardEvent) {
		if (editing || readOnly || !table) return;
		const text = e.clipboardData?.getData('text/plain');
		if (!text) return;
		e.preventDefault();
		const block = text
			.replace(/\r\n?/g, '\n')
			.replace(/\n$/, '')
			.split('\n')
			.map((l) => l.split('\t'));
		const ops: SheetOp[] = [];
		block.forEach((line, i) =>
			line.forEach((v, j) => {
				const r = sel.r + i;
				const c = sel.c + j;
				if (r < rows && c < cols) ops.push(setCell(r, c, v.trim()));
			})
		);
		change(ops);
	}

	// ---------------------------------------------------------------- rows and columns

	let newColName = $state('');

	function addRow() {
		change([{ t: 'addRow', sheet: sheetIndex }]);
		queueMicrotask(() => select(rows - 1, 0));
	}

	function deleteRow() {
		if (!rows) return;
		change([{ t: 'deleteRow', sheet: sheetIndex, row: rowRef(doc, sheetIndex, sel.r) }]);
		select(sel.r, sel.c);
	}

	function addCol(e: SubmitEvent) {
		e.preventDefault();
		const name = newColName.trim();
		if (!name) return;
		change([{ t: 'addCol', sheet: sheetIndex, name }]);
		newColName = '';
		(document.getElementById('add-col-menu') as HTMLElement | null)?.hidePopover();
	}

	// ---------------------------------------------------------------- collecting

	type Owner = { email: string; rows: number; filled: number };
	let owners = $derived.by(() => {
		if (!data.period) return [] as Owner[];
		const by: Record<string, Owner> = {};
		for (const s of periodStatus(doc, data.period))
			for (const o of s.owners) {
				const cur = (by[o.email] ??= { email: o.email, rows: 0, filled: 0 });
				cur.rows += o.rows;
				cur.filled += o.filled;
			}
		return Object.values(by).sort((a, b) => a.filled / a.rows - b.filled / b.rows);
	});
	let done = $derived(owners.filter((o) => o.filled >= o.rows).length);

	function setPeriod(p: string) {
		goto(withParam('period', p), { replace: true });
	}

	const cellClass = (r: number, c: number) => {
		const v = shown[r]?.[c] ?? '';
		const isFormula = table?.rows[r]?.[c]?.trim().startsWith('=');
		const numeric = v !== '' && !Number.isNaN(Number(v));
		return [
			numeric ? 'text-right tabular-nums' : '',
			isFormula ? 'bg-base-200/60' : '',
			isError(v) ? 'text-error' : '',
			c === periodCol ? 'bg-primary/5' : ''
		].join(' ');
	};
</script>

<svelte:head>
	<title>{data.note.title}</title>
</svelte:head>

<div class="flex min-h-0 flex-col gap-4">
	<!-- Header -->
	<div class="flex flex-wrap items-center gap-3">
		<a
			href={resolve('/(app)/notes')}
			class="btn btn-ghost btn-sm btn-square"
			aria-label="Back to notes"
		>
			<ArrowLeft class="h-4 w-4" />
		</a>
		<div class="min-w-0 flex-1">
			<h1 class="truncate text-xl font-semibold">{data.note.title}</h1>
			<p class="text-xs text-base-content/60">
				Sheet · v{version}
				{#if data.note.isPrivate}· Private{:else}· Public{/if}
			</p>
		</div>
		<span class="text-sm text-base-content/60" role="status" aria-live="polite">
			{#if readOnly}
				<span class="inline-flex items-center gap-1"><Lock class="h-3.5 w-3.5" /> Read only</span>
			{:else if saveState === 'saving'}
				Saving…
			{:else if saveState === 'error'}
				<span class="text-error">Not saved</span>
			{:else}
				<span class="inline-flex items-center gap-1"><Check class="h-3.5 w-3.5" /> Saved</span>
			{/if}
		</span>
		<a
			href={`${resolve('/(app)/notes/[id]/edit', { id: data.note.publicId })}?mode=edit`}
			class="btn btn-ghost btn-sm gap-1.5"
		>
			<FileText class="h-4 w-4" /> Edit as markdown
		</a>
	</div>

	{#if data.locked}
		<div role="alert" class="alert alert-warning">
			<Lock class="h-4 w-4" /> This sheet has signatures, so its numbers can't change.
		</div>
	{/if}
	{#if saveError}
		<div role="alert" class="alert alert-error">
			<TriangleAlert class="h-4 w-4" />
			<span>{saveError}</span>
			<button class="btn btn-sm" onclick={() => ((saveState = 'saving'), flush())}>Try again</button
			>
		</div>
	{/if}
	{#if skippedNote}
		<div role="status" class="alert alert-info">{skippedNote}</div>
	{/if}

	{#if !doc.tables.length}
		<div
			class="rounded-box border border-dashed border-base-300 p-10 text-center text-base-content/70"
		>
			This sheet has no tables yet. Add a markdown table under a heading to start one.
		</div>
	{:else}
		<div class="grid min-h-0 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
			<section class="flex min-w-0 flex-col rounded-box border border-base-300 bg-base-100">
				<!-- Tabs, one per table -->
				<div role="tablist" aria-label="Sheets" class="tabs tabs-border px-2 pt-1">
					{#each doc.tables as t, i (i)}
						<a
							role="tab"
							href={tabUrl(i)}
							class="tab {i === sheetIndex ? 'tab-active' : ''}"
							aria-selected={i === sheetIndex}
							data-sveltekit-replacestate>{t.name}</a
						>
					{/each}
				</div>

				<!-- Formula bar and row/column actions -->
				<div class="flex flex-wrap items-center gap-2 border-y border-base-300 px-2 py-1.5">
					<span
						class="w-16 shrink-0 rounded border border-base-300 px-2 py-1 text-center font-mono text-xs"
						aria-label="Selected cell">{rows ? cellName(sel.r, sel.c) : ''}</span
					>
					<span class="font-mono text-sm text-base-content/50 italic">fx</span>
					{#if editing}
						<input
							class="input input-sm min-w-40 flex-1 font-mono"
							aria-label="Cell contents"
							bind:value={editing.draft}
							onkeydown={onEditKey}
						/>
					{:else}
						<input
							class="input input-sm min-w-40 flex-1 font-mono"
							aria-label="Cell contents"
							value={raw}
							readonly={readOnly}
							onfocus={() => startEdit()}
						/>
					{/if}
					{#if !readOnly}
						<div class="flex gap-1">
							<button type="button" class="btn btn-ghost btn-sm gap-1" onclick={addRow}>
								<Rows3 class="h-4 w-4" /> Add row
							</button>
							<button
								type="button"
								class="btn btn-ghost btn-sm gap-1"
								popovertarget="add-col-menu"
								style="anchor-name: --add-col"
							>
								<Columns3 class="h-4 w-4" /> Add column
							</button>
							<form
								id="add-col-menu"
								popover
								class="dropdown dropdown-end flex w-64 gap-2 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
								style="position-anchor: --add-col"
								onsubmit={addCol}
							>
								<input
									class="input input-sm flex-1"
									placeholder="Apr, Q2, Target…"
									aria-label="New column name"
									bind:value={newColName}
								/>
								<button class="btn btn-primary btn-sm">Add</button>
							</form>
							<button
								type="button"
								class="btn btn-ghost btn-sm gap-1 text-error"
								onclick={deleteRow}
								disabled={!rows}
							>
								<Trash2 class="h-4 w-4" /> Delete row {rows ? sel.r + 2 : ''}
							</button>
						</div>
					{/if}
				</div>

				<!-- The grid -->
				<div
					bind:this={grid}
					class="sheet-grid max-h-[70vh] overflow-auto outline-none"
					role="grid"
					aria-label={table.name}
					aria-readonly={readOnly}
					tabindex="0"
					onkeydown={onGridKey}
					oncopy={onCopy}
					onpaste={onPaste}
				>
					<table class="border-separate border-spacing-0 text-sm">
						<thead>
							<tr>
								<th class="corner"></th>
								{#each colIndexes as c (c)}
									<th class="letters {c === sel.c ? 'text-primary' : ''}">{colName(c)}</th>
								{/each}
							</tr>
							<tr>
								<th class="rownum">1</th>
								{#each table.header as h, c (c)}
									<th
										role="columnheader"
										class="names {c === periodCol ? 'bg-primary/10 text-primary' : ''}"
										title={periodSet.has(c)
											? `Collected each period`
											: c === owner
												? 'Who fills this row'
												: ''}
									>
										{h}
									</th>
								{/each}
							</tr>
						</thead>
						<tbody>
							{#each rowIndexes as r (r)}
								<tr>
									<th class="rownum {r === sel.r ? 'text-primary' : ''}">{r + 2}</th>
									{#each colIndexes as c (c)}
										{@const active = sel.r === r && sel.c === c}
										<td
											role="gridcell"
											data-cell="{r}:{c}"
											aria-selected={active}
											aria-label="{cellName(r, c)} {shown[r][c]}"
											class="cell {cellClass(r, c)} {active ? 'active' : ''} {c === owner
												? 'text-base-content/70'
												: ''}"
											onmousedown={(e) => {
												if (editing) commit();
												select(r, c);
												e.preventDefault();
												grid?.focus();
											}}
											ondblclick={() => startEdit()}
										>
											{#if editing && editing.r === r && editing.c === c}
												<input
													class="editor"
													aria-label="Edit {cellName(r, c)}"
													bind:value={editing.draft}
													onkeydown={onEditKey}
													onblur={() => commit()}
													use:focusOnMount
												/>
											{:else}
												{shown[r][c]}
											{/if}
										</td>
									{/each}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="border-t border-base-300 px-3 py-2 text-xs text-base-content/60">
					Type to edit, Enter to save. Start with = for a formula, like =SUM(E2:P2). Paste a block
					straight from Excel.
				</p>
			</section>

			<!-- Who has filled which month, and the forms that ask them -->
			<aside class="rounded-box border border-base-300 bg-base-100 p-4" aria-label="Collect">
				<h2 class="font-semibold">Collect</h2>
				{#if !data.periods.length}
					<p class="mt-2 text-sm text-base-content/70">
						Name columns by month (Jan, Feb or 2026-01) and add an Owner column with emails. Then a
						form can ask each person for their own rows.
					</p>
				{:else}
					<label class="mt-3 block text-sm">
						<span class="text-base-content/70">Month</span>
						<select
							class="select select-sm mt-1 w-full"
							aria-label="Month to show"
							value={data.period}
							onchange={(e) => setPeriod(e.currentTarget.value)}
						>
							{#each data.periods as p (p)}<option value={p}>{p}</option>{/each}
						</select>
					</label>

					{#if !owners.length}
						<p class="mt-3 text-sm text-base-content/70">
							No rows have an owner yet. Put an email in the Owner column of each row.
						</p>
					{:else}
						<p class="mt-3 text-sm">
							<strong>{done} of {owners.length}</strong>
							{owners.length === 1 ? 'person has' : 'people have'} filled {data.period}.
						</p>
						<ul class="mt-3 space-y-3" aria-label="People">
							{#each owners as o (o.email)}
								<li class="text-sm">
									<div class="flex items-center gap-2">
										<span class="min-w-0 flex-1 truncate" title={o.email}>{o.email}</span>
										{#if o.filled >= o.rows}
											<span class="badge badge-success badge-sm">Done</span>
										{:else}
											<span class="text-xs text-base-content/60 tabular-nums"
												>{o.filled} of {o.rows}</span
											>
										{/if}
									</div>
									<progress
										class="progress mt-1 h-1.5 {o.filled >= o.rows
											? 'progress-success'
											: 'progress-primary'}"
										value={o.filled}
										max={o.rows}
										aria-label="{o.email}: {o.filled} of {o.rows} filled"
									></progress>
								</li>
							{/each}
						</ul>
					{/if}

					<div class="mt-4 border-t border-base-300 pt-4">
						{#if data.forms.length}
							<p class="text-xs text-base-content/60">Forms that fill this sheet</p>
							<ul class="mt-2 space-y-1 text-sm" aria-label="Forms that fill this sheet">
								{#each data.forms as f (f.publicId)}
									<li>
										<a
											class="link link-hover inline-flex items-center gap-1.5"
											href={resolve('/(app)/notes/[id]/responses', { id: f.publicId })}
										>
											<ClipboardList class="h-3.5 w-3.5" />{f.title}
										</a>
									</li>
								{/each}
							</ul>
						{/if}
						{#if data.canEdit}
							<form method="POST" action="?/collect" class="mt-3" use:enhance>
								<button class="btn btn-sm w-full gap-1.5 {data.forms.length ? '' : 'btn-primary'}">
									<ClipboardList class="h-4 w-4" />
									{data.forms.length ? 'Make another form' : 'Ask people with a form'}
								</button>
							</form>
							{#if form?.message}
								<p class="mt-2 text-sm text-error" role="alert">{form.message}</p>
							{/if}
							<p class="mt-3 text-xs text-base-content/60">
								Each person sees only their own rows, and what they send lands in this sheet.
							</p>
						{/if}
					</div>
				{/if}
			</aside>
		</div>
	{/if}
</div>

<style>
	.sheet-grid table {
		min-width: 100%;
	}
	.sheet-grid th,
	.sheet-grid td {
		border-right: 1px solid var(--color-base-300);
		border-bottom: 1px solid var(--color-base-300);
		white-space: nowrap;
	}
	.sheet-grid thead th {
		position: sticky;
		z-index: 2;
		background: var(--color-base-200);
		font-weight: 500;
	}
	.sheet-grid thead tr:first-child th {
		top: 0;
		height: 1.5rem;
		font-size: 0.7rem;
		color: color-mix(in oklab, var(--color-base-content) 55%, transparent);
	}
	.sheet-grid thead tr:nth-child(2) th {
		top: 1.5rem;
		padding: 0.35rem 0.6rem;
		text-align: left;
		background: var(--color-base-100);
	}
	.sheet-grid .rownum,
	.sheet-grid .corner {
		position: sticky;
		left: 0;
		z-index: 1;
		width: 2.75rem;
		min-width: 2.75rem;
		background: var(--color-base-200);
		font-size: 0.7rem;
		font-weight: 400;
		text-align: center;
		color: color-mix(in oklab, var(--color-base-content) 55%, transparent);
	}
	.sheet-grid thead .rownum,
	.sheet-grid .corner {
		z-index: 3;
	}
	.sheet-grid .cell {
		position: relative;
		min-width: 6rem;
		max-width: 22rem;
		height: 2rem;
		padding: 0 0.6rem;
		overflow: hidden;
		text-overflow: ellipsis;
		cursor: cell;
	}
	.sheet-grid .cell.active {
		outline: 2px solid var(--color-primary);
		outline-offset: -2px;
	}
	.sheet-grid .editor {
		position: absolute;
		inset: 0;
		width: 100%;
		padding: 0 0.6rem;
		font: inherit;
		background: var(--color-base-100);
		outline: 2px solid var(--color-primary);
		outline-offset: -2px;
	}
</style>
