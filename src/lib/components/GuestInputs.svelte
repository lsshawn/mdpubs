<script lang="ts" module>
	export type GuestDraft = { name: string; email: string };
	export const blankGuest = (): GuestDraft => ({ name: '', email: '' });
</script>

<script lang="ts">
	/**
	 * Name + email rows for inviting guests, with "Add another person" and an
	 * "Email them" checkbox. Posts `name`, `email` (paired by position) and
	 * `notify`. Pasting several emails into one row splits them into rows.
	 * Typing in either field suggests guests already on the user's notes.
	 */
	import Icon from '@iconify/svelte';
	import { fly } from 'svelte/transition';

	let {
		rows = $bindable([blankGuest()]),
		notify = $bindable(true),
		size = 'sm',
		suggestions = []
	}: {
		rows?: GuestDraft[];
		notify?: boolean;
		size?: 'sm' | 'md';
		suggestions?: { email: string; name: string | null }[];
	} = $props();

	// Which row's dropdown is open, and the highlighted suggestion in it.
	let active = $state<number | null>(null);
	let cursor = $state(0);
	let field = $state<'name' | 'email'>('email');

	function matchesFor(i: number) {
		const row = rows[i];
		const q = (row?.[field] ?? '').trim().toLowerCase();
		if (!q) return [];
		const taken = new Set(rows.map((r, j) => (j === i ? '' : r.email.trim().toLowerCase())));
		return suggestions
			.filter(
				(s) =>
					!taken.has(s.email) &&
					s.email !== row.email.trim().toLowerCase() &&
					(s.email.includes(q) || s.name?.toLowerCase().includes(q))
			)
			.slice(0, 6);
	}
	let matches = $derived(active === null ? [] : matchesFor(active));

	function pick(i: number, s: { email: string; name: string | null }) {
		rows[i] = { name: s.name ?? rows[i].name, email: s.email };
		active = null;
	}

	function onkeydown(e: KeyboardEvent, i: number) {
		if (active !== i || !matches.length) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			cursor = (cursor + step + matches.length) % matches.length;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			pick(i, matches[cursor]);
		} else if (e.key === 'Escape') {
			e.stopPropagation();
			active = null;
		}
	}

	const typing = (i: number, f: 'name' | 'email') => () => {
		active = i;
		field = f;
		cursor = 0;
	};

	const input = $derived(size === 'sm' ? 'input input-sm' : 'input');

	function onpaste(e: ClipboardEvent, i: number) {
		const text = e.clipboardData?.getData('text') ?? '';
		const parts = text
			.split(/[,;\n]+/)
			.flatMap((p) => (p.includes('<') ? [p] : p.split(/\s+/)))
			.map((p) => p.trim())
			.filter(Boolean);
		if (parts.length < 2) return;
		e.preventDefault();
		const pasted = parts.map((p) => {
			const m = p.match(/^(.*?)\s*<([^<>]+)>$/);
			return m ? { name: m[1].replace(/["']/g, '').trim(), email: m[2] } : { name: '', email: p };
		});
		if (!pasted[0].name) pasted[0].name = rows[i].name;
		rows = rows.toSpliced(i, 1, ...pasted);
	}

	function remove(i: number) {
		rows = rows.length > 1 ? rows.filter((_, j) => j !== i) : [blankGuest()];
	}
</script>

<div class="flex flex-col gap-2">
	{#each rows as row, i (i)}
		<div class="relative flex items-center gap-2">
			<input
				name="name"
				type="text"
				class="{input} w-2/5 min-w-0"
				placeholder="Name (optional)"
				autocomplete="off"
				aria-label="Guest {i + 1} name"
				bind:value={row.name}
				oninput={typing(i, 'name')}
				onkeydown={(e) => onkeydown(e, i)}
				onblur={() => (active = null)}
			/>
			<input
				name="email"
				type="text"
				inputmode="email"
				class="{input} min-w-0 flex-1"
				placeholder="Email"
				autocomplete="off"
				aria-label="Guest {i + 1} email"
				bind:value={row.email}
				onpaste={(e) => onpaste(e, i)}
				oninput={typing(i, 'email')}
				onkeydown={(e) => onkeydown(e, i)}
				onblur={() => (active = null)}
			/>
			{#if rows.length > 1}
				<button
					type="button"
					class="btn btn-square btn-ghost btn-xs"
					aria-label="Remove guest {i + 1}"
					onclick={() => remove(i)}
				>
					<Icon icon="ph:x" class="h-3.5 w-3.5" />
				</button>
			{/if}
			{#if active === i && matches.length}
				<div
					class="absolute top-full right-0 left-0 z-10 mt-1.5 overflow-hidden rounded-box border border-base-content/20 bg-base-100 shadow-2xl ring-1 ring-base-content/5"
					transition:fly={{ y: -6, duration: 140 }}
				>
					<p
						class="border-b border-base-content/10 bg-base-200/70 px-3 py-1.5 text-[0.6875rem] font-semibold tracking-wide text-base-content/60 uppercase"
					>
						Already your guests
					</p>
					<ul class="max-h-60 overflow-y-auto p-1" role="listbox" aria-label="Existing guests">
						{#each matches as m, k (m.email)}
							<li role="option" aria-selected={k === cursor}>
								<button
									type="button"
									class="flex w-full items-center gap-2.5 rounded-field px-2 py-1.5 text-left transition-colors duration-100 {k ===
									cursor
										? 'bg-primary/15'
										: 'hover:bg-primary/10'}"
									onmousedown={(e) => {
										e.preventDefault();
										pick(i, m);
									}}
								>
									<span
										class="grid h-7 w-7 flex-none place-items-center rounded-full bg-base-300 text-xs font-semibold uppercase"
										aria-hidden="true">{(m.name || m.email)[0]}</span
									>
									<span class="flex min-w-0 flex-col">
										<span class="truncate text-sm">{m.name || m.email}</span>
										{#if m.name}<span class="truncate text-xs text-base-content/60">{m.email}</span
											>{/if}
									</span>
								</button>
							</li>
						{/each}
					</ul>
					<p
						class="border-t border-base-content/10 bg-base-200/70 px-3 py-1 text-[0.6875rem] text-base-content/55"
					>
						↑↓ to move · Enter to pick · Esc to close
					</p>
				</div>
			{/if}
		</div>
	{/each}
	<div class="flex flex-wrap items-center justify-between gap-2">
		<button
			type="button"
			class="btn btn-ghost btn-xs"
			onclick={() => (rows = [...rows, blankGuest()])}
		>
			<Icon icon="ph:plus" class="h-3.5 w-3.5" /> Add another person
		</button>
		<label class="flex cursor-pointer items-center gap-2 text-sm">
			<input type="checkbox" class="checkbox checkbox-sm" bind:checked={notify} />
			Email them a link
		</label>
		{#if notify}<input type="hidden" name="notify" value="1" />{/if}
	</div>
</div>
