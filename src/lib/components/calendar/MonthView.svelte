<script lang="ts" module>
	/** One card on the calendar: a note with a date. */
	export type CalItem = { id: string; title: string; day: string; color: string; href: string };
</script>

<script lang="ts">
	/**
	 * Month view, ported from the company-os calendar: a 6x7 grid, always 42
	 * cells, so the page keeps its height from month to month. Cards carry a day,
	 * not a time; dragging one to another day sets its date field.
	 */
	import { monthGrid, weekdayLabels } from '#lib/calendar.js';

	let {
		date,
		items,
		today,
		weekStartsOn = 1,
		onmove,
		onopenday
	}: {
		date: string;
		items: CalItem[];
		today: string;
		weekStartsOn?: number;
		onmove?: (item: CalItem, day: string) => void;
		onopenday?: (day: string) => void;
	} = $props();

	const grid = $derived(monthGrid(date, weekStartsOn));
	const weeks = $derived(Array.from({ length: 6 }, (_, i) => grid.slice(i * 7, i * 7 + 7)));
	const currentMonth = $derived(date.slice(0, 7));
	const labels = $derived(weekdayLabels(weekStartsOn));
	const byDay = $derived.by(() => {
		const out: Record<string, CalItem[]> = {};
		for (const it of items) (out[it.day] ??= []).push(it);
		return out;
	});

	/** How many cards fit before "+N more". */
	const MAX_PER_DAY = 3;
	let expanded = $state<string | null>(null);

	let dragging = $state<CalItem | null>(null);
	let dragOver = $state<string | null>(null);

	function drop(day: string) {
		const it = dragging;
		dragging = dragOver = null;
		if (it && it.day !== day) onmove?.(it, day);
	}
</script>

<div class="overflow-hidden rounded-box border border-base-300" role="grid" aria-label="Month">
	<div class="grid grid-cols-7 border-b border-base-300 bg-base-100" role="row">
		{#each labels as label (label)}
			<div class="px-2 py-1.5 text-center text-xs font-medium opacity-60" role="columnheader">
				{label}
			</div>
		{/each}
	</div>

	{#each weeks as week (week[0])}
		<div class="grid grid-cols-7 border-b border-base-300 last:border-b-0" role="row">
			{#each week as key (key)}
				{@const isOtherMonth = key.slice(0, 7) !== currentMonth}
				{@const dayItems = byDay[key] ?? []}
				{@const shown = expanded === key ? dayItems : dayItems.slice(0, MAX_PER_DAY)}
				<div
					role="gridcell"
					aria-label={key}
					data-day={key}
					tabindex="-1"
					class="min-h-28 border-r border-base-300 p-1 last:border-r-0
					       {isOtherMonth ? 'bg-base-200/40' : ''}
					       {dragOver === key ? 'bg-primary/10' : ''}"
					ondragover={(e) => {
						if (!dragging) return;
						e.preventDefault();
						dragOver = key;
					}}
					ondragleave={() => dragOver === key && (dragOver = null)}
					ondrop={(e) => {
						e.preventDefault();
						drop(key);
					}}
				>
					<div class="mb-0.5 flex items-center justify-between">
						<button
							type="button"
							class="flex size-6 items-center justify-center rounded-full text-xs hover:bg-base-300
							       {key === today ? 'bg-primary font-semibold text-primary-content' : ''}
							       {isOtherMonth ? 'opacity-40' : ''}"
							onclick={() => onopenday?.(key)}
							title="See this day in the agenda"
						>
							{Number(key.slice(8, 10))}
						</button>
					</div>
					<div class="flex flex-col gap-0.5">
						{#each shown as it (it.id)}
							<a
								href={it.href}
								draggable="true"
								ondragstart={(e) => {
									dragging = it;
									e.dataTransfer?.setData('text/plain', it.id);
								}}
								ondragend={() => (dragging = dragOver = null)}
								class="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs
								       transition-colors hover:bg-base-200 {dragging?.id === it.id ? 'opacity-50' : ''}"
								title={it.title}
							>
								<span
									class="size-2 shrink-0 rounded-full"
									style="background: {it.color}"
									aria-hidden="true"
								></span>
								<span class="truncate">{it.title}</span>
							</a>
						{/each}
						{#if dayItems.length > MAX_PER_DAY}
							<button
								type="button"
								class="px-1 text-left text-[11px] opacity-60 hover:underline"
								onclick={() => (expanded = expanded === key ? null : key)}
							>
								{expanded === key ? 'Show less' : `+${dayItems.length - MAX_PER_DAY} more`}
							</button>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	{/each}
</div>
