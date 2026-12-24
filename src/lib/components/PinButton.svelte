<script lang="ts">
	/** Pin or unpin a note in your own sidebar. */
	import { invalidateAll } from '$app/navigation';
	import { Pin, PinOff } from 'lucide-svelte';

	let { id, pinned }: { id: string; pinned: boolean } = $props();
	let busy = $state(false);

	async function toggle() {
		busy = true;
		await fetch(`/notes/${id}/pin`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ pinned: !pinned })
		});
		await invalidateAll();
		busy = false;
	}
</script>

<button class="btn btn-ghost btn-sm gap-1.5" onclick={toggle} disabled={busy} aria-pressed={pinned}>
	{#if pinned}<PinOff class="h-4 w-4" /> Unpin{:else}<Pin class="h-4 w-4" /> Pin{/if}
</button>
