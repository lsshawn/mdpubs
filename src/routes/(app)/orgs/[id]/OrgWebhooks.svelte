<!--
	A company's webhooks on its settings page: list, add (the secret shows once),
	ping and remove. Talks to /api/orgs/[slug]/webhooks with the session.
-->
<script lang="ts">
	import CopyableText from '#lib/components/CopyableText.svelte';
	import type { HookDto } from '#lib/helpers/webhook.js';

	let { slug, initial, events }: { slug: string; initial: HookDto[]; events: string[] } = $props();

	let hooks = $state<HookDto[]>([...initial]);
	let url = $state('');
	let tag = $state('');
	let allEvents = $state(true);
	let picked = $state<string[]>([]);
	let saving = $state(false);
	let error = $state('');
	let created = $state<{ url: string; secret: string } | null>(null);
	let busy = $state<string | null>(null);
	let pingResult = $state<Record<string, string>>({});

	const base = $derived(`/api/orgs/${encodeURIComponent(slug)}/webhooks`);
	const when = (ms: number) =>
		new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

	async function add(e: SubmitEvent) {
		e.preventDefault();
		if (saving) return;
		error = '';
		if (!allEvents && !picked.length) {
			error = 'Pick at least one event, or tick All events.';
			return;
		}
		saving = true;
		try {
			const res = await fetch(base, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					url: url.trim(),
					events: allEvents ? [] : picked,
					tag: tag.trim() || undefined
				})
			});
			const r = await res.json();
			if (!res.ok) {
				error = r.error ?? 'Could not add the webhook.';
				return;
			}
			const { secret, ...hook } = r;
			hooks = [...hooks, hook];
			created = { url: hook.url, secret };
			url = '';
			tag = '';
			allEvents = true;
			picked = [];
		} finally {
			saving = false;
		}
	}

	async function ping(id: string) {
		busy = id;
		try {
			const res = await fetch(`${base}/${id}/ping`, { method: 'POST' });
			const r = await res.json();
			pingResult[id] = r.ok
				? `Answered ${r.status}`
				: `Failed: ${r.status ?? ''} ${r.error ?? ''}`.trim();
			hooks = hooks.map((h) =>
				h.id === id ? { ...h, lastStatus: r.status, lastError: r.error, lastAt: Date.now() } : h
			);
		} finally {
			busy = null;
		}
	}

	async function remove(id: string) {
		if (!confirm('Remove this webhook? mdpubs stops calling it at once.')) return;
		busy = id;
		try {
			const res = await fetch(`${base}/${id}`, { method: 'DELETE' });
			if (res.ok) hooks = hooks.filter((h) => h.id !== id);
		} finally {
			busy = null;
		}
	}
</script>

<p class="mb-4 text-sm text-base-content/70">
	mdpubs calls these addresses when someone comments, replies, resolves a thread, updates a document
	or finishes signing on this account's documents. Each call is signed with the webhook's secret.
</p>

{#if created}
	<div
		class="mb-4 rounded-lg border border-success/40 bg-success/10 p-4"
		data-testid="webhook-secret"
	>
		<p class="text-sm font-medium">Webhook added. Copy its secret now: it won't be shown again.</p>
		<div class="mt-2 flex items-center gap-2">
			<code class="flex-1 rounded bg-base-100 px-2 py-1 font-mono text-sm break-all"
				>{created.secret}</code
			>
			<CopyableText text={created.secret} />
		</div>
		<p class="mt-2 text-xs text-base-content/60">
			Your receiver checks the <code>x-mdpubs-signature</code> header with it.
		</p>
		<button class="btn mt-2 btn-ghost btn-xs" onclick={() => (created = null)}>Done</button>
	</div>
{/if}

{#if hooks.length}
	<ul class="mb-6 divide-y divide-base-300 rounded-lg border border-base-300">
		{#each hooks as h (h.id)}
			<li class="p-4" data-testid="webhook-row">
				<div class="flex flex-wrap items-start gap-2">
					<div class="min-w-0 flex-1">
						<p class="font-mono text-sm break-all">{h.url}</p>
						<p class="mt-1 text-xs text-base-content/60">
							{h.events.includes('*') ? 'All events' : h.events.join(', ')}
							{#if h.tag}· only notes tagged <code>{h.tag}</code>{/if}
						</p>
						<p class="mt-1 text-xs">
							{#if !h.lastAt}
								<span class="text-base-content/50">Not called yet</span>
							{:else if h.lastStatus && h.lastStatus < 300}
								<span class="text-success">Last call {when(h.lastAt)}: {h.lastStatus}</span>
							{:else}
								<span class="text-error"
									>Last call {when(h.lastAt)} failed: {h.lastStatus ?? ''}
									{h.lastError ?? ''}</span
								>
							{/if}
							{#if pingResult[h.id]}<span class="ml-2 text-base-content/60"
									>Ping: {pingResult[h.id]}</span
								>{/if}
						</p>
					</div>
					<button class="btn btn-sm" disabled={busy === h.id} onclick={() => ping(h.id)}>
						{#if busy === h.id}<span class="loading loading-xs loading-spinner"></span>{/if}
						Ping
					</button>
					<button
						class="btn btn-ghost btn-sm text-error"
						disabled={busy === h.id}
						onclick={() => remove(h.id)}>Remove</button
					>
				</div>
			</li>
		{/each}
	</ul>
{/if}

<form class="space-y-3" onsubmit={add}>
	<div>
		<label class="text-sm font-medium" for="webhook-url">URL</label>
		<input
			id="webhook-url"
			type="url"
			required
			bind:value={url}
			placeholder="https://example.com/mdpubs-hook"
			class="input-bordered input w-full font-mono"
		/>
	</div>
	<div>
		<label class="text-sm font-medium" for="webhook-tag">Only notes tagged (optional)</label>
		<input
			id="webhook-tag"
			type="text"
			bind:value={tag}
			placeholder="client-reports"
			class="input-bordered input w-full font-mono"
		/>
	</div>
	<fieldset>
		<legend class="text-sm font-medium">Events</legend>
		<label class="mt-1 flex items-center gap-2 text-sm">
			<input type="checkbox" class="checkbox checkbox-sm" bind:checked={allEvents} />
			All events
		</label>
		{#if !allEvents}
			<div class="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
				{#each events as ev (ev)}
					<label class="flex items-center gap-2 font-mono text-sm">
						<input type="checkbox" class="checkbox checkbox-sm" value={ev} bind:group={picked} />
						{ev}
					</label>
				{/each}
			</div>
		{/if}
	</fieldset>
	{#if error}<p class="text-sm text-error">{error}</p>{/if}
	<button class="btn btn-primary" disabled={saving}>
		{#if saving}<span class="loading loading-spinner"></span>{/if}
		Add webhook
	</button>
</form>
