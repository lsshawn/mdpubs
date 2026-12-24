<script lang="ts">
	/**
	 * A board or table of notes. Moving a card or editing a cell sets one
	 * frontmatter field on that note (board/field), shown at once and kept
	 * when the save comes back. The list refreshes every few seconds, so
	 * changes from teammates and from Neovim show up without a reload.
	 */
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { ArrowLeft, FileText, Kanban, Plus, Table2 } from 'lucide-svelte';
	import type { Card } from '#lib/server/views.js';
	import PinButton from '#lib/components/PinButton.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Changes sent but not yet back from the server, by card then field.
	let pending = $state<Record<string, Record<string, string>>>({});
	let error = $state('');

	const group = $derived(data.config.group);
	const field = (c: Card, key: string) =>
		pending[c.publicId]?.[key] ?? (c.props[key] ?? []).join(', ');
	const noGroup = $derived(`No ${group}`);
	const columnOf = (c: Card) => field(c, group) || noGroup;
	const columns = $derived(
		data.cards.some((c) => !columnOf(c) || columnOf(c) === noGroup)
			? [...data.columns, noGroup]
			: data.columns
	);
	const cardsIn = (col: string) =>
		data.cards.filter((c) => columnOf(c).toLowerCase() === col.toLowerCase());

	async function setField(card: Card, key: string, value: string) {
		pending = { ...pending, [card.publicId]: { ...pending[card.publicId], [key]: value } };
		error = '';
		const res = await fetch(`/notes/${data.note.publicId}/board/field`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ card: card.publicId, key, value })
		});
		if (!res.ok) error = (await res.json().catch(() => ({}))).error || 'Not saved.';
		await invalidate('view:cards');
		const rest = { ...pending[card.publicId] };
		delete rest[key];
		pending = { ...pending, [card.publicId]: rest };
	}

	const move = (card: Card, col: string) => setField(card, group, col === noGroup ? '' : col);

	let dragging = $state<string | null>(null);
	let over = $state<string | null>(null);
	function drop(col: string) {
		const card = data.cards.find((c) => c.publicId === dragging);
		dragging = over = null;
		if (card && columnOf(card) !== col) move(card, col);
	}

	const editHref = (id: string) => `${resolve('/(app)/notes/[id]/edit', { id })}?mode=edit`;
	// Keep the rest of the query; only the layout changes.
	const layoutHref = (v: 'board' | 'table') => {
		const rest = page.url.search
			.replace(/^\?/, '')
			.split('&')
			.filter((p) => p && !p.startsWith('view='));
		return `?${[...rest, `view=${v}`].join('&')}`;
	};

	function refresh() {
		const t = setInterval(() => {
			if (document.visibilityState === 'visible' && !dragging) invalidate('view:cards');
		}, 5000);
		return () => clearInterval(t);
	}
</script>

<svelte:head>
	<title>{data.note.title}</title>
</svelte:head>

<div class="flex min-h-0 flex-col gap-4" {@attach refresh}>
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
				{data.cards.length}
				{data.cards.length === 1 ? 'note' : 'notes'} · grouped by {group}
			</p>
		</div>
		<div role="tablist" aria-label="Layout" class="tabs tabs-box tabs-sm">
			<a
				role="tab"
				href={layoutHref('board')}
				class="tab gap-1.5 {data.layout === 'board' ? 'tab-active' : ''}"
				aria-selected={data.layout === 'board'}
			>
				<Kanban class="h-3.5 w-3.5" /> Board
			</a>
			<a
				role="tab"
				href={layoutHref('table')}
				class="tab gap-1.5 {data.layout === 'table' ? 'tab-active' : ''}"
				aria-selected={data.layout === 'table'}
			>
				<Table2 class="h-3.5 w-3.5" /> Table
			</a>
		</div>
		<PinButton
			id={data.note.publicId}
			pinned={((page.data.pinned ?? []) as { id: string }[]).some(
				(p) => p.id === data.note.publicId
			)}
		/>
		<a href={editHref(data.note.publicId)} class="btn btn-ghost btn-sm gap-1.5">
			<FileText class="h-4 w-4" /> Edit as markdown
		</a>
	</div>

	{#if error || form?.message}
		<div role="alert" class="alert alert-error">{error || form?.message}</div>
	{/if}

	{#if data.layout === 'board'}
		<div class="flex min-h-0 gap-3 overflow-x-auto pb-2">
			{#each columns as col (col)}
				{@const cards = cardsIn(col)}
				<section
					aria-label={col}
					class="flex w-72 shrink-0 flex-col rounded-box bg-base-200/60 p-2 {over === col
						? 'ring-2 ring-primary'
						: ''}"
					ondragover={(e) => {
						e.preventDefault();
						over = col;
					}}
					ondragleave={() => (over === col ? (over = null) : null)}
					ondrop={(e) => {
						e.preventDefault();
						drop(col);
					}}
				>
					<h2 class="flex items-center gap-2 px-2 py-1 text-sm font-medium">
						{col}<span class="text-xs text-base-content/50 tabular-nums">{cards.length}</span>
					</h2>
					<ul class="mt-1 flex flex-col gap-2">
						{#each cards as c (c.publicId)}
							<li
								draggable="true"
								ondragstart={(e) => {
									dragging = c.publicId;
									e.dataTransfer?.setData('text/plain', c.publicId);
								}}
								ondragend={() => (dragging = over = null)}
								class="cursor-grab rounded-box border border-base-300 bg-base-100 p-3 shadow-xs {dragging ===
								c.publicId
									? 'opacity-50'
									: ''}"
								aria-label={c.title}
							>
								<a href={editHref(c.publicId)} class="link-hover text-sm font-medium">{c.title}</a>
								{#if data.config.fields.some((f) => field(c, f))}
									<dl class="mt-2 flex flex-wrap gap-1.5 text-xs">
										{#each data.config.fields as f (f)}
											{#if field(c, f)}
												<div class="badge badge-ghost badge-sm gap-1">
													<dt class="text-base-content/50">{f}</dt>
													<dd>{field(c, f)}</dd>
												</div>
											{/if}
										{/each}
									</dl>
								{/if}
								<select
									class="select select-ghost select-xs mt-2 w-full"
									aria-label="Move {c.title}"
									value={columnOf(c)}
									onchange={(e) => move(c, e.currentTarget.value)}
								>
									{#each columns as to (to)}<option value={to}>{to}</option>{/each}
								</select>
							</li>
						{/each}
					</ul>
					<form method="POST" action="?/add" class="mt-2" use:enhance>
						<input type="hidden" name="group" value={col === noGroup ? '' : col} />
						<label class="input input-ghost input-sm w-full">
							<Plus class="h-3.5 w-3.5 opacity-50" />
							<input
								name="title"
								placeholder="Add a card"
								aria-label="Add a card to {col}"
								autocomplete="off"
							/>
						</label>
					</form>
				</section>
			{/each}
		</div>
	{:else}
		<div class="overflow-x-auto rounded-box border border-base-300 bg-base-100">
			<table class="table table-sm" aria-label="Notes in this view">
				<thead>
					<tr>
						<th>Title</th>
						<th>{group}</th>
						{#each data.config.fields as f (f)}<th>{f}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each data.cards as c (c.publicId)}
						<tr>
							<td><a href={editHref(c.publicId)} class="link-hover font-medium">{c.title}</a></td>
							<td>
								<select
									class="select select-ghost select-xs"
									aria-label="{group} of {c.title}"
									value={columnOf(c)}
									onchange={(e) => move(c, e.currentTarget.value)}
								>
									{#each columns as to (to)}<option value={to}>{to}</option>{/each}
								</select>
							</td>
							{#each data.config.fields as f (f)}
								<td>
									<input
										class="input input-ghost input-xs w-full"
										aria-label="{f} of {c.title}"
										value={field(c, f)}
										onchange={(e) => setField(c, f, e.currentTarget.value)}
									/>
								</td>
							{/each}
						</tr>
					{:else}
						<tr
							><td colspan={2 + data.config.fields.length} class="text-base-content/60"
								>No notes match this view yet.</td
							></tr
						>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>
