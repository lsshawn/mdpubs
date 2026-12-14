<script lang="ts">
	/**
	 * The gear button in the note's toolbar, left of print (top right; bottom
	 * left on a phone), for whoever manages the note: open it in the editor,
	 * switch the note's settings, share it, or delete it. Every switch writes a
	 * frontmatter key into the note (see note-settings.ts and the page's actions),
	 * so the markdown stays where the settings actually live.
	 */
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { fade } from 'svelte/transition';
	import { Settings, Pencil, Trash2, UserPlus } from 'lucide-svelte';
	import ShareDialog from '#lib/components/ShareDialog.svelte';
	import { NOTE_SETTINGS, type NoteSetting } from '#lib/helpers/note-settings.js';

	let {
		noteId,
		settings,
		guests,
		known,
		isAuthor = true
	}: {
		noteId: string;
		/** Who the author shared this note with. */
		guests: { email: string; name: string | null }[];
		/** Guests already on the user's other notes, offered while typing. */
		known: { email: string; name: string | null }[];
		/** A company owner/admin who didn't write it gets settings and Share, not Edit/Delete. */
		isAuthor?: boolean;
		/** Which settings are on now, by id. */
		settings: Record<string, boolean>;
	} = $props();

	let open = $state(false);
	/** A switch flipped but not saved yet: shown as already flipped. */
	let pending = $state<Record<string, boolean>>({});
	let confirmDelete = $state(false);
	let sharing = $state(false);
	let message = $state<string | null>(null);
	let button: HTMLButtonElement | undefined = $state();
	let pos = $state('');

	const PANEL_WIDTH = 288;

	// Fixed to the viewport so the toolbar can't clip it, like the print menu:
	// below a button near the top, above one near the bottom.
	function openMenu() {
		if (!button) return;
		const r = button.getBoundingClientRect();
		const width = Math.min(PANEL_WIDTH, window.innerWidth - 24);
		const left = Math.min(Math.max(12, r.right - width), window.innerWidth - width - 12);
		const vertical =
			r.top > window.innerHeight / 2
				? `bottom: ${window.innerHeight - r.top + 8}px`
				: `top: ${r.bottom + 8}px`;
		pos = `${vertical}; left: ${left}px; width: ${width}px`;
		open = true;
	}

	const isOn = (s: NoteSetting) => pending[s.id] ?? settings[s.id] ?? false;

	function closeOnOutside(node: HTMLElement) {
		const onDown = (e: PointerEvent) => {
			if (!node.contains(e.target as Node)) close();
		};
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
		document.addEventListener('pointerdown', onDown);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('pointerdown', onDown);
			document.removeEventListener('keydown', onKey);
		};
	}

	function close() {
		open = false;
		confirmDelete = false;
		message = null;
	}
</script>

<div class="relative print:hidden" data-comments-ignore {@attach closeOnOutside}>
	{#if open}
		<div
			class="fixed z-[70] rounded-box border border-base-300 bg-base-100 p-2 shadow-xl"
			style={pos}
			role="menu"
			aria-label="Note settings"
			transition:fade={{ duration: 100 }}
		>
			{#if isAuthor}
				<a
					href={resolve('/(app)/notes/[id]/edit', { id: noteId })}
					class="flex items-center gap-2 rounded-field px-3 py-2 text-sm font-medium hover:bg-base-200"
					role="menuitem"
				>
					<Pencil size={16} /> Edit
				</a>
			{/if}
			<button
				type="button"
				class="flex w-full cursor-pointer items-center gap-2 rounded-field px-3 py-2 text-left text-sm font-medium hover:bg-base-200"
				role="menuitem"
				onclick={() => {
					close();
					sharing = true;
				}}
			>
				<UserPlus size={16} /> Share
				{#if guests.length}
					<span class="ml-auto badge badge-ghost badge-sm">{guests.length}</span>
				{/if}
			</button>

			<div class="my-1 border-t border-base-200"></div>

			{#each NOTE_SETTINGS as s (s.id)}
				<form
					method="POST"
					action="?/setting"
					use:enhance={() => {
						pending[s.id] = !isOn(s);
						message = null;
						return async ({ result, update }) => {
							if (result.type === 'failure') {
								message = String(result.data?.error ?? 'Could not save the change');
							}
							await update({ reset: false, invalidateAll: true });
							delete pending[s.id];
						};
					}}
				>
					<input type="hidden" name="id" value={s.id} />
					<input type="hidden" name="on" value={String(!isOn(s))} />
					<button
						type="submit"
						role="menuitemcheckbox"
						aria-checked={isOn(s)}
						class="flex w-full cursor-pointer items-center gap-3 rounded-field px-3 py-2 text-left hover:bg-base-200"
					>
						<span class="flex-1">
							<span class="block text-sm font-medium">{s.label}</span>
							<span class="block text-xs text-base-content/60">{s.hint}</span>
						</span>
						<input
							type="checkbox"
							class="toggle toggle-sm toggle-primary pointer-events-none"
							checked={isOn(s)}
							tabindex="-1"
							aria-hidden="true"
						/>
					</button>
				</form>
			{/each}

			{#if isAuthor}
				<div class="my-1 border-t border-base-200"></div>

				<form
					method="POST"
					action="?/delete"
					use:enhance={({ cancel }) => {
						if (!confirmDelete) {
							confirmDelete = true;
							cancel();
							return;
						}
						return async ({ result, update }) => {
							if (result.type === 'failure') {
								message = String(result.data?.error ?? 'Could not delete it');
							}
							await update();
						};
					}}
				>
					<button
						type="submit"
						role="menuitem"
						class="flex w-full cursor-pointer items-center gap-2 rounded-field px-3 py-2 text-left text-sm font-medium text-error hover:bg-error/10"
					>
						<Trash2 size={16} />
						{confirmDelete ? 'Click again to delete' : 'Delete'}
					</button>
				</form>
			{/if}

			{#if message}
				<p class="px-3 pt-1 pb-2 text-xs text-error" role="alert">{message}</p>
			{/if}
			<p class="px-3 pt-1 pb-1 text-xs text-base-content/50">
				Each switch writes a line in the note's frontmatter.
			</p>
		</div>
	{/if}

	{#if sharing}
		<ShareDialog
			{guests}
			{known}
			isPrivate={!!settings.private}
			onclose={() => (sharing = false)}
		/>
	{/if}

	<button
		bind:this={button}
		type="button"
		class="inline-flex h-8 min-w-8 cursor-pointer items-center justify-center rounded-full bg-base-100/85 px-2 text-base-content/70 ring-1 ring-base-content/10 backdrop-blur ring-inset hover:text-base-content"
		aria-label="Note settings"
		aria-haspopup="menu"
		aria-expanded={open}
		onclick={() => (open ? close() : openMenu())}
	>
		<Settings size={16} />
	</button>
</div>
