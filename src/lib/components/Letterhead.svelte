<script lang="ts">
	import type { Letterhead } from '#lib/helpers/doc-header.js';

	/**
	 * A company letterhead above the document, from `mdpubs-letterhead` in the
	 * frontmatter (see doc-header.ts). It prints on paper with its colours.
	 */
	let { lh }: { lh: Letterhead } = $props();
</script>

<div
	class="letterhead mb-10 border-b-2 pb-5"
	style:--lh-color={lh.color ?? 'var(--color-base-content)'}
	style:border-color="var(--lh-color)"
	data-print-part="letterhead"
	data-testid="letterhead"
>
	<div
		class="flex gap-4 {lh.align === 'center'
			? 'flex-col items-center text-center'
			: lh.align === 'left'
				? 'flex-col items-start'
				: 'flex-col items-start sm:flex-row sm:items-end sm:justify-between'}"
	>
		<div class="flex items-center gap-3 {lh.align === 'center' ? 'flex-col' : ''}">
			{#if lh.logo}
				<img
					src={lh.logo}
					alt={lh.name ?? 'Logo'}
					style:height="{lh.logoHeight}px"
					class="w-auto max-w-[14rem] object-contain"
				/>
			{/if}
			{#if lh.name || lh.tagline}
				<div>
					{#if lh.name}
						<div class="text-lg leading-tight font-bold" style:color="var(--lh-color)">
							{lh.name}
						</div>
					{/if}
					{#if lh.tagline}
						<div class="text-sm text-base-content/60">{lh.tagline}</div>
					{/if}
				</div>
			{/if}
		</div>
		{#if lh.lines.length}
			<div
				class="text-xs leading-relaxed text-base-content/60 {lh.align === 'split'
					? 'sm:text-right'
					: ''}"
			>
				{#each lh.lines as line, i (i)}
					<div>{line}</div>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	.letterhead {
		print-color-adjust: exact;
		-webkit-print-color-adjust: exact;
	}
</style>
