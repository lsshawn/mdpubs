<script lang="ts">
	/**
	 * Agenda view, ported from the company-os calendar: dated cards in order,
	 * grouped by day, from the given day on. Empty days are skipped, so twenty
	 * blank days don't bury the next deadline. Anything already past due sits on
	 * top, where it can't be missed.
	 */
	import { formatDayLabel } from '#lib/calendar.js';
	import type { CalItem } from './MonthView.svelte';

	let { from, items, today }: { from: string; items: CalItem[]; today: string } = $props();

	const overdue = $derived(items.filter((it) => it.day < today && it.day < from));
	const groups = $derived.by(() => {
		const byDay: Record<string, CalItem[]> = {};
		for (const it of items) if (it.day >= from) (byDay[it.day] ??= []).push(it);
		return Object.entries(byDay)
			.sort((a, b) => a[0].localeCompare(b[0]))
			.map(([key, list]) => ({ key, items: list }));
	});
</script>

{#snippet row(it: CalItem, overdueRow: boolean)}
	<li>
		<a href={it.href} class="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-base-200">
			<span class="size-2.5 shrink-0 rounded-full" style="background: {it.color}" aria-hidden="true"
			></span>
			<span class="min-w-0 flex-1 truncate font-medium">{it.title}</span>
			{#if overdueRow}
				<span class="badge badge-sm badge-error badge-soft shrink-0">
					Due {formatDayLabel(it.day)}
				</span>
			{/if}
		</a>
	</li>
{/snippet}

{#if !groups.length && !overdue.length}
	<div class="rounded-box border border-dashed border-base-300 p-10 text-center opacity-60">
		Nothing due from {formatDayLabel(from, { year: 'numeric' })} on.
	</div>
{:else}
	<div class="overflow-hidden rounded-box border border-base-300" aria-label="Agenda">
		{#if overdue.length}
			<section class="border-b border-base-300" aria-label="Overdue">
				<div class="flex items-baseline gap-2 bg-error/10 px-3 py-1.5 text-sm font-medium">
					Overdue
					<span class="ml-auto text-xs font-normal opacity-60">{overdue.length}</span>
				</div>
				<ul>
					{#each overdue as it (it.id)}{@render row(it, true)}{/each}
				</ul>
			</section>
		{/if}
		{#each groups as group (group.key)}
			<section class="border-b border-base-300 last:border-b-0" aria-label={group.key}>
				<div
					class="flex items-baseline gap-2 bg-base-200/60 px-3 py-1.5 text-sm font-medium
					       {group.key === today ? 'text-primary' : ''}"
				>
					<span>{formatDayLabel(group.key, { weekday: 'long', year: 'numeric' })}</span>
					{#if group.key === today}<span class="badge badge-sm badge-primary">Today</span>{/if}
					<span class="ml-auto text-xs font-normal opacity-60">{group.items.length}</span>
				</div>
				<ul>
					{#each group.items as it (it.id)}{@render row(it, false)}{/each}
				</ul>
			</section>
		{/each}
	</div>
{/if}
