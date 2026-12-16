<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Check, Copy } from 'lucide-svelte';
	import { WRAP, day } from './shared.js';
	import { catchUpPrompt } from './prompt.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const title = 'Updates · MdPubs';
	const description = 'What changed in MdPubs, newest first.';

	let prompt = $derived(catchUpPrompt(page.url.origin));
	let copied = $state(false);

	async function copy() {
		await navigator.clipboard.writeText(prompt);
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={data.canonical} />
	<link rel="alternate" type="text/markdown" href="/updates.md" />
	<meta property="og:type" content="website" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={data.canonical} />
	<meta property="og:image" content="{page.url.origin}/og-default.png" />
</svelte:head>

<div class="@container">
	<div class={WRAP}>
		<h1 class="text-3xl font-bold tracking-tight md:text-4xl">Updates</h1>
		<p class="mt-4 text-lg leading-relaxed">What changed in MdPubs, newest first.</p>

		<section class="mt-8 rounded-box border border-base-300 p-5">
			<h2 class="font-semibold">Catch your AI up</h2>
			<p class="mt-1 text-base-content/70">
				Paste this into Claude, Codex or Gemini. It reads what's new since you last checked, updates
				mdpubs, and looks at how you work to see if anything here saves you time.
			</p>
			<div class="mt-4 flex flex-wrap items-center gap-3">
				<button
					type="button"
					class="btn btn-sm btn-primary"
					onclick={copy}
					data-umami-event="updates-copy-prompt"
				>
					{#if copied}<Check size={16} /> Copied{:else}<Copy size={16} /> Copy the prompt{/if}
				</button>
				<details class="text-sm">
					<summary class="cursor-pointer text-base-content/70">See the prompt</summary>
					<pre
						class="mt-3 max-h-80 overflow-auto rounded-box bg-base-200 p-4 text-xs whitespace-pre-wrap">{prompt}</pre>
				</details>
			</div>
		</section>

		<ul class="mt-8 divide-y divide-base-300 border-y border-base-300">
			{#each data.updates as u (u.slug)}
				<li class="py-5">
					<time datetime={u.date} class="text-sm text-base-content/60">{day(u.date)}</time>
					<a
						href={resolve('/(public)/updates/[slug]', { slug: u.slug })}
						class="link mt-1 block text-lg font-semibold link-hover"
						data-umami-event="update-open"
						data-umami-event-to={u.slug}>{u.title}</a
					>
					{#if u.summary}<p class="mt-1 text-base-content/70">{u.summary}</p>{/if}
				</li>
			{:else}
				<li class="py-5 text-base-content/60">Nothing here yet.</li>
			{/each}
		</ul>
	</div>
</div>
