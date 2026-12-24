<script lang="ts">
	import 'katex/dist/katex.min.css';
	import { enhance } from '$app/forms';
	// SvelteKit no longer exports `SubmitFunction` by name; derive it from
	// `enhance`'s own signature so it tracks whatever the installed version uses.
	type SubmitFunction = NonNullable<Parameters<typeof enhance>[1]>;
	import { resolve } from '$app/paths';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { formatDate } from '#lib/helpers/index.js';
	import { SvelteSet } from 'svelte/reactivity';
	import { tick } from 'svelte';
	import {
		ArchiveRestore,
		ArrowDownUp,
		ArrowLeft,
		Check,
		ChevronLeft,
		ChevronRight,
		Copy,
		ExternalLink,
		FileText,
		FolderInput,
		Globe,
		ListFilter,
		Lock,
		MoreHorizontal,
		Pencil,
		PenLine,
		Plus,
		Search,
		Signature,
		Tag,
		Trash2,
		X,
		FileSpreadsheet as Sheet,
		Kanban,
		ClipboardList
	} from 'lucide-svelte';

	let { data } = $props();

	type Note = (typeof data.notes)[number];

	// ---------------------------------------------------------------- URL state
	//
	// Search, filter, sort and page all live in the URL, so a copied link reopens
	// the same view and the server does the filtering (the list is paginated: a
	// client-side filter would only ever see the current 20 rows).

	const SORT_LABELS = {
		updated: 'Last updated',
		created: 'Recently created',
		title: 'Title A to Z'
	} as const;

	const VIS_LABELS = { all: 'All', public: 'Public', private: 'Private' } as const;

	/**
	 * Navigate to this page with some params changed. `page` is dropped unless
	 * set: a narrower or re-sorted list almost never has the page you were on.
	 *
	 * `reset: false` keeps focus in the search box while results follow typing,
	 * and `replace` keeps the back button pointing at where the user came from
	 * instead of at every query they typed through.
	 */
	function setParams(changes: Record<string, string | null>, replace = false) {
		const url = new URL(page.url.href);
		if (!('page' in changes)) url.searchParams.delete('page');
		for (const [key, value] of Object.entries(changes)) {
			if (value) url.searchParams.set(key, value);
			else url.searchParams.delete(key);
		}
		return goto(url, { reset: false, replace });
	}

	function pageHref(p: number) {
		const url = new URL(page.url.href);
		if (p > 1) url.searchParams.set('page', String(p));
		else url.searchParams.delete('page');
		return url.pathname + url.search;
	}

	/**
	 * `?/create` alone would replace the whole query string, dropping `org`, so
	 * a note started in a company view was filed under Personal. Keep `org` on
	 * the action URL; the action reads it from there.
	 */
	let createAction = $derived(act('create'));

	/**
	 * A form action URL that keeps this view's query. SvelteKit 3 navigates to
	 * where a submission lands, and a bare `?/move` lands on `/notes` with the
	 * query gone: a move made in a company view or the trash reloaded Personal.
	 * `page` is dropped, since an action can empty the last page.
	 */
	function act(name: string) {
		const query = [...page.url.searchParams]
			.filter(([key]) => key !== 'page')
			.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
			.join('&');
		return `?${query ? `${query}&` : ''}/${name}`;
	}

	let searchInput = $state(page.url.searchParams.get('q') ?? '');
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	let searchEl = $state<HTMLInputElement>();

	function onSearchInput() {
		clearTimeout(searchTimer);
		const value = searchInput.trim();
		searchTimer = setTimeout(() => {
			searchTimer = undefined;
			setParams({ q: value || null }, true);
		}, 250);
	}

	function clearSearch() {
		clearTimeout(searchTimer);
		searchTimer = undefined;
		searchInput = '';
		setParams({ q: null }, true);
	}

	function clearFilters() {
		clearTimeout(searchTimer);
		searchTimer = undefined;
		searchInput = '';
		setParams({ q: null, vis: null, tag: null, signing: null });
	}

	let filtered = $derived(
		!!data.query || data.visibility !== 'all' || !!data.tag || !!data.signing
	);

	const SIGNING_LABELS = { waiting: 'Waiting for signatures', signed: 'Fully signed' } as const;

	/** How many of the Filter menu's options are on, for the button's count. */
	let activeFilterCount = $derived((data.tag ? 1 : 0) + (data.signing ? 1 : 0));

	/** The same workspace's list, or its trash. */
	function viewHref(trash: boolean) {
		const url = new URL(page.url.origin + '/notes');
		if (data.activeOrg) url.searchParams.set('org', data.activeOrg.slug);
		if (trash) url.searchParams.set('view', 'trash');
		return url.pathname + url.search;
	}

	/** `/` jumps to search, as in most list views. */
	function onKeydown(e: KeyboardEvent) {
		if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
		const t = e.target as HTMLElement | null;
		if (t?.closest('input, textarea, select, [contenteditable="true"], dialog[open]')) return;
		e.preventDefault();
		searchEl?.focus();
	}

	// ---------------------------------------------------------------- selection

	/** Keyed by publicId, which is what the bulk actions submit. */
	const selectedIds = new SvelteSet<string>();
	// Derived from the rows on screen, so a selection can't outlive its notes.
	let selected = $derived(data.notes.filter((n) => selectedIds.has(n.publicId)));
	let allSelected = $derived(data.notes.length > 0 && selected.length === data.notes.length);
	let someSelected = $derived(selected.length > 0 && !allSelected);

	function toggleOne(publicId: string) {
		if (selectedIds.has(publicId)) selectedIds.delete(publicId);
		else selectedIds.add(publicId);
	}

	function toggleAll() {
		const wasAll = allSelected;
		selectedIds.clear();
		if (!wasAll) for (const n of data.notes) selectedIds.add(n.publicId);
	}

	afterNavigate(() => {
		selectedIds.clear();
		// Keep the box in step with a back/forward navigation, but don't fight
		// the user mid-debounce, when the box is meant to be ahead of the URL.
		const q = page.url.searchParams.get('q') ?? '';
		if (searchTimer === undefined && searchInput.trim() !== q) searchInput = q;
	});

	// ---------------------------------------------------------------- toast

	let toast = $state<{ message: string; type: 'success' | 'error' } | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	function showToast(message: string, type: 'success' | 'error') {
		clearTimeout(toastTimer);
		toast = { message, type };
		toastTimer = setTimeout(() => (toast = null), 3000);
	}

	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

	// ---------------------------------------------------------------- permissions

	/** Only the author edits; anyone else who can see a note opens it read-only. */
	const canEdit = (note: Note) => note.userId === data.user.id;
	/** Mirrors canReopenSigning: the author, or an owner/admin of the org being viewed. */
	const canReopen = (note: Note) => canEdit(note) || data.managesActiveOrg;

	// ---------------------------------------------------------------- row menu

	function closeMenu(e: Event) {
		(e.currentTarget as HTMLElement).closest<HTMLElement>('[popover]')?.hidePopover();
	}

	async function copyLink(note: Note) {
		const href = new URL(`/${note.publicId}`, page.url.origin).href;
		try {
			await navigator.clipboard.writeText(href);
			showToast('Link copied.', 'success');
		} catch {
			showToast(`Couldn't copy. The link is ${href}`, 'error');
		}
	}

	// ---------------------------------------------------------------- actions
	//
	// Every action awaits the reload before closing its modal. The old version
	// hid moved rows optimistically, which also hid notes the server skipped.

	let creating = $state(false);
	/** Success redirects into the editor, which `enhance` applies itself. */
	const handleCreate: SubmitFunction = () => {
		creating = true;
		return async ({ result, update }) => {
			if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			await update();
			creating = false;
		};
	};

	let noteToDelete = $state<Note | null>(null);
	let deleteModal = $state<HTMLDialogElement>();
	let deleting = $state(false);
	let hardDeleteArmed = $state(false);

	function openDelete(note: Note) {
		noteToDelete = note;
		hardDeleteArmed = false;
		deleteModal?.showModal();
	}

	const handleDelete =
		(hard: boolean): SubmitFunction =>
		() => {
			deleting = true;
			hardDeleteArmed = false;
			return async ({ result, update }) => {
				if (result.type === 'success' && result.data?.success) {
					showToast(hard ? 'Note permanently deleted.' : 'Moved to the trash.', 'success');
					await update();
					deleteModal?.close();
				} else if (result.type === 'failure' && result.data?.message) {
					showToast(result.data.message as string, 'error');
				}
				deleting = false;
			};
		};

	let noteToMove = $state<Note | null>(null);
	let moveModal = $state<HTMLDialogElement>();
	let moveTargetOrgId = $state('');
	let moving = $state(false);

	function openMove(note: Note) {
		noteToMove = note;
		moveTargetOrgId = note.orgId ?? '';
		moveModal?.showModal();
	}

	const handleMove: SubmitFunction = () => {
		moving = true;
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.success) {
				showToast(
					result.data.moved ? 'Note moved.' : 'Note is already in that workspace.',
					'success'
				);
				await update();
				moveModal?.close();
			} else if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			moving = false;
		};
	};

	let bulkMoveModal = $state<HTMLDialogElement>();
	let bulkMoveTargetOrgId = $state('');
	let bulkMoving = $state(false);
	// Personal is only a valid bulk destination if every selected note is ours.
	let canBulkMovePersonal = $derived(selected.every((n) => n.userId === data.user.id));

	function openBulkMove() {
		const other = data.orgs.find((o) => o.id !== data.activeOrg?.id);
		bulkMoveTargetOrgId = data.activeOrg && canBulkMovePersonal ? '' : (other?.id ?? '');
		bulkMoveModal?.showModal();
	}

	const handleBulkMove: SubmitFunction = () => {
		bulkMoving = true;
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.success) {
				const moved = Number(result.data.moved ?? 0);
				const skipped = Number(result.data.skipped ?? 0);
				showToast(
					skipped > 0
						? `Moved ${plural(moved, 'note')}. Skipped ${skipped} you can't move.`
						: `Moved ${plural(moved, 'note')}.`,
					'success'
				);
				await update();
				selectedIds.clear();
				bulkMoveModal?.close();
			} else if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			bulkMoving = false;
		};
	};

	let bulkDeleteModal = $state<HTMLDialogElement>();
	let bulkDeleting = $state(false);
	let bulkHardDeleteArmed = $state(false);

	const handleBulkDelete: SubmitFunction = () => {
		bulkDeleting = true;
		bulkHardDeleteArmed = false;
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.success) {
				const deleted = Number(result.data.deleted ?? 0);
				// Deleting is author-only, so skipping a colleague's note is expected.
				const skipped = Number(result.data.failed ?? 0);
				const verb = result.data.hard ? 'Permanently deleted' : 'Moved to the trash:';
				showToast(
					skipped > 0
						? `${verb} ${plural(deleted, 'note')}. Skipped ${skipped} you don't own.`
						: `${verb} ${plural(deleted, 'note')}.`,
					'success'
				);
				await update();
				selectedIds.clear();
				bulkDeleteModal?.close();
			} else if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			bulkDeleting = false;
		};
	};

	/**
	 * Reopen signing. `signerIndex === null` means everyone, which also unlocks
	 * the note for editing. The modal spells that out: it's the difference
	 * between fixing one bad signature and voiding a fully signed agreement.
	 */
	let reopenTarget = $state<{ note: Note; signerIndex: number | null; signerName: string } | null>(
		null
	);
	let reopenModal = $state<HTMLDialogElement>();
	let reopenReason = $state('');
	let reopening = $state(false);

	function openReopen(note: Note, sig: { signerIndex: number; signerName: string } | null) {
		reopenTarget = sig
			? { note, signerIndex: sig.signerIndex, signerName: sig.signerName }
			: { note, signerIndex: null, signerName: 'all parties' };
		reopenReason = '';
		reopenModal?.showModal();
	}

	const handleReopen: SubmitFunction = () => {
		reopening = true;
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.success) {
				const n = result.data.reopened as number;
				showToast(
					result.data.all
						? `Signing reopened. ${plural(n, 'signature')} voided, and the note is editable again.`
						: 'Signature voided. That signer can sign again.',
					'success'
				);
				await update();
				reopenModal?.close();
			} else if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			reopening = false;
		};
	};

	// ---------------------------------------------------------------- trash
	//
	// One hidden form does every restore (a row's menu or the bulk bar): menu
	// items are buttons, and a <form> inside a DaisyUI menu breaks its styling.

	let restoreForm = $state<HTMLFormElement>();
	let restoreIds = $state<string[]>([]);
	let restoring = $state(false);

	async function restore(ids: string[]) {
		restoreIds = ids;
		await tick();
		restoreForm?.requestSubmit();
	}

	const handleRestore: SubmitFunction = () => {
		restoring = true;
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.success) {
				const n = Number(result.data.restored ?? 0);
				const over = Number(result.data.overLimit ?? 0);
				showToast(
					over > 0
						? `Restored ${plural(n, 'note')}. ${over} didn't fit in the free plan.`
						: `Restored ${plural(n, 'note')}.`,
					'success'
				);
				await update();
				selectedIds.clear();
			} else if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			restoring = false;
		};
	};

	let emptyTrashArmed = $state(false);
	let emptyingTrash = $state(false);
	let emptyTrashAction = $derived(act('emptyTrash'));
	const handleEmptyTrash: SubmitFunction = () => {
		emptyingTrash = true;
		emptyTrashArmed = false;
		return async ({ result, update }) => {
			if (result.type === 'success' && result.data?.success) {
				showToast(
					`Permanently deleted ${plural(Number(result.data.purged ?? 0), 'note')}.`,
					'success'
				);
				await update();
			} else if (result.type === 'failure' && result.data?.message) {
				showToast(result.data.message as string, 'error');
			}
			emptyingTrash = false;
		};
	};

	/** "1 of 3 signed", or the bare count for a note that no longer asks for signers. */
	function signingBadge(note: Note) {
		const signed = note.signatures.length;
		const need = note.signersNeeded;
		if (need > 0) {
			return { text: `${Math.min(signed, need)} of ${need} signed`, done: signed >= need };
		}
		return signed > 0 ? { text: `${signed} signed`, done: true } : null;
	}

	let from = $derived((data.currentPage - 1) * data.pageSize + 1);
	let to = $derived(from + data.notes.length - 1);
</script>

<svelte:window onkeydown={onKeydown} />

<div class="mx-auto max-w-6xl text-base-content">
	<!-- Page header -->
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div class="min-w-0">
			{#if data.trash}
				<a
					href={viewHref(false)}
					class="mb-1 inline-flex items-center gap-1 text-xs text-base-content/60 hover:text-base-content"
				>
					<ArrowLeft class="h-3.5 w-3.5" /> Back to notes
				</a>
			{/if}
			<h1 class="truncate text-2xl font-semibold tracking-tight">
				{data.trash ? 'Trash' : data.activeOrg ? data.activeOrg.name : 'My notes'}
			</h1>
			<p class="mt-1 text-sm text-base-content/60">
				{#if data.trash}
					Notes you deleted from {data.activeOrg ? data.activeOrg.name : 'Personal'}. Restore them,
					or delete them for good.
				{:else if data.activeOrg}
					The company's shared library: every note filed under
					<code class="rounded bg-base-200 px-1 text-xs">{data.activeOrg.slug}</code>.
				{:else}
					Your personal notes. Notes filed under a company live in that company's workspace.
				{/if}
			</p>
		</div>
		<!--
			Creates the note server-side then redirects into the editor, so the editor
			always opens against a real note (it needs an id for autosave, preview and
			uploads).
		-->
		{#if data.trash}
			{#if data.trashCount > 0}
				<form method="POST" action={emptyTrashAction} use:enhance={handleEmptyTrash}>
					{#if emptyTrashArmed}
						<button type="submit" class="btn btn-error btn-sm" disabled={emptyingTrash}>
							{#if emptyingTrash}<span class="loading loading-spinner loading-xs"></span>{/if}
							Click again to delete {data.trashCount} for good
						</button>
					{:else}
						<button
							type="button"
							class="btn btn-outline btn-sm gap-1.5 text-error"
							onclick={() => (emptyTrashArmed = true)}
						>
							<Trash2 class="h-4 w-4" /> Empty trash
						</button>
					{/if}
				</form>
			{/if}
		{:else}
			<form method="POST" action={createAction} use:enhance={handleCreate} class="flex gap-2">
				<!-- A sheet is a note too: markdown tables with formulas (src/lib/sheet). -->
				<button
					type="submit"
					name="kind"
					value="sheet"
					class="btn btn-ghost btn-sm gap-1.5"
					disabled={creating}
				>
					<Sheet class="h-4 w-4" /> New sheet
				</button>
				<button
					type="submit"
					name="kind"
					value="form"
					class="btn btn-ghost btn-sm gap-1.5"
					disabled={creating}
				>
					<ClipboardList class="h-4 w-4" /> New form
				</button>
				<button
					type="submit"
					name="kind"
					value="board"
					class="btn btn-ghost btn-sm gap-1.5"
					disabled={creating}
				>
					<Kanban class="h-4 w-4" /> New board
				</button>
				<button type="submit" class="btn btn-primary btn-sm gap-1.5" disabled={creating}>
					{#if creating}
						<span class="loading loading-spinner loading-xs"></span>
					{:else}
						<Plus class="h-4 w-4" />
					{/if}
					New note
				</button>
			</form>
		{/if}
	</div>

	{#if data.needs.length || data.shared.length}
		<div class="mt-6 grid gap-4 md:grid-cols-2">
			{#if data.needs.length}
				<section class="rounded-box border border-primary/30 bg-primary/5">
					<h2 class="flex items-center gap-2 px-4 pt-3 text-sm font-medium">
						Waiting on you
						<span class="badge badge-sm badge-primary">{data.needs.length}</span>
					</h2>
					<ul class="divide-y divide-primary/10 px-4 pb-2">
						{#each data.needs as t (t.id)}
							<li class="py-2 text-sm">
								<a
									href="/{t.publicId}#comment-{t.id}"
									class="block truncate font-medium hover:underline"
								>
									{t.title}
								</a>
								<span class="block truncate text-xs text-base-content/60">{t.by}: {t.about}</span>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
			{#if data.shared.length}
				<section class="rounded-box border border-base-300">
					<h2 class="flex items-center gap-2 px-4 pt-3 text-sm font-medium">
						Shared with you
						<span class="badge badge-sm badge-ghost">{data.shared.length}</span>
					</h2>
					<ul class="divide-y divide-base-200 px-4 pb-2">
						{#each data.shared as s (s.publicId)}
							<li class="flex items-center gap-3 py-2 text-sm">
								<a href="/{s.publicId}" class="flex-1 truncate font-medium hover:underline">
									{s.title || 'Untitled'}
								</a>
								<span class="truncate text-xs text-base-content/50">
									{s.ownerName || s.ownerUsername || ''}
								</span>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
		</div>
	{/if}

	<!--
		Toolbar. Selecting notes swaps it for the bulk actions in place: one row
		of fixed height, so the table never jumps.
	-->
	<div class="mt-6 flex min-h-9 flex-wrap items-center gap-2">
		{#if selected.length > 0}
			<div class="flex w-full items-center gap-2" role="toolbar" aria-label="Bulk actions">
				<span class="text-sm font-medium">{selected.length} selected</span>
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => selectedIds.clear()}>
					Clear
				</button>
				<div class="ml-auto flex gap-2">
					{#if data.trash}
						<button
							type="button"
							class="btn btn-outline btn-sm gap-1.5"
							disabled={restoring}
							onclick={() => restore(selected.map((n) => n.publicId))}
						>
							<ArchiveRestore class="h-4 w-4" /> Restore
						</button>
					{:else}
						<button type="button" class="btn btn-outline btn-sm gap-1.5" onclick={openBulkMove}>
							<FolderInput class="h-4 w-4" /> Move
						</button>
					{/if}
					<button
						type="button"
						class="btn btn-outline btn-sm gap-1.5 text-error"
						onclick={() => {
							bulkHardDeleteArmed = false;
							bulkDeleteModal?.showModal();
						}}
					>
						<Trash2 class="h-4 w-4" /> Delete
					</button>
				</div>
			</div>
		{:else}
			<!--
				A real GET form, so Enter submits and it works with JS off. `org` rides
				along in a hidden field or the workspace would reset to Personal.
			-->
			<form
				method="GET"
				class="w-full sm:w-72"
				role="search"
				onsubmit={(e) => {
					e.preventDefault();
					clearTimeout(searchTimer);
					searchTimer = undefined;
					setParams({ q: searchInput.trim() || null }, true);
				}}
			>
				{#if data.activeOrg}
					<input type="hidden" name="org" value={data.activeOrg.slug} />
				{/if}
				<label class="input input-sm w-full">
					<Search class="h-3.5 w-3.5 opacity-50" />
					<input
						bind:this={searchEl}
						type="search"
						name="q"
						class="grow"
						placeholder="Search notes"
						aria-label="Search notes by title or body"
						autocomplete="off"
						bind:value={searchInput}
						oninput={onSearchInput}
					/>
					{#if searchInput}
						<button
							type="button"
							class="opacity-50 hover:opacity-100"
							aria-label="Clear search"
							onclick={clearSearch}
						>
							<X class="h-3.5 w-3.5" />
						</button>
					{:else}
						<kbd class="kbd kbd-xs hidden sm:inline-flex">/</kbd>
					{/if}
				</label>
			</form>

			{#if !data.trash}
				<div class="join" role="group" aria-label="Visibility">
					{#each Object.entries(VIS_LABELS) as [value, label] (value)}
						<button
							type="button"
							class="btn join-item btn-sm {data.visibility === value
								? 'btn-active'
								: 'btn-ghost border-base-300'}"
							aria-pressed={data.visibility === value}
							onclick={() => setParams({ vis: value === 'all' ? null : value })}
						>
							{label}
						</button>
					{/each}
				</div>

				<button
					type="button"
					class="btn btn-ghost btn-sm gap-1.5 border-base-300"
					popovertarget="filter-menu"
					style="anchor-name: --filter-menu"
				>
					<ListFilter class="h-3.5 w-3.5" />
					Filter
					{#if activeFilterCount}<span class="badge badge-xs badge-primary"
							>{activeFilterCount}</span
						>{/if}
				</button>
				<ul
					id="filter-menu"
					popover
					class="dropdown menu max-h-96 w-64 flex-nowrap overflow-y-auto rounded-box border border-base-300 bg-base-100 p-1.5 shadow-lg"
					style="position-anchor: --filter-menu"
					aria-label="Filters"
				>
					<li class="menu-title px-2 py-1 text-xs">Signing</li>
					{#each Object.entries(SIGNING_LABELS) as [value, label] (value)}
						<li>
							<button
								type="button"
								class="justify-between"
								onclick={(e) => {
									closeMenu(e);
									setParams({ signing: data.signing === value ? null : value });
								}}
							>
								{label}
								{#if data.signing === value}<Check class="h-4 w-4 text-primary" />{/if}
							</button>
						</li>
					{/each}
					<li class="menu-title mt-1 border-t border-base-300 px-2 pt-2 pb-1 text-xs">Tags</li>
					{#each data.tags as t (t.tag)}
						<li>
							<button
								type="button"
								class="justify-between"
								onclick={(e) => {
									closeMenu(e);
									setParams({ tag: data.tag === t.tag ? null : t.tag });
								}}
							>
								<span class="flex min-w-0 items-center gap-2">
									<Tag class="h-3.5 w-3.5 flex-shrink-0 opacity-60" />
									<span class="truncate">{t.tag}</span>
								</span>
								{#if data.tag === t.tag}
									<Check class="h-4 w-4 text-primary" />
								{:else}
									<span class="text-xs text-base-content/40">{t.count}</span>
								{/if}
							</button>
						</li>
					{:else}
						<li class="pointer-events-none px-2 py-1">
							<p class="block text-xs text-base-content/50">
								No tags yet. Add a tags list to a note's frontmatter.
							</p>
						</li>
					{/each}
				</ul>

				<div class="sm:ml-auto">
					<button
						type="button"
						class="btn btn-ghost btn-sm gap-1.5 border-base-300"
						popovertarget="sort-menu"
						style="anchor-name: --sort-menu"
					>
						<ArrowDownUp class="h-3.5 w-3.5" />
						<span class="hidden sm:inline">{SORT_LABELS[data.sort]}</span>
						<span class="sm:hidden">Sort</span>
					</button>
					<ul
						id="sort-menu"
						popover
						class="dropdown dropdown-end menu w-48 rounded-box border border-base-300 bg-base-100 p-1.5 shadow-lg"
						style="position-anchor: --sort-menu"
					>
						<li class="menu-title px-2 py-1 text-xs">Sort by</li>
						{#each Object.entries(SORT_LABELS) as [value, label] (value)}
							<li>
								<button
									type="button"
									class="justify-between"
									onclick={(e) => {
										closeMenu(e);
										setParams({ sort: value === 'updated' ? null : value });
									}}
								>
									{label}
									{#if data.sort === value}<Check class="h-4 w-4 text-primary" />{/if}
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		{/if}
	</div>

	{#if !data.trash && (data.tag || data.signing)}
		<div class="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Active filters">
			{#if data.signing}
				<button
					type="button"
					class="badge gap-1 badge-outline"
					aria-label="Remove filter {SIGNING_LABELS[data.signing]}"
					onclick={() => setParams({ signing: null })}
				>
					<Signature class="h-3 w-3" />{SIGNING_LABELS[data.signing]}<X class="h-3 w-3" />
				</button>
			{/if}
			{#if data.tag}
				<button
					type="button"
					class="badge gap-1 badge-outline"
					aria-label="Remove filter tag {data.tag}"
					onclick={() => setParams({ tag: null })}
				>
					<Tag class="h-3 w-3" />{data.tag}<X class="h-3 w-3" />
				</button>
			{/if}
		</div>
	{/if}

	<!-- The table. Popover menus live in the top layer, so `overflow-hidden` here
	     rounds the corners without clipping them. -->
	<div class="mt-3 overflow-hidden rounded-box border border-base-300 bg-base-100">
		{#if data.notes.length === 0}
			<div class="flex flex-col items-center px-6 py-16 text-center">
				<span class="grid h-10 w-10 place-items-center rounded-full bg-base-200">
					<FileText class="h-5 w-5 text-base-content/50" />
				</span>
				{#if data.trash && !data.query}
					<p class="mt-3 text-sm font-medium">The trash is empty.</p>
					<p class="mt-1 text-sm text-base-content/60">Notes you delete land here first.</p>
				{:else if filtered}
					<p class="mt-3 text-sm font-medium">
						{#if data.query}No notes match “{data.query}”.{:else}No notes match these filters.{/if}
					</p>
					<button type="button" class="btn btn-ghost btn-sm mt-3" onclick={clearFilters}>
						Clear filters
					</button>
				{:else}
					<p class="mt-3 text-sm font-medium">No notes here yet.</p>
					<p class="mt-1 max-w-sm text-sm text-base-content/60">
						Start one here, or sync a markdown file from Neovim and it shows up in this list.
					</p>
				{/if}
			</div>
		{:else}
			<!--
				Fixed layout with explicit widths on every column but the title: the
				title takes the rest, and the other columns don't jitter between pages.
				Below `sm`/`md` the meta columns hide and the date moves under the title.
			-->
			<table class="w-full table-fixed text-sm" aria-label="Notes">
				<thead>
					<tr
						class="border-b border-base-300 bg-base-200/50 text-left text-xs text-base-content/60"
					>
						<th class="w-10 py-2.5 pl-4 font-medium">
							<input
								type="checkbox"
								class="checkbox checkbox-xs rounded-sm align-middle"
								aria-label="Select all notes"
								checked={allSelected}
								indeterminate={someSelected}
								onchange={toggleAll}
							/>
						</th>
						<th class="py-2.5 pr-3 pl-1 font-medium">Title</th>
						<th class="hidden w-40 py-2.5 pr-3 font-medium sm:table-cell">Status</th>
						<th class="hidden w-32 py-2.5 pr-3 font-medium md:table-cell">
							{data.trash ? 'Deleted' : data.sort === 'created' ? 'Created' : 'Updated'}
						</th>
						<th class="w-12 py-2.5 pr-3"><span class="sr-only">Actions</span></th>
					</tr>
				</thead>
				<tbody>
					{#each data.notes as note (note.id)}
						{@const isSelected = selectedIds.has(note.publicId)}
						{@const date = data.trash
							? note.deletedAt
							: data.sort === 'created'
								? note.createdAt
								: note.updatedAt}
						{@const badge = signingBadge(note)}
						<tr
							class="border-b border-base-300/70 transition-colors last:border-0 {isSelected
								? 'bg-base-200'
								: 'hover:bg-base-200/40'}"
							data-note={note.publicId}
						>
							<td class="py-3 pl-4 align-top">
								<input
									type="checkbox"
									class="checkbox checkbox-xs rounded-sm mt-0.5"
									aria-label="Select note {note.title || 'Untitled'}"
									checked={isSelected}
									onchange={() => toggleOne(note.publicId)}
								/>
							</td>
							<td class="min-w-0 py-3 pr-3 pl-1 align-top">
								{@render noteTitle(note)}
								{@render noteSnippet(note)}
								{#if note.tags?.length}
									<div class="mt-1 flex flex-wrap gap-1">
										{#each note.tags.slice(0, 4) as t (t)}
											<button
												type="button"
												class="badge badge-xs badge-ghost hover:badge-neutral {data.tag === t
													? 'badge-neutral'
													: ''}"
												title="Show notes tagged {t}"
												onclick={() => setParams({ tag: data.tag === t ? null : t })}
											>
												{t}
											</button>
										{/each}
										{#if note.tags.length > 4}
											<span class="badge badge-xs badge-ghost">+{note.tags.length - 4}</span>
										{/if}
									</div>
								{/if}
								<div
									class="mt-0.5 flex items-center gap-1.5 text-xs text-base-content/50 md:hidden"
								>
									<span>{formatDate(date)}</span>
									{#if note.lastEditor}<span>· by {note.lastEditor}</span>{/if}
									{#if note.isPrivate}<span class="sm:hidden">· Private</span>{/if}
									{#if badge}<span class="sm:hidden">· {badge.text}</span>{/if}
								</div>
							</td>
							<td class="hidden py-3 pr-3 align-top sm:table-cell">
								<div class="flex flex-wrap gap-1">
									{#if note.isPrivate}
										<span class="badge badge-sm gap-1 badge-ghost"
											><Lock class="h-3 w-3" />Private</span
										>
									{:else}
										<span class="badge badge-sm gap-1 badge-ghost"
											><Globe class="h-3 w-3" />Public</span
										>
									{/if}
									{#if badge}
										<span
											class="badge badge-sm gap-1 badge-soft {badge.done
												? 'badge-success'
												: 'badge-warning'}"
										>
											<Signature class="h-3 w-3" />{badge.text}
										</span>
									{/if}
								</div>
							</td>
							<td
								class="hidden py-3 pr-3 align-top text-xs whitespace-nowrap text-base-content/60 md:table-cell"
							>
								{formatDate(date)}
								{#if note.lastEditor}
									<div class="mt-0.5 truncate text-base-content/45" title="Last edited by">
										by {note.lastEditor}
									</div>
								{/if}
							</td>
							<td class="py-2 pr-3 text-right align-top">
								{@render rowMenu(note)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>

			<div
				class="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 px-4 py-2.5 text-xs text-base-content/60"
			>
				<span>
					{#if data.query}
						{plural(data.totalNotes, 'result')} for “{data.query}”.
					{:else}
						Showing {from} to {to} of {data.totalNotes}
					{/if}
					{#if !data.trash && data.trashCount > 0}
						<a
							href={viewHref(true)}
							class="ml-2 inline-flex items-center gap-1 hover:text-base-content"
						>
							<Trash2 class="h-3 w-3" /> Trash ({data.trashCount})
						</a>
					{/if}
				</span>
				{#if data.totalPages > 1}
					<nav class="flex items-center gap-2" aria-label="Pagination">
						<span>Page {data.currentPage} of {data.totalPages}</span>
						{#if data.currentPage > 1}
							<a
								href={pageHref(data.currentPage - 1)}
								class="btn btn-ghost btn-xs btn-square border-base-300"
								aria-label="Previous page"><ChevronLeft class="h-4 w-4" /></a
							>
						{:else}
							<span class="btn btn-disabled btn-xs btn-square" aria-hidden="true">
								<ChevronLeft class="h-4 w-4" />
							</span>
						{/if}
						{#if data.currentPage < data.totalPages}
							<a
								href={pageHref(data.currentPage + 1)}
								class="btn btn-ghost btn-xs btn-square border-base-300"
								aria-label="Next page"><ChevronRight class="h-4 w-4" /></a
							>
						{:else}
							<span class="btn btn-disabled btn-xs btn-square" aria-hidden="true">
								<ChevronRight class="h-4 w-4" />
							</span>
						{/if}
					</nav>
				{/if}
			</div>
		{/if}
	</div>
</div>

{#snippet rowMenu(note: Note)}
	{@const id = `row-menu-${note.publicId}`}
	<button
		type="button"
		class="btn btn-ghost btn-sm btn-square"
		popovertarget={id}
		style="anchor-name: --{id}"
		aria-label="Actions for {note.title || 'Untitled'}"
	>
		<MoreHorizontal class="h-4 w-4" />
	</button>
	<ul
		{id}
		popover
		class="dropdown dropdown-end menu w-56 rounded-box border border-base-300 bg-base-100 p-1.5 text-left shadow-lg"
		style="position-anchor: --{id}"
	>
		{#if data.trash}
			<li>
				<button
					type="button"
					class="gap-2"
					onclick={(e) => {
						closeMenu(e);
						restore([note.publicId]);
					}}
				>
					<ArchiveRestore class="h-4 w-4" /> Restore
				</button>
			</li>
			<li>
				<button
					type="button"
					class="gap-2 text-error"
					onclick={(e) => {
						closeMenu(e);
						openDelete(note);
					}}
				>
					<Trash2 class="h-4 w-4" /> Delete permanently
				</button>
			</li>
		{:else}
			{#if canEdit(note)}
				<li>
					<a
						href={`${resolve('/(app)/notes/[id]/edit', { id: note.publicId })}?mode=edit`}
						class="gap-2"
						onclick={closeMenu}
					>
						<Pencil class="h-4 w-4" /> Edit
					</a>
				</li>
			{/if}
			<li>
				<a href="/{note.publicId}" target="_blank" rel="noopener" class="gap-2" onclick={closeMenu}>
					<ExternalLink class="h-4 w-4" /> Open published page
				</a>
			</li>
			<li>
				<button
					type="button"
					class="gap-2"
					onclick={(e) => {
						closeMenu(e);
						copyLink(note);
					}}
				>
					<Copy class="h-4 w-4" /> Copy link
				</button>
			</li>
			<li>
				<button
					type="button"
					class="gap-2"
					onclick={(e) => {
						closeMenu(e);
						openMove(note);
					}}
				>
					<FolderInput class="h-4 w-4" /> Move to…
				</button>
			</li>
			{#if canReopen(note) && note.signatures.length > 0}
				<!-- One entry per signer: reopening one slot (a blank or wrong signature)
			     is the usual repair, and picking the person by name beats a submenu. -->
				<li class="menu-title mt-1 border-t border-base-300 px-2 pt-2 pb-1 text-xs">
					Reopen signing
				</li>
				{#each note.signatures as sig (sig.id)}
					<li>
						<button
							type="button"
							class="gap-2"
							onclick={(e) => {
								closeMenu(e);
								openReopen(note, sig);
							}}
						>
							<PenLine class="h-4 w-4" />
							<span class="truncate">{sig.signerName || sig.signerEmail || 'Signer'}</span>
						</button>
					</li>
				{/each}
				{#if note.signatures.length > 1}
					<li>
						<button
							type="button"
							class="gap-2"
							onclick={(e) => {
								closeMenu(e);
								openReopen(note, null);
							}}
						>
							<PenLine class="h-4 w-4" /> All parties
						</button>
					</li>
				{/if}
			{/if}
			<li class="mt-1 border-t border-base-300 pt-1">
				<button
					type="button"
					class="gap-2 text-error"
					onclick={(e) => {
						closeMenu(e);
						openDelete(note);
					}}
				>
					<Trash2 class="h-4 w-4" /> Delete
				</button>
			</li>
		{/if}
	</ul>
{/snippet}

<!-- Every restore goes through here; see restore(). -->
<form
	bind:this={restoreForm}
	method="POST"
	action={act('restore')}
	use:enhance={handleRestore}
	class="hidden"
>
	{#each restoreIds as id (id)}
		<input type="hidden" name="ids" value={id} />
	{/each}
</form>

{#if toast}
	<div class="toast toast-top toast-end z-50">
		<div class="alert {toast.type === 'success' ? 'alert-success' : 'alert-error'}" role="status">
			<span>{toast.message}</span>
		</div>
	</div>
{/if}

<dialog class="modal" bind:this={reopenModal} aria-labelledby="reopen-title">
	<div class="modal-box max-w-md">
		<h3 id="reopen-title" class="text-base font-semibold">
			{reopenTarget?.signerIndex === null ? 'Reopen for all parties' : 'Reopen this signature'}
		</h3>
		{#if reopenTarget}
			<p class="mt-2 text-sm text-base-content/70">
				{#if reopenTarget.signerIndex === null}
					This voids every signature on “{reopenTarget.note.title || 'Untitled'}” and unlocks it for
					editing. The next signature binds to whatever the content is then, so a fully signed
					agreement has to be signed again from scratch.
				{:else}
					This voids <strong>{reopenTarget.signerName}</strong>'s signature on “{reopenTarget.note
						.title || 'Untitled'}” so they can sign again. Everyone else's stays valid and the note
					stays locked, so the document they signed doesn't change.
				{/if}
			</p>
			<p class="mt-2 text-xs text-base-content/50">
				The void goes into the signing audit trail, which is append-only. The original signature
				stays on record as withdrawn.
			</p>

			<form method="POST" action={act('reopenSignature')} use:enhance={handleReopen} class="mt-4">
				<input type="hidden" name="id" value={reopenTarget.note.publicId} />
				<input
					type="hidden"
					name="signerIndex"
					value={reopenTarget.signerIndex === null ? '' : reopenTarget.signerIndex}
				/>
				<label class="block">
					<span class="text-xs font-medium">Reason (kept in the audit trail)</span>
					<input
						type="text"
						name="reason"
						bind:value={reopenReason}
						placeholder="e.g. submitted a blank signature"
						class="input input-sm mt-1 w-full"
						maxlength="200"
					/>
				</label>
				<div class="modal-action">
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => reopenModal?.close()}>
						Cancel
					</button>
					<button type="submit" class="btn btn-warning btn-sm" disabled={reopening}>
						{#if reopening}<span class="loading loading-spinner loading-xs"></span>{/if}
						{reopenTarget.signerIndex === null ? 'Void all signatures' : 'Void signature'}
					</button>
				</div>
			</form>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<dialog class="modal" bind:this={moveModal} aria-labelledby="move-title">
	<div class="modal-box max-w-md">
		<h3 id="move-title" class="text-base font-semibold">Move note</h3>
		{#if noteToMove}
			<p class="mt-2 text-sm text-base-content/70">
				Pick the workspace “{noteToMove.title || 'Untitled'}” should be filed under. This is the
				same as changing its <code class="rounded bg-base-200 px-1 text-xs">mdpubs-company</code>
				frontmatter, so re-syncing from Neovim with the old value moves it back.
			</p>
			<form method="POST" action={act('move')} use:enhance={handleMove} class="mt-4">
				<input type="hidden" name="id" value={noteToMove.publicId} />
				<select
					name="orgId"
					class="select select-sm w-full"
					aria-label="Destination workspace"
					bind:value={moveTargetOrgId}
				>
					<option value="" disabled={noteToMove.userId !== data.user.id}
						>Personal (no company)</option
					>
					{#each data.orgs as org (org.id)}
						<option value={org.id}>{org.name}</option>
					{/each}
				</select>
				<div class="modal-action">
					<button type="button" class="btn btn-ghost btn-sm" onclick={() => moveModal?.close()}>
						Cancel
					</button>
					<button
						type="submit"
						class="btn btn-primary btn-sm"
						disabled={moving || moveTargetOrgId === (noteToMove.orgId ?? '')}
					>
						{#if moving}<span class="loading loading-spinner loading-xs"></span>{/if}
						Move
					</button>
				</div>
			</form>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<dialog class="modal" bind:this={bulkMoveModal} aria-labelledby="bulk-move-title">
	<div class="modal-box max-w-md">
		<h3 id="bulk-move-title" class="text-base font-semibold">
			Move {plural(selected.length, 'note')}
		</h3>
		<p class="mt-2 text-sm text-base-content/70">
			Pick the workspace they should be filed under. This is the same as changing each note's
			<code class="rounded bg-base-200 px-1 text-xs">mdpubs-company</code> frontmatter, so re-syncing
			from Neovim with the old value moves them back.
		</p>
		{#if !canBulkMovePersonal}
			<p class="mt-2 text-xs text-base-content/50">
				Some of these notes are someone else's, so Personal isn't available. Only a note's author
				can move it there.
			</p>
		{/if}
		<form method="POST" action={act('bulkMove')} use:enhance={handleBulkMove} class="mt-4">
			{#each selected as note (note.publicId)}
				<input type="hidden" name="ids" value={note.publicId} />
			{/each}
			<select
				name="orgId"
				class="select select-sm w-full"
				aria-label="Destination workspace"
				bind:value={bulkMoveTargetOrgId}
			>
				<option value="" disabled={!canBulkMovePersonal}>Personal (no company)</option>
				{#each data.orgs as org (org.id)}
					<option value={org.id}>{org.name}</option>
				{/each}
			</select>
			<div class="modal-action">
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => bulkMoveModal?.close()}>
					Cancel
				</button>
				<button type="submit" class="btn btn-primary btn-sm" disabled={bulkMoving}>
					{#if bulkMoving}<span class="loading loading-spinner loading-xs"></span>{/if}
					Move
				</button>
			</div>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<dialog
	class="modal"
	bind:this={bulkDeleteModal}
	aria-labelledby="bulk-delete-title"
	onclose={() => (bulkHardDeleteArmed = false)}
>
	<div class="modal-box max-w-md">
		<h3 id="bulk-delete-title" class="text-base font-semibold">
			Delete {plural(selected.length, 'note')}{data.trash ? ' for good' : ''}?
		</h3>
		<p class="mt-2 text-sm text-base-content/70">
			{#if data.trash}
				They leave the trash, and their images leave storage. This can't be undone.
			{:else}
				They move to the trash, where you can restore them. Only notes you wrote can be deleted. Any
				others in your selection are skipped.
			{/if}
		</p>
		{#if !data.trash}
			<div class="modal-action">
				<form method="dialog"><button class="btn btn-ghost btn-sm">Cancel</button></form>
				<form method="POST" action={act('bulkDelete')} use:enhance={handleBulkDelete}>
					{#each selected as note (note.publicId)}
						<input type="hidden" name="ids" value={note.publicId} />
					{/each}
					<button type="submit" class="btn btn-error btn-sm" disabled={bulkDeleting}>
						{#if bulkDeleting}<span class="loading loading-spinner loading-xs"></span>{/if}
						Delete
					</button>
				</form>
			</div>
		{/if}
		{@render hardDelete({
			action: act('bulkDelete'),
			ids: selected.map((n) => n.publicId),
			armed: bulkHardDeleteArmed,
			arm: () => (bulkHardDeleteArmed = true),
			busy: bulkDeleting,
			submit: handleBulkDelete,
			what: 'them'
		})}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

<dialog
	class="modal"
	bind:this={deleteModal}
	aria-labelledby="delete-title"
	onclose={() => (hardDeleteArmed = false)}
>
	<div class="modal-box max-w-md">
		<h3 id="delete-title" class="text-base font-semibold">
			{data.trash ? 'Delete this note for good?' : 'Delete this note?'}
		</h3>
		{#if noteToDelete}
			<p class="mt-2 text-sm text-base-content/70">
				{#if data.trash}
					“{noteToDelete.title || 'Untitled'}” and its images are removed for good.
				{:else}
					“{noteToDelete.title || 'Untitled'}” moves to the trash and its public link stops working.
					You can restore it from there.
				{/if}
			</p>
			{#if !data.trash}
				<div class="modal-action">
					<form method="dialog"><button class="btn btn-ghost btn-sm">Cancel</button></form>
					<form method="POST" action={act('delete')} use:enhance={handleDelete(false)}>
						<input type="hidden" name="id" value={noteToDelete.publicId} />
						<button type="submit" class="btn btn-error btn-sm" disabled={deleting}>
							{#if deleting}<span class="loading loading-spinner loading-xs"></span>{/if}
							Delete
						</button>
					</form>
				</div>
			{/if}
			{@render hardDelete({
				action: act('hardDelete'),
				ids: [noteToDelete.publicId],
				single: true,
				armed: hardDeleteArmed,
				arm: () => (hardDeleteArmed = true),
				busy: deleting,
				submit: handleDelete(true),
				what: 'it'
			})}
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

{#snippet hardDelete(o: {
	action: string;
	ids: string[];
	single?: boolean;
	armed: boolean;
	arm: () => void;
	busy: boolean;
	submit: SubmitFunction;
	what: string;
})}
	<!-- Two-click guard: the first click arms the button, the second submits. -->
	<div class="mt-4 flex flex-col items-center gap-1 border-t border-base-300 pt-3">
		<form method="POST" action={o.action} use:enhance={o.submit}>
			{#each o.ids as id (id)}
				<input type="hidden" name={o.single ? 'id' : 'ids'} value={id} />
			{/each}
			<input type="hidden" name="hard" value="true" />
			{#if o.armed}
				<button type="submit" class="btn btn-error btn-xs" disabled={o.busy}>
					{#if o.busy}<span class="loading loading-spinner loading-xs"></span>{/if}
					Click again to delete permanently
				</button>
			{:else}
				<button
					type="button"
					class="btn btn-ghost btn-xs text-error"
					disabled={o.busy}
					onclick={o.arm}
				>
					{data.trash ? 'Delete permanently' : 'Delete permanently instead'}
				</button>
			{/if}
		</form>
		<span class="text-center text-xs text-base-content/60">
			{#if o.armed}
				This can't be undone.
			{:else}
				Removes {o.what} and the images from the database and storage, for good.
			{/if}
		</span>
	</div>
{/snippet}

{#snippet noteSnippet(note: Note)}
	<!--
		Body excerpt, only while searching. Built server-side around the first match,
		with matches wrapped in <mark>.

		{@html} is safe here ONLY because highlightText escapes the body itself and
		emits <mark> as the sole tag. A note body is unsanitised author markdown, so
		it must never be interpolated raw.
	-->
	{#if note.snippetHtml}
		<p class="note-snippet mt-0.5 line-clamp-2 text-xs leading-snug text-base-content/50">
			<!-- A snippet with no <mark> needs to say why, or it reads as a broken highlight. -->
			{#if note.snippetSource === 'title'}
				<span class="mr-1 opacity-60">Title match ·</span>
			{:else if note.snippetSource === 'metadata'}
				<span class="mr-1 opacity-60">Tags ·</span>
			{/if}{@html note.snippetHtml}
		</p>
	{/if}
{/snippet}

{#snippet noteTitle(note: Note)}
	<!--
		Every title opens the note's own page in view mode: the author can switch to
		editing there, a colleague reads it.

		The title's inline markdown is rendered server-side into `titleHtml` by
		renderTitleMarkdown and limited to four tags. Inline only: a block parse
		would wrap it in <p> and break `truncate`.
	-->
	<a
		href={note.isSheet
			? resolve('/(app)/notes/[id]/sheet', { id: note.publicId })
			: note.isView
				? resolve('/(app)/notes/[id]/board', { id: note.publicId })
				: note.isForm
					? resolve('/(app)/notes/[id]/responses', { id: note.publicId })
					: resolve('/(app)/notes/[id]/edit', { id: note.publicId })}
		class="flex items-center gap-1.5 truncate font-medium hover:underline"
	>
		{#if note.isSheet}<Sheet class="h-4 w-4 shrink-0 text-success" aria-label="Sheet" />{/if}
		{#if note.isForm}<ClipboardList class="h-4 w-4 shrink-0 text-info" aria-label="Form" />{/if}
		{#if note.isView}<Kanban class="h-4 w-4 shrink-0 text-warning" aria-label="Board" />{/if}
		<span class="note-title truncate"
			>{#if note.titleHtml}{@html note.titleHtml}{:else}Untitled{/if}</span
		>
	</a>
{/snippet}

<style>
	/*
		Titles are injected with {@html}, which scoped styles can't reach, hence
		:global() under a wrapper class. Only the tags renderTitleMarkdown emits.
	*/
	.note-title :global(strong) {
		font-weight: 700;
	}

	.note-title :global(code) {
		border-radius: 0.25rem;
		background-color: color-mix(in oklch, var(--color-base-content) 10%, transparent);
		padding: 0.1em 0.3em;
		font-size: 0.9em;
		font-family: var(--font-mono, ui-monospace, monospace);
	}

	.note-title :global(del) {
		opacity: 0.7;
	}

	/*
		Search-match highlight. The browser's fixed yellow ignores the theme and is
		unreadable in dark mode, so both colours come from DaisyUI tokens.
	*/
	.note-title :global(mark),
	.note-snippet :global(mark) {
		border-radius: 0.2rem;
		background-color: color-mix(in oklch, var(--color-warning) 30%, transparent);
		padding: 0.05em 0.15em;
		color: var(--color-base-content);
	}
</style>
