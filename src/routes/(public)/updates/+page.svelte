<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Check, Copy, X } from 'lucide-svelte';
	import { WRAP, day } from './shared.js';
	import { catchUpPrompt } from './prompt.js';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const title = 'Updates · MdPubs';
	const description = 'What changed in MdPubs, newest first.';

	let prompt = $derived(catchUpPrompt(page.url.origin));
	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let dialog = $state<HTMLDialogElement | null>(null);

	async function copy() {
		await navigator.clipboard.writeText(prompt);
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1800);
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

{#snippet copyButton(tone: string)}
	<!-- Both labels share one grid cell, so the button keeps the wider one's
	     width and the swap only fades. -->
	<button
		type="button"
		class="btn btn-sm {tone}"
		onclick={copy}
		data-umami-event="updates-copy-prompt"
		aria-live="polite"
	>
		<span class="grid">
			<span
				class="col-start-1 row-start-1 flex items-center gap-1.5 transition-all duration-200 {copied
					? 'scale-95 opacity-0'
					: 'opacity-100'}"
				aria-hidden={copied}><Copy size={16} /> Copy the prompt</span
			>
			<span
				class="col-start-1 row-start-1 flex items-center justify-center gap-1.5 transition-all duration-200 {copied
					? 'opacity-100'
					: 'scale-95 opacity-0'}"
				aria-hidden={!copied}><Check size={16} /> Copied</span
			>
		</span>
	</button>
{/snippet}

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
			<div class="mt-4 flex flex-wrap items-center gap-2">
				{@render copyButton('btn-primary')}
				<button
					type="button"
					class="btn btn-ghost btn-sm text-base-content/70"
					onclick={() => dialog?.showModal()}
					data-umami-event="updates-see-prompt"
				>
					See the prompt
				</button>
			</div>
		</section>

		<dialog bind:this={dialog} class="modal" aria-labelledby="prompt-title">
			<div class="modal-box flex max-h-[85vh] max-w-2xl flex-col gap-4 p-0">
				<div class="flex items-center justify-between px-6 pt-5">
					<h2 id="prompt-title" class="font-semibold">The prompt</h2>
					<form method="dialog">
						<button class="btn btn-circle btn-ghost btn-sm" aria-label="Close"
							><X size={18} /></button
						>
					</form>
				</div>
				<pre
					class="mx-6 min-h-0 flex-1 overflow-auto rounded-box bg-base-200 p-4 text-[0.8rem] leading-relaxed whitespace-pre-wrap">{prompt}</pre>
				<div class="flex items-center justify-between gap-3 px-6 pb-5">
					<p class="text-sm text-base-content/60">Paste it into Claude, Codex or Gemini.</p>
					{@render copyButton('btn-primary')}
				</div>
			</div>
			<form method="dialog" class="modal-backdrop"><button>close</button></form>
		</dialog>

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
