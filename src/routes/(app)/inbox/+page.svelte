<script lang="ts">
	/**
	 * The Inbox. Each item links to where it lives; a suggested update can be
	 * accepted or dismissed right here. The list and the sidebar count refresh
	 * after each answer.
	 */
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Check, Inbox, MessageSquare, Sparkles, SquareKanban, X } from 'lucide-svelte';
	import { formatDayLabel, localToday } from '#lib/calendar.js';
	import { dayOf } from '#lib/records.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const total = $derived(data.suggestions.length + data.comments.length + data.cards.length);
	let today = $state(localToday());
	const setToday = () => {
		today = localToday();
	};

	// Answers sent but not back yet, so a double click can't send two.
	let busy = $state<Record<string, boolean>>({});
	let error = $state('');
	async function settle(s: (typeof data.suggestions)[number], action: 'accept' | 'dismiss') {
		busy = { ...busy, [s.id]: true };
		error = '';
		const res = await fetch(`/notes/${s.noteId}/suggestions`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ suggestion: s.id, action })
		});
		if (!res.ok) error = (await res.json().catch(() => ({}))).message || 'Not saved. Try again.';
		await invalidateAll();
		busy = { ...busy, [s.id]: false };
	}

	const editHref = (id: string) => resolve('/(app)/notes/[id]/edit', { id });
	const ago = (iso: string) => formatDayLabel(iso.slice(0, 10));
</script>

<svelte:head><title>Inbox</title></svelte:head>

<div class="mx-auto flex max-w-3xl flex-col gap-6" {@attach setToday}>
	<div>
		<h1 class="text-xl font-semibold">Inbox</h1>
		<p class="text-sm text-base-content/60">
			{total
				? `${total} ${total === 1 ? 'thing is' : 'things are'} waiting for you.`
				: 'Nothing is waiting for you.'}
		</p>
	</div>

	{#if error}<div role="alert" class="alert alert-error">{error}</div>{/if}

	{#if !total}
		<div
			class="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 p-10 text-center text-sm text-base-content/60"
		>
			<Inbox class="h-6 w-6" />
			Comments for you, cards assigned to you and suggested updates to your notes show up here.
		</div>
	{/if}

	{#if data.suggestions.length}
		<section aria-label="Suggested updates" class="flex flex-col gap-2">
			<h2 class="flex items-center gap-2 text-sm font-medium">
				<Sparkles class="h-4 w-4" /> Suggested updates
				<span class="text-xs text-base-content/50">{data.suggestions.length}</span>
			</h2>
			<ul class="flex flex-col gap-2">
				{#each data.suggestions as s (s.id)}
					<li class="rounded-box border border-base-300 bg-base-100 p-3" aria-label="Suggestion">
						<div class="flex items-baseline gap-2 text-sm">
							<a href={editHref(s.noteId)} class="link-hover min-w-0 flex-1 truncate font-medium"
								>{s.title}</a
							>
							<span class="shrink-0 text-xs text-base-content/50">{ago(s.createdAt)}</span>
						</div>
						{#if s.reason}<p class="mt-1 text-xs text-base-content/60">{s.reason}</p>{/if}
						<p class="mt-2 text-sm text-base-content/50 line-through">{s.oldText}</p>
						<p class="mt-1 text-sm">{s.newText}</p>
						<div class="mt-2 flex gap-2">
							<button
								class="btn btn-primary btn-xs gap-1"
								disabled={busy[s.id]}
								onclick={() => settle(s, 'accept')}><Check class="h-3.5 w-3.5" /> Accept</button
							>
							<button
								class="btn btn-ghost btn-xs gap-1"
								disabled={busy[s.id]}
								onclick={() => settle(s, 'dismiss')}><X class="h-3.5 w-3.5" /> Dismiss</button
							>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.comments.length}
		<section aria-label="Comments for you" class="flex flex-col gap-2">
			<h2 class="flex items-center gap-2 text-sm font-medium">
				<MessageSquare class="h-4 w-4" /> Comments for you
				<span class="text-xs text-base-content/50">{data.comments.length}</span>
			</h2>
			<ul class="divide-y divide-base-300 rounded-box border border-base-300 bg-base-100">
				{#each data.comments as c (c.id)}
					{#if c.kind === 'comment'}
						<li>
							<a href="/{c.noteId}#comment-{c.id}" class="block px-3 py-2 hover:bg-base-200">
								<span class="flex items-baseline gap-2 text-sm">
									<span class="min-w-0 flex-1 truncate font-medium">{c.title}</span>
									<span class="shrink-0 text-xs text-base-content/50">{ago(c.createdAt)}</span>
								</span>
								<span class="block truncate text-sm text-base-content/70">{c.by}: {c.about}</span>
							</a>
						</li>
					{/if}
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.cards.length}
		<section aria-label="Assigned to you" class="flex flex-col gap-2">
			<h2 class="flex items-center gap-2 text-sm font-medium">
				<SquareKanban class="h-4 w-4" /> Assigned to you
				<span class="text-xs text-base-content/50">{data.cards.length}</span>
			</h2>
			<ul class="divide-y divide-base-300 rounded-box border border-base-300 bg-base-100">
				{#each data.cards as c (c.id)}
					{#if c.kind === 'card'}
						{@const due = dayOf(c.due)}
						<li>
							<a href={editHref(c.id)} class="flex items-center gap-3 px-3 py-2 hover:bg-base-200">
								<span class="min-w-0 flex-1 truncate text-sm font-medium">{c.title}</span>
								{#if c.status}<span class="badge badge-ghost badge-sm shrink-0">{c.status}</span
									>{/if}
								{#if due}
									<span
										class="badge badge-sm shrink-0 {due < today
											? 'badge-error badge-soft'
											: due === today
												? 'badge-warning badge-soft'
												: 'badge-ghost'}"
										>{due < today ? 'Overdue' : due === today ? 'Due today' : 'Due'}
										{formatDayLabel(due)}</span
									>
								{/if}
							</a>
						</li>
					{/if}
				{/each}
			</ul>
		</section>
	{/if}
</div>
