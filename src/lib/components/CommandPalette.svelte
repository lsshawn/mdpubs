<script lang="ts">
	/**
	 * Cmd+K / Ctrl+K: jump to a note, switch workspace, or run a common action
	 * from the keyboard, from anywhere in the dashboard.
	 *
	 * A native <dialog>, so focus is trapped and Escape closes it for free. The
	 * list is a listbox driven from the input (aria-activedescendant), the usual
	 * combobox pattern: focus stays in the input while arrows move the highlight.
	 */
	import {
		Building2,
		CornerDownLeft,
		FileText,
		KeyRound,
		Plus,
		Search,
		Trash2,
		User,
		UserPlus,
		Users
	} from 'lucide-svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { withOrg as orgHref, workspaceUrl, type WorkspaceOrg } from '#lib/workspace.js';

	let { orgs, active }: { orgs: WorkspaceOrg[]; active: WorkspaceOrg | null } = $props();

	type Item = {
		id: string;
		group: 'Notes' | 'Actions' | 'Workspaces';
		label: string;
		hint?: string;
		icon: typeof FileText;
		run: () => void;
	};

	let dialog = $state<HTMLDialogElement>();
	let input = $state<HTMLInputElement>();
	let createForm = $state<HTMLFormElement>();
	let query = $state('');
	let highlighted = $state(0);
	let notes = $state<{ publicId: string; title: string; workspace: string }[]>([]);
	let loading = $state(false);

	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | undefined;

	async function search(q: string) {
		controller?.abort();
		controller = new AbortController();
		loading = true;
		try {
			const res = await fetch(`/notes/find?q=${encodeURIComponent(q)}`, {
				signal: controller.signal
			});
			if (res.ok) notes = (await res.json()).notes;
		} catch {
			/* aborted by a newer keystroke, or offline: keep the last results */
		} finally {
			loading = false;
		}
	}

	export function open() {
		query = '';
		highlighted = 0;
		dialog?.showModal();
		input?.focus();
		search('');
	}

	function close() {
		dialog?.close();
	}

	function onInput() {
		highlighted = 0;
		clearTimeout(timer);
		const q = query.trim();
		timer = setTimeout(() => search(q), 120);
	}

	/** `org` must ride in the action URL: `?/create` alone would file the note under Personal. */
	let createAction = $derived(
		active ? `/notes?org=${encodeURIComponent(active.slug)}&/create` : '/notes?/create'
	);

	function withOrg(path: string) {
		return orgHref(path, active);
	}

	function go(href: string) {
		close();
		goto(href);
	}

	let actions = $derived<Item[]>([
		{
			id: 'new',
			group: 'Actions',
			label: `New note in ${active ? active.name : 'Personal'}`,
			icon: Plus,
			run: () => {
				close();
				// A plain POST, not fetch: the action answers with a redirect into
				// the new note's editor, which a full navigation follows.
				createForm?.requestSubmit();
			}
		},
		{
			id: 'notes',
			group: 'Actions',
			label: 'Go to notes',
			icon: FileText,
			run: () => go(withOrg('/notes'))
		},
		{
			id: 'trash',
			group: 'Actions',
			label: 'Go to trash',
			icon: Trash2,
			run: () => go(withOrg('/notes?view=trash'))
		},
		...(active
			? [
					{
						id: 'members',
						group: 'Actions' as const,
						label: `${active.name} members`,
						icon: Users,
						run: () => go(withOrg(`/orgs/${active.id}/members`))
					}
				]
			: []),
		{
			id: 'guests',
			group: 'Actions',
			label: 'Guests',
			icon: UserPlus,
			run: () => go(withOrg('/account/guests'))
		},
		{
			id: 'keys',
			group: 'Actions',
			label: 'API keys',
			icon: KeyRound,
			run: () => go(withOrg('/account'))
		}
	]);

	let workspaces = $derived<Item[]>(
		[null, ...orgs]
			.filter((o) => (o?.id ?? null) !== (active?.id ?? null))
			.map((o) => ({
				id: `ws-${o?.id ?? 'personal'}`,
				group: 'Workspaces' as const,
				label: `Switch to ${o ? o.name : 'Personal'}`,
				icon: o ? Building2 : User,
				run: () => {
					close();
					goto(workspaceUrl(page.url, o), { refreshAll: true });
				}
			}))
	);

	let items = $derived.by<Item[]>(() => {
		const q = query.trim().toLowerCase();
		const match = (i: Item) => !q || i.label.toLowerCase().includes(q);
		// Results from the last keystroke's fetch can still be on screen while the
		// next one runs; drop the ones that no longer match, or Enter could open them.
		const noteItems: Item[] = notes
			.filter((n) => !q || n.title.toLowerCase().includes(q))
			.map((n) => ({
				id: `note-${n.publicId}`,
				group: 'Notes',
				label: n.title,
				hint: n.workspace,
				icon: FileText,
				run: () => go(`/notes/${n.publicId}/edit`)
			}));
		// Notes first when typing (that's usually the point); actions first when empty.
		const rest = [...actions.filter(match), ...workspaces.filter(match)];
		return q ? [...noteItems, ...rest] : [...rest, ...noteItems];
	});

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const n = items.length;
			if (n) highlighted = (highlighted + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
			document
				.getElementById(`cmd-${items[highlighted]?.id}`)
				?.scrollIntoView({ block: 'nearest' });
		} else if (e.key === 'Enter') {
			e.preventDefault();
			items[highlighted]?.run();
		}
	}

	function onWindowKeydown(e: KeyboardEvent) {
		if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey) {
			e.preventDefault();
			if (dialog?.open) close();
			else open();
		}
	}
</script>

<svelte:window onkeydown={onWindowKeydown} />

<form bind:this={createForm} method="POST" action={createAction} class="hidden"></form>

<dialog bind:this={dialog} class="modal modal-top sm:modal-middle" aria-label="Command menu">
	<div class="modal-box mx-auto mt-16 w-full max-w-xl p-0 sm:mt-0">
		<label class="flex items-center gap-2 border-b border-base-300 px-4">
			<Search class="h-4 w-4 opacity-50" />
			<input
				bind:this={input}
				bind:value={query}
				oninput={onInput}
				onkeydown={onKeydown}
				class="h-12 grow bg-transparent text-sm outline-none"
				placeholder="Search notes or type a command"
				role="combobox"
				aria-expanded="true"
				aria-controls="cmd-list"
				aria-activedescendant={items[highlighted] ? `cmd-${items[highlighted].id}` : undefined}
				autocomplete="off"
			/>
			{#if loading}<span class="loading loading-spinner loading-xs opacity-50"></span>{/if}
			<kbd class="kbd kbd-xs">Esc</kbd>
		</label>

		<ul id="cmd-list" role="listbox" class="max-h-80 overflow-y-auto p-1.5" aria-label="Results">
			{#each items as item, i (item.id)}
				{#if i === 0 || items[i - 1].group !== item.group}
					<li role="presentation" class="px-2 pt-2 pb-1 text-xs font-medium text-base-content/50">
						{item.group}
					</li>
				{/if}
				<li
					id="cmd-{item.id}"
					role="option"
					aria-selected={i === highlighted}
					class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm {i ===
					highlighted
						? 'bg-base-200'
						: ''}"
					onmousemove={() => (highlighted = i)}
					onclick={() => item.run()}
					onkeydown={() => {}}
				>
					<item.icon class="h-4 w-4 flex-shrink-0 opacity-60" />
					<span class="flex-1 truncate">{item.label}</span>
					{#if item.hint}<span class="truncate text-xs text-base-content/45">{item.hint}</span>{/if}
					{#if i === highlighted}<CornerDownLeft class="h-3.5 w-3.5 opacity-40" />{/if}
				</li>
			{:else}
				<li class="px-2 py-6 text-center text-sm text-base-content/50">
					Nothing matches “{query}”.
				</li>
			{/each}
		</ul>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>
