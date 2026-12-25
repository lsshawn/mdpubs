<script lang="ts" module>
	export type HillItem = { id: string; title: string; hill: number | null; href: string };
</script>

<script lang="ts">
	/**
	 * A hill chart: where each piece of work is, beyond done or not done. Up the
	 * left side the team is still figuring out how to do it; over the top and
	 * down the right it's known work being done. Each card's place is its
	 * `hill: 0-100` field. Drag a dot (mouse or touch) or focus it and use the
	 * arrow keys; the new place is saved when you let go or stop pressing.
	 */
	let { items, onset }: { items: HillItem[]; onset: (item: HillItem, hill: number) => void } =
		$props();

	const W = 600;
	const BASE = 190;
	const PEAK = 40;
	const LEFT = 30;
	const RIGHT = W - 30;
	const xOf = (v: number) => LEFT + ((RIGHT - LEFT) * v) / 100;
	const yOf = (v: number) => BASE - ((BASE - PEAK) * (1 - Math.cos((2 * Math.PI * v) / 100))) / 2;
	const curve = Array.from({ length: 101 }, (_, v) => `${v ? 'L' : 'M'}${xOf(v)},${yOf(v)}`).join(
		' '
	);

	const onHill = $derived(items.filter((i) => i.hill !== null));
	const offHill = $derived(items.filter((i) => i.hill === null));

	// While a dot is held, its place moves here; it's saved on release.
	let moving = $state<{ id: string; hill: number } | null>(null);
	const placeOf = (i: HillItem) => (moving?.id === i.id ? moving.hill : (i.hill ?? 0));

	let svg = $state<SVGSVGElement>();
	function valueAt(e: PointerEvent): number {
		const m = svg?.getScreenCTM();
		if (!svg || !m) return 0;
		const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
		return Math.min(100, Math.max(0, Math.round(((p.x - LEFT) / (RIGHT - LEFT)) * 100)));
	}

	function release(item: HillItem) {
		if (moving?.id !== item.id) return;
		const v = moving.hill;
		moving = null;
		if (v !== item.hill) onset(item, v);
	}

	// Arrow keys move the dot here too, and save once the keys stop for a
	// moment (or focus leaves), so a held key sends one save, not twenty.
	let keyTimer: ReturnType<typeof setTimeout> | undefined;
	function key(e: KeyboardEvent, item: HillItem) {
		const step = e.shiftKey ? 10 : 5;
		const now = placeOf(item);
		const next =
			e.key === 'ArrowRight' || e.key === 'ArrowUp'
				? now + step
				: e.key === 'ArrowLeft' || e.key === 'ArrowDown'
					? now - step
					: e.key === 'Home'
						? 0
						: e.key === 'End'
							? 100
							: null;
		if (next === null) return;
		e.preventDefault();
		moving = { id: item.id, hill: Math.min(100, Math.max(0, next)) };
		clearTimeout(keyTimer);
		keyTimer = setTimeout(() => release(item), 400);
	}
	function blur(item: HillItem) {
		clearTimeout(keyTimer);
		release(item);
	}
</script>

<div class="rounded-box border border-base-300 bg-base-100 p-4">
	<svg
		bind:this={svg}
		viewBox="0 0 {W} 230"
		class="mx-auto block w-full max-w-3xl touch-none select-none"
		role="group"
		aria-label="Hill chart"
	>
		<path d={curve} fill="none" stroke="currentColor" stroke-opacity="0.35" stroke-width="2" />
		<line
			x1={xOf(50)}
			x2={xOf(50)}
			y1={PEAK - 10}
			y2={BASE + 6}
			stroke="currentColor"
			stroke-opacity="0.2"
			stroke-dasharray="4 4"
		/>
		<line x1={LEFT} x2={RIGHT} y1={BASE} y2={BASE} stroke="currentColor" stroke-opacity="0.15" />
		<text x={xOf(25)} y={BASE + 28} text-anchor="middle" class="fill-current text-[13px] opacity-60"
			>Figuring it out</text
		>
		<text x={xOf(75)} y={BASE + 28} text-anchor="middle" class="fill-current text-[13px] opacity-60"
			>Making it happen</text
		>
		{#each onHill as item, i (item.id)}
			{@const v = placeOf(item)}
			{@const above = i % 2 === 0}
			<g
				role="slider"
				tabindex="0"
				aria-label={item.title}
				aria-valuemin="0"
				aria-valuemax="100"
				aria-valuenow={v}
				aria-valuetext="{v} of 100, {v < 50 ? 'figuring it out' : 'making it happen'}"
				class="cursor-grab outline-none focus-visible:[&>circle]:stroke-primary"
				onpointerdown={(e) => {
					(e.currentTarget as Element).setPointerCapture(e.pointerId);
					moving = { id: item.id, hill: valueAt(e) };
				}}
				onpointermove={(e) =>
					moving?.id === item.id && (moving = { id: item.id, hill: valueAt(e) })}
				onpointerup={() => release(item)}
				onpointercancel={() => (moving = null)}
				onkeydown={(e) => key(e, item)}
				onblur={() => blur(item)}
			>
				<circle
					cx={xOf(v)}
					cy={yOf(v)}
					r="9"
					class="fill-primary"
					stroke="var(--color-base-100)"
					stroke-width="3"
				/>
				<text
					x={xOf(v)}
					y={yOf(v) + (above ? -16 : 26)}
					text-anchor={v < 12 ? 'start' : v > 88 ? 'end' : 'middle'}
					class="pointer-events-none fill-current text-[12px] font-medium"
					>{item.title.length > 28 ? `${item.title.slice(0, 27)}…` : item.title}</text
				>
			</g>
		{/each}
	</svg>

	{#if offHill.length}
		<div class="mt-4 border-t border-base-300 pt-3">
			<h2 class="text-sm font-medium">Not on the hill yet</h2>
			<ul class="mt-2 flex flex-col gap-1">
				{#each offHill as item (item.id)}
					<li class="flex items-center gap-2 text-sm">
						<a href={item.href} class="link-hover min-w-0 flex-1 truncate">{item.title}</a>
						<button
							type="button"
							class="btn btn-ghost btn-xs"
							aria-label="Put {item.title} on the hill"
							onclick={() => onset(item, 0)}>Put on the hill</button
						>
					</li>
				{/each}
			</ul>
		</div>
	{:else if !onHill.length}
		<p class="mt-3 text-sm text-base-content/60">No notes match this view yet.</p>
	{/if}
</div>
