<script lang="ts">
	import { resolve } from '$app/paths';

	type Props = {
		data: { title: string; description: string; updated: string; html: string; canonical: string };
	};
	let { data }: Props = $props();
</script>

<svelte:head>
	<title>{data.title} | MdPubs</title>
	<meta name="description" content={data.description} />
	<link rel="canonical" href={data.canonical} />
</svelte:head>

<article class="mx-auto max-w-3xl px-4 py-10 md:py-14">
	<nav class="text-sm text-base-content/60">
		<a href={resolve('/(public)')} class="link link-hover">MdPubs</a>
		<span class="mx-1">/</span>
		<span>{data.title}</span>
	</nav>
	<h1 class="mt-3 text-3xl font-bold tracking-tight md:text-4xl">{data.title}</h1>
	<p class="mt-2 text-sm text-base-content/60">Last updated {data.updated}.</p>
	<div class="prose mt-8 max-w-none prose-headings:mt-8 prose-headings:mb-2">
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html data.html}
	</div>
	<p class="mt-10 text-sm text-base-content/60">
		<a href={resolve('/(public)/privacy')} class="link">Privacy Policy</a> ·
		<a href={resolve('/(public)/terms')} class="link">Terms of Service</a>
	</p>
</article>
