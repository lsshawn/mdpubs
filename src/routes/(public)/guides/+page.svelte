<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const title = 'Guides: Get Contracts Signed From Your AI';
	const description =
		'Step-by-step guides to writing a contract in ChatGPT, Claude or Claude Code and sending it for e-signature with the MdPubs MCP connector or CLI.';
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={data.canonical} />
	<meta name="robots" content="index, follow" />
	<meta property="og:type" content="website" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={data.canonical} />
	<meta property="og:image" content="{page.url.origin}/og-default.png" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

<div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
	<h1 class="text-3xl font-bold tracking-tight md:text-4xl">Get contracts signed from your AI</h1>
	<p class="mt-4 text-lg leading-relaxed">
		Your AI can already write a contract. These guides show how to connect it to MdPubs so it can
		also publish that contract as a link your client signs on their phone, with no account and no
		PDF. Each one uses the real setup: the MCP connector at https://mdpubs.com/mcp or the
		command-line install.
	</p>

	<ul class="mt-8 divide-y divide-base-300 border-y border-base-300">
		{#each data.items as t (t.slug)}
			<li class="py-4">
				<a
					href={resolve('/(public)/guides/[slug]', { slug: t.slug })}
					class="link link-hover text-lg font-semibold">{t.h1}</a
				>
				<p class="mt-1 text-base-content/70">{t.description}</p>
			</li>
		{/each}
	</ul>

	<p class="mt-8 flex flex-wrap gap-x-6 gap-y-2">
		<a href={resolve('/(public)/alternatives')} class="link"
			>Compare MdPubs with DocuSign and others</a
		>
		<a href={resolve('/(public)/templates')} class="link">Free contract templates</a>
	</p>
</div>
