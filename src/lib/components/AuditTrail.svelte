<script lang="ts">
	/**
	 * The signing audit trail of a signable note: every signing step, in order,
	 * in plain words (the server writes the summaries, sign-audit.ts). Location
	 * and IP show only to the note's owner. Loads when it mounts.
	 *
	 * Used in the History panel's "Audit trail" tab, and in SignPanel's modal for
	 * HTML pubs.
	 */
	type AuditEvent = {
		action: string;
		summary?: string;
		reason?: string | null;
		createdAt: string | number | null;
		ipAddress: string | null;
		location: string | null;
	};

	let { apiUrl, noteId }: { apiUrl: string; noteId: string } = $props();

	let events = $state<AuditEvent[] | null>(null);
	let isOwner = $state(false);
	let failed = $state(false);

	async function load() {
		failed = false;
		try {
			const res = await fetch(`${apiUrl}/notes/${noteId}/sign/audit`);
			const body = await res.json();
			if (!res.ok) throw new Error();
			// 'request_created' is internal bookkeeping, not signer-facing.
			events = (body.events || []).filter((e: AuditEvent) => e.action !== 'request_created');
			isOwner = !!body.isOwner;
		} catch {
			failed = true;
		}
	}

	function when(ts: string | number): string {
		return new Date(ts).toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: 'numeric',
			minute: '2-digit'
		});
	}
</script>

<div {@attach () => void load()}>
	<p class="mb-2 text-xs text-gray-500">
		Every signing step, in order. Entries can't be changed or deleted.
	</p>
	{#if failed}
		<p class="py-6 text-center text-sm text-gray-400">
			Could not load the audit trail.
			<button type="button" class="underline" onclick={load}>Retry</button>
		</p>
	{:else if !events}
		<p class="py-6 text-center text-sm text-gray-400">Loading…</p>
	{:else if events.length === 0}
		<p class="py-6 text-center text-sm text-gray-400">Nobody has signed yet.</p>
	{:else}
		<ol class="space-y-2">
			{#each events as ev, i (i)}
				<li class="rounded-lg border border-gray-100 px-3 py-2 text-sm">
					<div class="text-gray-900">{ev.summary || ev.action}</div>
					{#if ev.reason}
						<div class="mt-0.5 text-xs text-gray-600">Reason: {ev.reason}</div>
					{/if}
					<div class="mt-0.5 text-[11px] text-gray-400">
						{#if ev.createdAt}{when(ev.createdAt)}{/if}{#if isOwner && ev.location}
							· from {ev.location}{/if}{#if isOwner && ev.ipAddress}
							· IP {ev.ipAddress}{/if}
					</div>
				</li>
			{/each}
		</ol>
	{/if}
</div>
