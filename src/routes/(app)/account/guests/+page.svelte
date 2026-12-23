<script lang="ts">
	/**
	 * Every guest across the author's notes in one table: who they are and which
	 * pages they can open. Tick several to add or remove pages in bulk, or open
	 * one (?guest=<email>) to manage their pages one by one.
	 */
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import Icon from '@iconify/svelte';
	import { activeOrgFor, withOrg } from '#lib/workspace.js';
	import PagePicker from './PagePicker.svelte';

	let { data, form } = $props();

	type Picker = {
		heading: string;
		action: '?/add' | '?/remove';
		submitLabel: string;
		pages: typeof data.notes;
		emails: string[];
		askEmails?: boolean;
		danger?: boolean;
	};

	let selected = $state<string[]>([]);
	let picker = $state<Picker | null>(null);
	let confirmRevoke = $state(false);

	let openEmail = $derived(page.url.searchParams.get('guest'));
	let open = $derived(openEmail ? data.guests.find((g) => g.email === openEmail) : null);
	// A guest removed elsewhere drops out of the selection.
	let picked = $derived(selected.filter((e) => data.guests.some((g) => g.email === e)));
	let allPicked = $derived(data.guests.length > 0 && picked.length === data.guests.length);

	let activeOrg = $derived(activeOrgFor(page.url, data.orgs));
	const guestHref = (email: string) => withOrg(`?guest=${encodeURIComponent(email)}`, activeOrg);
	const label = (g: { name: string | null; email: string }) => g.name || g.email;

	/** Pages any of these guests can open: what "Remove pages" can take away. */
	function pagesOf(emails: string[]) {
		const ids = new Set(
			data.guests
				.filter((g) => emails.includes(g.email))
				.flatMap((g) => g.notes.map((n) => n.publicId))
		);
		return data.notes.filter((n) => ids.has(n.publicId));
	}

	function invite() {
		picker = {
			heading: 'Invite guests',
			action: '?/add',
			submitLabel: 'Share',
			pages: data.notes,
			emails: [],
			askEmails: true
		};
	}

	function addPages(emails: string[]) {
		const has = new Set(emails.length === 1 ? pagesOf(emails).map((n) => n.publicId) : []);
		picker = {
			heading:
				emails.length === 1
					? `Add pages for ${emails[0]}`
					: `Add pages for ${emails.length} guests`,
			action: '?/add',
			submitLabel: 'Add',
			pages: data.notes.filter((n) => !has.has(n.publicId)),
			emails
		};
	}

	function removePages(emails: string[]) {
		picker = {
			heading:
				emails.length === 1
					? `Remove pages for ${emails[0]}`
					: `Remove pages for ${emails.length} guests`,
			action: '?/remove',
			submitLabel: 'Remove',
			pages: pagesOf(emails),
			emails,
			danger: true
		};
	}

	function toggleAll() {
		selected = allPicked ? [] : data.guests.map((g) => g.email);
	}
</script>

<svelte:head><title>Guests · MdPubs</title></svelte:head>

<div class="mx-auto w-full max-w-4xl px-4 py-6">
	{#if form?.error}
		<div role="alert" class="mb-4 alert alert-error alert-soft">{form.error}</div>
	{/if}
	{#if open}
		<!-- One guest -->
		<a
			href={withOrg('/account/guests', activeOrg)}
			class="btn mb-4 btn-ghost btn-sm"
			data-sveltekit-noscroll
		>
			<Icon icon="ph:arrow-left" class="h-4 w-4" /> All guests
		</a>
		<div class="mb-6 flex flex-wrap items-center gap-4">
			<div class="avatar avatar-placeholder">
				<div class="w-12 rounded-full bg-base-300 text-lg">
					<span>{label(open)[0].toUpperCase()}</span>
				</div>
			</div>
			<div class="min-w-0 flex-1">
				<h1 class="truncate text-xl font-semibold">{label(open)}</h1>
				<p class="truncate text-sm text-base-content/60">
					{open.email}{open.hasAccount ? '' : ' · no account yet'}
				</p>
			</div>
			<button type="button" class="btn btn-sm btn-primary" onclick={() => addPages([open.email])}>
				<Icon icon="ph:plus" class="h-4 w-4" /> Add pages
			</button>
			<form
				method="POST"
				action="?/revoke"
				use:enhance={({ cancel }) => {
					if (!confirmRevoke) {
						confirmRevoke = true;
						cancel();
						return;
					}
					return async ({ update }) => {
						confirmRevoke = false;
						await update();
					};
				}}
			>
				<input type="hidden" name="emails" value={open.email} />
				<button type="submit" class="btn btn-ghost btn-sm text-error">
					{confirmRevoke ? 'Click again to remove' : 'Remove from all'}
				</button>
			</form>
		</div>

		<div class="rounded-box border border-base-300 bg-base-100">
			<div class="border-b border-base-300 px-4 py-2 text-sm font-medium text-base-content/70">
				Can open {open.notes.length} page{open.notes.length === 1 ? '' : 's'}
			</div>
			<ul class="divide-y divide-base-200">
				{#each open.notes as n (n.publicId)}
					<li class="flex items-center gap-3 px-4 py-2">
						<Icon
							icon={n.isPrivate ? 'ph:lock-simple' : 'ph:globe-simple'}
							class="h-4 w-4 shrink-0 opacity-50"
							aria-label={n.isPrivate ? 'Private' : 'Public'}
						/>
						<a href="/{n.publicId}" class="link flex-1 truncate text-sm link-hover">
							{n.title || 'Untitled'}
						</a>
						<form method="POST" action="?/remove" use:enhance>
							<input type="hidden" name="emails" value={open.email} />
							<input type="hidden" name="notes" value={n.publicId} />
							<button type="submit" class="btn btn-ghost btn-xs" aria-label="Remove access">
								<Icon icon="ph:x" class="h-3.5 w-3.5" />
							</button>
						</form>
					</li>
				{/each}
			</ul>
		</div>
	{:else}
		<!-- All guests -->
		<div class="mb-4 flex flex-wrap items-end justify-between gap-3">
			<div>
				<h1 class="text-2xl font-semibold">Guests</h1>
				<p class="text-sm text-base-content/60">
					People you shared pages with by email, and what each one can open. Each page keeps its
					list in <code>mdpubs-guests</code> frontmatter.
				</p>
			</div>
			<button type="button" class="btn btn-sm btn-primary" onclick={invite}>
				<Icon icon="ph:user-plus" class="h-4 w-4" /> Invite guests
			</button>
		</div>

		{#if openEmail}
			<div role="alert" class="mb-4 alert alert-soft">
				{openEmail} no longer has access to any page.
			</div>
		{/if}

		{#if picked.length}
			<div
				class="sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-box border border-base-300 bg-base-100 px-3 py-2 shadow-sm"
			>
				<span class="text-sm font-medium">{picked.length} selected</span>
				<span class="flex-1"></span>
				<button type="button" class="btn btn-sm" onclick={() => addPages(picked)}>Add pages</button>
				<button type="button" class="btn btn-sm" onclick={() => removePages(picked)}>
					Remove pages
				</button>
				<form
					method="POST"
					action="?/revoke"
					use:enhance={({ cancel }) => {
						if (!confirmRevoke) {
							confirmRevoke = true;
							cancel();
							return;
						}
						return async ({ update }) => {
							confirmRevoke = false;
							selected = [];
							await update();
						};
					}}
				>
					{#each picked as e (e)}<input type="hidden" name="emails" value={e} />{/each}
					<button type="submit" class="btn btn-ghost btn-sm text-error">
						{confirmRevoke ? 'Click again' : 'Remove from all'}
					</button>
				</form>
				<button
					type="button"
					class="btn btn-circle btn-ghost btn-sm"
					aria-label="Clear selection"
					onclick={() => (selected = [])}
				>
					<Icon icon="ph:x" class="h-4 w-4" />
				</button>
			</div>
		{/if}

		{#if data.guests.length}
			<div class="overflow-x-auto rounded-box border border-base-300 bg-base-100">
				<table class="table">
					<thead>
						<tr>
							<th class="w-8">
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									aria-label="Select all guests"
									checked={allPicked}
									indeterminate={picked.length > 0 && !allPicked}
									onchange={toggleAll}
								/>
							</th>
							<th>Guest</th>
							<th>Pages</th>
							<th class="w-8"></th>
						</tr>
					</thead>
					<tbody>
						{#each data.guests as g (g.email)}
							<tr class="hover:bg-base-200/50">
								<td>
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										aria-label="Select {g.email}"
										value={g.email}
										bind:group={selected}
									/>
								</td>
								<td class="max-w-56">
									<a href={guestHref(g.email)} class="block" data-sveltekit-noscroll>
										<div class="truncate font-medium">{label(g)}</div>
										<div class="truncate text-xs text-base-content/60">
											{g.name ? g.email : g.hasAccount ? '' : 'no account yet'}
										</div>
									</a>
								</td>
								<td>
									<div class="flex flex-wrap gap-1">
										{#each g.notes.slice(0, 3) as n (n.publicId)}
											<span class="badge max-w-48 truncate badge-ghost badge-sm">
												{n.title || 'Untitled'}
											</span>
										{/each}
										{#if g.notes.length > 3}
											<a href={guestHref(g.email)} class="badge badge-outline badge-sm">
												+{g.notes.length - 3} more
											</a>
										{/if}
									</div>
								</td>
								<td>
									<a
										href={guestHref(g.email)}
										class="btn btn-circle btn-ghost btn-xs"
										aria-label="Open {g.email}"
										data-sveltekit-noscroll
									>
										<Icon icon="ph:caret-right" class="h-4 w-4" />
									</a>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div class="rounded-box border border-dashed border-base-300 px-6 py-12 text-center">
				<p class="mb-1 font-medium">No guests yet</p>
				<p class="mb-4 text-sm text-base-content/60">
					Share a private page with someone by email. They log in with that email to read it.
				</p>
				<button type="button" class="btn btn-sm btn-primary" onclick={invite}>Invite guests</button>
			</div>
		{/if}
	{/if}
</div>

{#if picker}
	<PagePicker {...picker} suggestions={data.guests} onclose={() => (picker = null)} />
{/if}
