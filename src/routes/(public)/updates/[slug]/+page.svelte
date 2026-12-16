<script lang="ts">
	import { resolve } from '$app/paths';
	import MarginComments from '#lib/components/comments/MarginComments.svelte';
	import { PROSE, WRAP, day } from '../shared.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let article = $state<HTMLElement | null>(null);
	let title = $derived(`${data.update.title} · MdPubs updates`);
	let ogImage = $derived(`${data.apiUrl}/og/${data.noteId}.png`);
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={data.update.summary} />
	<link rel="canonical" href={data.canonical} />
	<meta property="og:type" content="article" />
	<meta property="og:title" content={data.update.title} />
	<meta property="og:description" content={data.update.summary} />
	<meta property="og:url" content={data.canonical} />
	<meta property="og:image" content={ogImage} />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<div class="@container">
	<div class="{WRAP} {data.comments ? 'updates-read' : ''}">
		<a href={resolve('/(public)/updates')} class="link text-sm link-hover">← All updates</a>
		<time datetime={data.update.date} class="mt-6 block text-sm text-base-content/60"
			>{day(data.update.date)}</time
		>
		<h1 class="mt-1 text-3xl font-bold tracking-tight md:text-4xl">{data.update.title}</h1>

		<div class="relative mt-8">
			<article class={PROSE} bind:this={article}>
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- the note's own rendered HTML, as on its note page -->
				{@html data.html}
			</article>
			{#if data.comments}
				{#key data.noteId}
					<MarginComments
						{article}
						html={data.html}
						noteId={data.noteId}
						apiUrl={data.apiUrl}
						initial={data.comments}
					/>
				{/key}
			{/if}
		</div>

		<p class="mt-12 border-t border-base-300 pt-6">
			<a href={resolve('/(public)/updates')} class="link">All updates</a>
		</p>
	</div>
</div>

<style>
	/* The comments switch sits in the page corner on a note page; here the site
	   navbar has that corner, so it drops below it. */
	@media (min-width: 768px) {
		.updates-read :global(.mc-toggle) {
			top: 4.5rem;
		}
	}
</style>
