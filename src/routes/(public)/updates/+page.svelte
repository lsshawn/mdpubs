<script lang="ts">
	import { page } from '$app/state';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const title = 'Updates · MdPubs';
	const description = 'What changed in MdPubs, newest first.';

	function day(iso: string) {
		return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<link rel="canonical" href={data.canonical} />
	<meta property="og:type" content="website" />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={data.canonical} />
	<meta property="og:image" content="{page.url.origin}/og-default.png" />
</svelte:head>

<div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
	<h1 class="text-3xl font-bold tracking-tight md:text-4xl">Updates</h1>
	<p class="mt-4 text-lg leading-relaxed">What changed in MdPubs, newest first.</p>

	<ul class="mt-8 divide-y divide-base-300 border-y border-base-300">
		{#each data.updates as u (u.slug)}
			<li class="py-5">
				<time datetime={u.date} class="text-sm text-base-content/60">{day(u.date)}</time>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a note page, by public id -->
				<a
					href="/{u.id}"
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
