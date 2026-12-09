<script lang="ts">
	import type { MediumHeader } from '#lib/helpers/doc-header.js';

	/**
	 * `mdpubs-header: medium`: a large title, the description as a subtitle, an
	 * author row (avatar, name, reading time, date) and an optional cover image.
	 * See doc-header.ts for the frontmatter.
	 */
	let {
		h,
		title,
		description,
		date,
		minutes,
		showMeta
	}: {
		h: MediumHeader;
		title: string | null;
		description: string | null;
		date: Date | null;
		minutes: number;
		showMeta: boolean;
	} = $props();

	const when = $derived(
		date
			? date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
			: null
	);
	const facts = $derived(
		[h.readingTime ? `${minutes} min read` : null, when].filter(Boolean).join(' · ')
	);
</script>

<header class="mb-10" data-print-part="header" data-testid="medium-header">
	{#if title}
		<h1
			class="text-3xl leading-tight font-bold tracking-tight text-base-content lg:text-[2.75rem] lg:leading-[1.15]"
		>
			{title}
		</h1>
	{/if}
	{#if description}
		<p class="mt-3 text-lg leading-snug text-base-content/60 lg:text-[1.375rem]">{description}</p>
	{/if}

	{#if showMeta && (h.author || facts)}
		<div class="mt-8 flex items-center gap-3 border-b border-base-300 pb-6">
			{#if h.author}
				{#if h.avatar}
					<img
						src={h.avatar}
						alt={h.author}
						class="size-11 shrink-0 rounded-full object-cover"
						data-testid="author-avatar"
					/>
				{:else}
					<div
						class="flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
						style:background={h.accent ?? 'var(--color-neutral)'}
						aria-hidden="true"
					>
						{h.initials}
					</div>
				{/if}
			{/if}
			<div class="min-w-0">
				{#if h.author}
					<div class="font-medium text-base-content">
						{h.author}{#if h.byline}<span class="font-normal text-base-content/60">
								· {h.byline}</span
							>{/if}
					</div>
				{/if}
				{#if facts}
					<div class="text-sm text-base-content/60" data-testid="header-facts">
						{#if date}<time datetime={date.toISOString()} class="contents">{facts}</time
							>{:else}{facts}{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}

	{#if h.cover}
		<figure class="mt-8">
			<img src={h.cover} alt={h.caption ?? ''} class="w-full rounded-box object-cover" />
			{#if h.caption}
				<figcaption class="mt-2 text-center text-sm text-base-content/60">{h.caption}</figcaption>
			{/if}
		</figure>
	{/if}
</header>
