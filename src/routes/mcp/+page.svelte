<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { config } from '#lib/config.js';
	import { checkoutHref } from '#lib/helpers/checkout.js';
	import type { PageData } from './$types';

	/**
	 * What a person sees at https://mdpubs.com/mcp — the URL every MCP directory
	 * listing, the /llms.txt connect line and the guides send people to. An MCP
	 * client POSTing JSON to the same URL still gets the server (+server.ts).
	 */
	let { data }: { data: PageData } = $props();

	const title = 'MdPubs MCP Server: E-Signatures for Claude and ChatGPT';
	const description =
		'Connect the MdPubs MCP server to Claude or ChatGPT and your AI publishes a contract for e-signature and checks who signed. OAuth, no API key.';
	const url = 'https://mdpubs.com/mcp';

	let jsonLd = $derived(
		JSON.stringify({
			'@context': 'https://schema.org',
			'@graph': [
				{
					'@type': 'SoftwareApplication',
					name: 'MdPubs MCP server',
					url,
					applicationCategory: 'BusinessApplication',
					operatingSystem: 'Web',
					description,
					offers: [
						{ '@type': 'Offer', price: '20', priceCurrency: 'USD', name: 'Monthly' },
						{ '@type': 'Offer', price: '190', priceCurrency: 'USD', name: 'Yearly' }
					]
				},
				{
					'@type': 'BreadcrumbList',
					itemListElement: [
						{ '@type': 'ListItem', position: 1, name: 'MdPubs', item: 'https://mdpubs.com/' },
						{ '@type': 'ListItem', position: 2, name: 'MCP server', item: url }
					]
				}
			]
		}).replace(/</g, '\\u003c')
	);
	// Built here because a literal script tag in the markup ends this component's script.
	let ldTag = $derived(`<script type="application/ld+json">${jsonLd}</` + `script>`);
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={data.canonical} />
	<meta name="robots" content="index, follow" />
	<meta property="og:type" content="website" />
	<meta property="og:url" content={data.canonical} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:image" content="{page.url.origin}/og-default.png" />
	<meta name="twitter:card" content="summary_large_image" />
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html ldTag}
</svelte:head>

<div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
	<h1 class="text-3xl font-bold tracking-tight md:text-4xl">The MdPubs MCP server</h1>
	<p class="mt-5 text-lg leading-relaxed">
		Add this connector to Claude or ChatGPT and your AI can publish a contract, proposal or
		agreement and get back a link your client signs on their phone. It writes the document itself,
		so there is no file to upload and no fields to drag. Signing in is OAuth in your browser, so
		there is no API key to paste.
	</p>

	<section class="mt-8 rounded-box border border-base-300 p-5">
		<h2 class="text-sm font-semibold tracking-wide text-base-content/60 uppercase">Server URL</h2>
		<p class="mt-2">
			<code class="rounded bg-base-200 px-2 py-1 text-base">https://mdpubs.com/mcp</code>
		</p>
		<p class="mt-3 text-sm text-base-content/70">
			Streamable HTTP, stateless, JSON replies. OAuth 2.1 with dynamic client registration. If you
			are reading this page in a browser you are in the right place — an MCP client posting to the
			same address gets the server.
		</p>
	</section>

	<h2 class="mt-10 text-2xl font-semibold">Connect it</h2>
	<ul class="mt-4 space-y-3">
		<li>
			<strong>Claude.ai or Claude Desktop:</strong> Settings → Connectors → Add custom connector, paste
			the URL above, then click Allow when the MdPubs login opens.
		</li>
		<li>
			<strong>ChatGPT:</strong> Settings → Connectors → Add, paste the URL above, and sign in.
		</li>
		<li>
			<strong>Claude Code, Codex or another terminal agent:</strong>
			<code class="rounded bg-base-200 px-2 py-1 text-sm"
				>curl -fsSL https://mdpubs.com/install | sh</code
			> installs the CLI and an agent skill instead.
		</li>
	</ul>

	<h2 class="mt-10 text-2xl font-semibold">What your AI can do with it</h2>
	<ul class="mt-4 divide-y divide-base-300 border-y border-base-300">
		{#each data.tools as t (t.name)}
			<li class="py-3">
				<code class="text-sm font-semibold">{t.name}</code>
				<span class="ml-2 text-base-content/60">{t.title}</span>
				<p class="mt-1 text-base-content/80">{t.description}</p>
			</li>
		{/each}
	</ul>

	<section class="mt-10 rounded-box bg-base-200 p-5 md:p-6">
		<h2 class="text-xl font-semibold">Send your next contract from your AI</h2>
		<p class="mt-2">
			Ask it to write the contract and publish it. Your client opens the link and signs on their
			phone, with no account and no app.
		</p>
		<p class="mt-2 text-sm text-base-content/70">
			{page.data.pricing.monthly}/month flat, or {page.data.pricing.yearly}/year. Unlimited
			documents, no seat fees. Signers never pay.
		</p>
		<a
			href={checkoutHref(config.stripePaymentLinks.monthly.link)}
			class="btn btn-primary mt-4"
			data-umami-event="cta"
			data-umami-event-at="mcp"
			data-umami-event-plan="monthly">Start for {page.data.pricing.monthly}/month</a
		>
	</section>

	<section class="mt-12 border-t border-base-300 pt-6">
		<h2 class="text-lg font-semibold">Read next</h2>
		<ul class="mt-3 grid gap-2 sm:grid-cols-2">
			<li>
				<a
					href={resolve('/(public)/guides/[slug]', { slug: 'e-signature-mcp-server' })}
					class="link link-hover">The tools, the document format and a worked example</a
				>
			</li>
			<li>
				<a
					href={resolve('/(public)/guides/[slug]', {
						slug: 'get-a-contract-signed-from-chatgpt'
					})}
					class="link link-hover">Get a contract signed from ChatGPT</a
				>
			</li>
			<li>
				<a
					href={resolve('/(public)/guides/[slug]', { slug: 'get-a-contract-signed-from-claude' })}
					class="link link-hover">Get a contract signed from Claude</a
				>
			</li>
			<li>
				<a href={resolve('/(public)/alternatives')} class="link link-hover"
					>Compare MdPubs with DocuSign and others</a
				>
			</li>
		</ul>
		<p class="mt-4 flex flex-wrap gap-x-6 gap-y-2">
			<a href={resolve('/(public)/guides')} class="link">All guides</a>
			<a href={resolve('/(public)/templates')} class="link">Free contract templates</a>
		</p>
	</section>
</div>
