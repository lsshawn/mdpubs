<script lang="ts">
	/**
	 * The author's "Share" dialog on their note: add guests by email, see who
	 * has access, take it away. Guests read this one note after logging in with
	 * that email. Posts to the note page's addGuest/removeGuest actions.
	 */
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { X, UserPlus } from 'lucide-svelte';

	let {
		guests,
		isPrivate,
		onclose
	}: {
		guests: { email: string; name: string | null }[];
		isPrivate: boolean;
		onclose: () => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let emails = $state('');
	let busy = $state(false);
	let message = $state<string | null>(null);

	function show(node: HTMLDialogElement) {
		node.showModal();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach show}
	class="modal"
	{onclose}
	data-comments-ignore
	aria-labelledby="share-title"
>
	<div class="modal-box max-w-md">
		<div class="mb-3 flex items-center justify-between">
			<h2 id="share-title" class="text-lg font-semibold">Share with guests</h2>
			<button
				type="button"
				class="btn btn-circle btn-ghost btn-sm"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<X size={18} />
			</button>
		</div>

		<form
			method="POST"
			action="?/addGuest"
			class="flex gap-2"
			use:enhance={() => {
				busy = true;
				message = null;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'failure') {
						message = String(result.data?.error ?? 'Could not add them');
						return;
					}
					emails = '';
					await update({ reset: false, invalidateAll: true });
				};
			}}
		>
			<input
				name="emails"
				type="text"
				class="input input-sm flex-1"
				placeholder="Emails, comma separated"
				autocomplete="off"
				bind:value={emails}
			/>
			<button type="submit" class="btn btn-sm btn-primary" disabled={busy || !emails.trim()}>
				{#if busy}<span class="loading loading-xs loading-spinner"></span>{:else}<UserPlus
						size={16}
					/>{/if}
				Invite
			</button>
		</form>
		{#if message}
			<p class="mt-2 text-xs text-error" role="alert">{message}</p>
		{/if}

		<p class="mt-2 text-xs text-base-content/60">
			{#if isPrivate}
				Guests can read this note after logging in with their email. We email them the link. The
				list is saved as <code>mdpubs-guests</code> in the note's frontmatter; readers see the emails
				hashed.
			{:else}
				This note is public, so anyone with the link can read it. Guests keep access if you make it
				private.
			{/if}
		</p>

		<ul class="mt-4 divide-y divide-base-200">
			{#each guests as g (g.email)}
				<li class="flex items-center gap-3 py-2">
					<div class="avatar avatar-placeholder">
						<div class="w-8 rounded-full bg-base-300 text-xs">
							<span>{(g.name || g.email)[0].toUpperCase()}</span>
						</div>
					</div>
					<div class="min-w-0 flex-1">
						<div class="truncate text-sm font-medium">{g.name || g.email}</div>
						{#if g.name}<div class="truncate text-xs text-base-content/60">{g.email}</div>{/if}
					</div>
					<form method="POST" action="?/removeGuest" use:enhance>
						<input type="hidden" name="email" value={g.email} />
						<button type="submit" class="btn btn-ghost btn-xs">Remove</button>
					</form>
				</li>
			{:else}
				<li class="py-2 text-sm text-base-content/60">No guests yet.</li>
			{/each}
		</ul>

		<a href={resolve('/(app)/account/guests')} class="link mt-3 block text-xs link-hover">
			Manage guests across all your notes
		</a>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
