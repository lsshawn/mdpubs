<!--
	The shape of the page being opened, shown while its data loads. The app
	layout picks the shape from the destination's route, so a board looks like
	columns and a note like an editor before either arrives.
-->
<script lang="ts">
	let { route }: { route: string | null } = $props();

	const kind = $derived(
		route?.endsWith('/board')
			? 'board'
			: route?.endsWith('/sheet')
				? 'sheet'
				: route?.endsWith('/edit')
					? 'editor'
					: 'list'
	);
</script>

<div aria-busy="true" aria-live="polite" data-testid="page-skeleton" data-kind={kind}>
	<span class="sr-only">Loading…</span>
	{#if kind === 'board'}
		<div class="skeleton h-7 w-56"></div>
		<div class="mt-6 flex gap-4 overflow-hidden">
			{#each Array(4), c (c)}
				<div class="w-72 flex-shrink-0 space-y-2">
					<div class="skeleton h-5 w-24"></div>
					{#each Array(4 - (c % 3)), i (i)}
						<div class="skeleton h-20 w-full"></div>
					{/each}
				</div>
			{/each}
		</div>
	{:else if kind === 'sheet'}
		<div class="skeleton h-7 w-56"></div>
		<div class="mt-6 grid grid-cols-6 gap-1">
			{#each Array(48), i (i)}
				<div class="skeleton h-8"></div>
			{/each}
		</div>
	{:else if kind === 'editor'}
		<div class="mx-auto max-w-4xl">
			<div class="flex items-center justify-between">
				<div class="skeleton h-8 w-72"></div>
				<div class="skeleton h-8 w-40"></div>
			</div>
			<div class="mt-6 space-y-3">
				{#each [100, 92, 97, 60, 0, 95, 88, 70] as w, i (i)}
					{#if w}<div class="skeleton h-4" style="width: {w}%"></div>{:else}<div
							class="h-3"
						></div>{/if}
				{/each}
			</div>
		</div>
	{:else}
		<div class="mx-auto max-w-6xl">
			<div class="skeleton h-7 w-56"></div>
			<div class="skeleton mt-2 h-4 w-80"></div>
			<div class="skeleton mt-6 h-9 w-full max-w-sm"></div>
			<div class="mt-4 space-y-2">
				{#each Array(8), i (i)}
					<div class="skeleton h-11 w-full"></div>
				{/each}
			</div>
		</div>
	{/if}
</div>
