<script lang="ts">
	/**
	 * A dialog to pick pages, then add or remove guests on them. Used for the
	 * invite form (with name + email rows), the bulk bar and one guest's page.
	 */
	import { enhance } from '$app/forms';
	import Icon from '@iconify/svelte';
	import GuestInputs, { blankGuest } from '#lib/components/GuestInputs.svelte';

	type Page = { publicId: string; title: string; isPrivate: boolean | null };

	let {
		heading,
		action,
		submitLabel,
		pages,
		emails = [],
		askEmails = false,
		suggestions = [],
		danger = false,
		onclose
	}: {
		heading: string;
		action: '?/add' | '?/remove';
		submitLabel: string;
		pages: Page[];
		/** Guests this applies to. Empty with askEmails: typed into the form. */
		emails?: string[];
		askEmails?: boolean;
		/** Existing guests, offered while typing a name or email. */
		suggestions?: { email: string; name: string | null }[];
		danger?: boolean;
		onclose: () => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let query = $state('');
	let picked = $state<string[]>([]);
	let rows = $state([blankGuest()]);
	let notify = $state(true);
	let typed = $derived(rows.some((r) => r.email.trim()));
	let busy = $state(false);
	let message = $state<string | null>(null);

	let shown = $derived(
		query.trim()
			? pages.filter((p) => (p.title || 'Untitled').toLowerCase().includes(query.toLowerCase()))
			: pages
	);
	let allShownPicked = $derived(
		shown.length > 0 && shown.every((p) => picked.includes(p.publicId))
	);

	function toggleAll() {
		const ids = shown.map((p) => p.publicId);
		picked = allShownPicked
			? picked.filter((id) => !ids.includes(id))
			: [...new Set([...picked, ...ids])];
	}

	function show(node: HTMLDialogElement) {
		node.showModal();
	}
</script>

<dialog bind:this={dialog} {@attach show} class="modal" {onclose} aria-labelledby="picker-title">
	<form
		method="POST"
		{action}
		class="modal-box flex max-h-[80vh] max-w-lg flex-col"
		use:enhance={() => {
			busy = true;
			message = null;
			return async ({ result, update }) => {
				busy = false;
				if (result.type === 'failure') {
					message = String(result.data?.error ?? 'That did not work');
					return;
				}
				await update({ reset: false, invalidateAll: true });
				dialog?.close();
			};
		}}
	>
		<div class="mb-3 flex items-center justify-between">
			<h2 id="picker-title" class="text-lg font-semibold">{heading}</h2>
			<button
				type="button"
				class="btn btn-circle btn-ghost btn-sm"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<Icon icon="ph:x" class="h-4 w-4" />
			</button>
		</div>

		{#if askEmails}
			<div class="mb-3">
				<span class="mb-1 block text-sm font-medium">Guests</span>
				<GuestInputs bind:rows bind:notify {suggestions} />
			</div>
		{/if}
		{#each emails as e (e)}
			<input type="hidden" name="emails" value={e} />
		{/each}

		<div class="mb-2 flex items-center gap-2">
			<label class="input input-sm flex-1">
				<Icon icon="ph:magnifying-glass" class="h-4 w-4 opacity-60" />
				<input type="search" placeholder="Find a page" bind:value={query} />
			</label>
			<button type="button" class="btn btn-ghost btn-sm" onclick={toggleAll}>
				{allShownPicked ? 'Clear' : 'All'}
			</button>
		</div>

		<ul class="-mx-2 min-h-0 flex-1 overflow-y-auto">
			{#each shown as p (p.publicId)}
				<li>
					<label
						class="flex cursor-pointer items-center gap-3 rounded-field px-2 py-1.5 hover:bg-base-200"
					>
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							name="notes"
							value={p.publicId}
							bind:group={picked}
						/>
						<span class="flex-1 truncate text-sm">{p.title || 'Untitled'}</span>
						{#if p.isPrivate}
							<Icon icon="ph:lock-simple" class="h-3.5 w-3.5 opacity-50" aria-label="Private" />
						{/if}
					</label>
				</li>
			{:else}
				<li class="px-2 py-4 text-sm text-base-content/60">No pages match.</li>
			{/each}
		</ul>

		{#if action === '?/add' && !askEmails}
			<label class="mt-3 flex cursor-pointer items-center gap-2 text-sm">
				<input type="checkbox" class="checkbox checkbox-sm" bind:checked={notify} />
				Email them a link
			</label>
			{#if notify}<input type="hidden" name="notify" value="1" />{/if}
		{/if}

		{#if message}
			<p class="mt-2 text-xs text-error" role="alert">{message}</p>
		{/if}

		<div class="modal-action mt-3">
			<button type="button" class="btn btn-ghost" onclick={() => dialog?.close()}>Cancel</button>
			<button
				type="submit"
				class="btn {danger ? 'btn-error' : 'btn-primary'}"
				disabled={busy || !picked.length || (askEmails && !typed)}
			>
				{#if busy}<span class="loading loading-xs loading-spinner"></span>{/if}
				{submitLabel}{picked.length ? ` (${picked.length})` : ''}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
