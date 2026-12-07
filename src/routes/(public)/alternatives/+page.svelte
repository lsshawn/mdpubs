<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const title = 'E-Signature Alternatives for Freelancers';
	const description =
		'Honest comparisons of MdPubs with DocuSign, PandaDoc and Dropbox Sign for freelancers who send a few contracts a month. Prices checked Nov 2026.';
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
	<h1 class="text-3xl font-bold tracking-tight md:text-4xl">
		E-signature alternatives for freelancers
	</h1>
	<p class="mt-4 text-lg leading-relaxed">
		DocuSign, PandaDoc and Dropbox Sign are built for teams that send contracts all day. If you are
		a freelancer or a small studio sending a few a month, MdPubs costs a flat $20 a month and lets
		your AI write the contract and send it for signature. Each page below compares prices, limits
		and signing, and says when the other tool is the better pick.
	</p>

	<ul class="mt-8 divide-y divide-base-300 border-y border-base-300">
		{#each data.items as t (t.slug)}
			<li class="py-4">
				<a
					href={resolve('/(public)/alternatives/[slug]', { slug: t.slug })}
					class="link link-hover text-lg font-semibold">{t.h1}</a
				>
				<p class="mt-1 text-base-content/70">{t.description}</p>
			</li>
		{/each}
	</ul>

	<p class="mt-8 flex flex-wrap gap-x-6 gap-y-2">
		<a href={resolve('/(public)/guides')} class="link">Guides: signing contracts from your AI</a>
		<a href={resolve('/(public)/templates')} class="link">Free contract templates</a>
	</p>
</div>
