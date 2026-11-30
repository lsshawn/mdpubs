<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { config } from '#lib/config.js';
	import { checkoutHref } from '#lib/helpers/checkout.js';
	import type { Article } from '#lib/server/articles.js';

	/**
	 * One page under /alternatives or /guides. The markdown file supplies the
	 * words; this lays them out the same way for every page: the two-sentence
	 * answer first (AI engines quote the opening), then the table, the body, the
	 * CTA, the FAQs and the links to siblings, the hub and /templates.
	 */
	type Props = {
		data: {
			canonical: string;
			hub: { name: string; url: string };
			article: Omit<Article, 'body'> & { body?: undefined };
			html: string;
			related: { slug: string; name: string; h1: string }[];
		};
	};
	let { data }: Props = $props();
	let a = $derived(data.article);
	let isGuide = $derived(a.section === 'guides');

	const hubHref = (section: Article['section']) =>
		section === 'guides' ? resolve('/(public)/guides') : resolve('/(public)/alternatives');
	const pageHref = (section: Article['section'], slug: string) =>
		section === 'guides'
			? resolve('/(public)/guides/[slug]', { slug })
			: resolve('/(public)/alternatives/[slug]', { slug });

	// Serialised, not hand-written, so a quote in an FAQ can't break the block.
	// `<` is escaped so no string can close the script tag.
	let jsonLd = $derived(
		JSON.stringify({
			'@context': 'https://schema.org',
			'@graph': [
				{
					'@type': 'FAQPage',
					mainEntity: a.faqs.map((f) => ({
						'@type': 'Question',
						name: f.q,
						acceptedAnswer: { '@type': 'Answer', text: f.a }
					}))
				},
				{
					'@type': 'BreadcrumbList',
					itemListElement: [
						{ '@type': 'ListItem', position: 1, name: data.hub.name, item: data.hub.url },
						{ '@type': 'ListItem', position: 2, name: a.name, item: data.canonical }
					]
				},
				{
					'@type': 'SoftwareApplication',
					name: 'MdPubs',
					url: 'https://mdpubs.com/',
					applicationCategory: 'BusinessApplication',
					operatingSystem: 'Web',
					description:
						'Your AI writes a contract or proposal in markdown and publishes it to MdPubs. Your client opens the link and signs on their phone with no account.',
					offers: [
						{ '@type': 'Offer', price: '20', priceCurrency: 'USD', name: 'Monthly' },
						{ '@type': 'Offer', price: '190', priceCurrency: 'USD', name: 'Yearly' }
					]
				},
				...(isGuide
					? [
							{
								'@type': 'Article',
								headline: a.h1,
								description: a.description,
								dateModified: a.updated,
								mainEntityOfPage: data.canonical,
								author: { '@type': 'Organization', name: 'MdPubs', url: 'https://mdpubs.com/' },
								publisher: { '@type': 'Organization', name: 'MdPubs', url: 'https://mdpubs.com/' }
							}
						]
					: [])
			]
		}).replace(/</g, '\\u003c')
	);

	// Built here because a literal script tag in the markup ends this component's script.
	let ldTag = $derived(`<script type="application/ld+json">${jsonLd}</` + `script>`);
</script>

<svelte:head>
	<title>{a.title}</title>
	<meta name="description" content={a.description} />
	<link rel="canonical" href={data.canonical} />
	<meta name="robots" content="index, follow" />
	<meta property="og:type" content="article" />
	<meta property="og:url" content={data.canonical} />
	<meta property="og:title" content={a.title} />
	<meta property="og:description" content={a.description} />
	<meta property="og:image" content="{page.url.origin}/og-default.png" />
	<meta name="twitter:card" content="summary_large_image" />
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html ldTag}
</svelte:head>

<article class="mx-auto max-w-3xl px-4 py-10 md:py-14">
	<nav class="text-sm text-base-content/60">
		<a href={hubHref(a.section)} class="link link-hover">{data.hub.name}</a>
		<span class="mx-1">/</span>
		<span>{a.name}</span>
	</nav>

	<h1 class="mt-3 text-3xl font-bold tracking-tight md:text-4xl">{a.h1}</h1>
	<p class="mt-2 text-sm text-base-content/60">Updated {a.updated}.</p>
	<p class="mt-5 text-lg leading-relaxed">{a.answer}</p>

	{#if a.table.length}
		<section class="mt-8">
			<div class="overflow-x-auto rounded-box border border-base-300">
				<table class="table">
					<thead>
						<tr>
							<th></th>
							<th>MdPubs</th>
							<th>{a.competitor}</th>
						</tr>
					</thead>
					<tbody>
						{#each a.table as [label, ours, theirs] (label)}
							<tr>
								<th class="font-medium">{label}</th>
								<td>{ours}</td>
								<td>{theirs}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if a.checked}
				<p class="mt-2 text-sm text-base-content/60">
					{a.checked}
					{#if a.sources.length}from
						{#each a.sources as s, i (s.url)}{i ? ', ' : ''}<a
								href={s.url}
								class="link"
								rel="nofollow noopener"
								target="_blank">{s.label}</a
							>{/each}{/if}. Prices in USD.
				</p>
			{/if}
		</section>
	{/if}

	<div class="prose mt-8 max-w-none prose-headings:mt-8 prose-headings:mb-2">
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html data.html}
	</div>

	<section class="mt-10 rounded-box bg-base-200 p-5 md:p-6">
		<h2 class="text-xl font-semibold">Send your next contract from your AI</h2>
		<p class="mt-2">
			Connect MdPubs to Claude, ChatGPT, Claude Code or Codex. Ask it to write the contract and
			publish it. Your client opens the link and signs on their phone.
		</p>
		<p class="mt-2 text-sm text-base-content/70">
			{page.data.pricing.monthly}/month flat, or {page.data.pricing.yearly}/year. Unlimited
			documents, no seat fees.
		</p>
		<a
			href={checkoutHref(config.stripePaymentLinks.monthly.link)}
			class="btn btn-primary mt-4"
			data-umami-event={isGuide ? 'guide-cta' : 'compare-cta'}
			data-umami-event-slug={a.slug}>Start for {page.data.pricing.monthly}/month</a
		>
	</section>

	{#if a.faqs.length}
		<section class="mt-10">
			<h2 class="text-xl font-semibold">Questions</h2>
			{#each a.faqs as f (f.q)}
				<h3 class="mt-5 font-semibold">{f.q}</h3>
				<p class="mt-1 leading-relaxed">{f.a}</p>
			{/each}
		</section>
	{/if}

	<section class="mt-12 border-t border-base-300 pt-6">
		<h2 class="text-lg font-semibold">Read next</h2>
		<ul class="mt-3 grid gap-2 sm:grid-cols-2">
			{#each data.related as r (r.slug)}
				<li><a href={pageHref(a.section, r.slug)} class="link link-hover">{r.h1}</a></li>
			{/each}
		</ul>
		<p class="mt-4 flex flex-wrap gap-x-6 gap-y-2">
			<a href={hubHref(a.section)} class="link">All {isGuide ? 'guides' : 'alternatives'}</a>
			<a href={resolve('/(public)/templates')} class="link">Free contract templates</a>
		</p>
	</section>
</article>
