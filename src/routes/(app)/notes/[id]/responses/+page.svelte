<script lang="ts">
	import { enhance } from '$app/forms';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		Archive,
		ArchiveRestore,
		ArrowLeft,
		Check,
		Copy,
		Download,
		ExternalLink,
		FileText,
		Mail,
		RotateCcw,
		Search,
		Trash2,
		TriangleAlert,
		X
	} from 'lucide-svelte';
	import { formatDateTime } from '#lib/helpers/index.js';

	let { data, form } = $props();

	/** This page's URL with some params changed (null removes one). `page` resets unless given. */
	function link(set: Record<string, string | null>) {
		const params: Record<string, string> = {};
		for (const [k, v] of page.url.searchParams) params[k] = v;
		if (!('page' in set)) delete params.page;
		for (const [k, v] of Object.entries(set)) {
			if (v === null || v === '') delete params[k];
			else params[k] = v;
		}
		const qs = Object.entries(params)
			.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
			.join('&');
		return `${page.url.pathname}${qs ? `?${qs}` : ''}`;
	}
	/** A form action that keeps the current view, search and open response. */
	const act = (name: string) => `${link({})}${page.url.search ? '&' : '?'}/${name}`;

	let selected = $state<string[]>([]);
	let allChecked = $derived(data.rows.length > 0 && selected.length === data.rows.length);
	beforeNavigate(() => (selected = []));

	let toast = $state('');
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	function say(msg: string) {
		toast = msg;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = ''), 3000);
	}

	const DONE: Record<string, string> = {
		archive: 'Archived',
		unarchive: 'Moved back to the inbox:',
		delete: 'Moved to the trash:',
		restore: 'Restored',
		purge: 'Deleted for good:'
	};
	const changeEnhance = () => {
		return async ({
			result,
			update
		}: {
			result: { type: string; data?: Record<string, unknown> };
			update: (o?: { reset?: boolean }) => Promise<void>;
		}) => {
			await update({ reset: false });
			if (result.type === 'success') {
				selected = [];
				purgeArmed = false;
			}
			if (result.type === 'success' && result.data) {
				const n = Number(result.data.changed);
				say(`${DONE[String(result.data.action)]} ${n} ${n === 1 ? 'response' : 'responses'}.`);
			}
		};
	};

	let copied = $state(false);
	async function copyLink() {
		await navigator.clipboard.writeText(data.formUrl).catch(() => {});
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}

	let inviteDialog = $state<HTMLDialogElement>();
	let sendingInvites = $state(false);
	let purgeArmed = $state(false);

	const tabs = $derived([
		{ view: 'inbox', label: 'Inbox', n: data.counts.inbox },
		{ view: 'archived', label: 'Archived', n: data.counts.archived },
		{ view: 'trash', label: 'Trash', n: data.counts.trash },
		{ view: 'summary', label: 'Summary', n: null }
	]);
	const from = $derived((data.page - 1) * data.pageSize + 1);
	const to = $derived(Math.min(data.total, data.page * data.pageSize));
</script>

<svelte:head><title>Responses · {data.note.title}</title></svelte:head>

<div class="flex flex-col gap-5">
	<div class="flex flex-wrap items-center gap-3">
		<a
			href={resolve('/(app)/notes')}
			class="btn btn-ghost btn-sm btn-square"
			aria-label="Back to notes"
		>
			<ArrowLeft class="h-4 w-4" />
		</a>
		<div class="min-w-0 flex-1">
			<h1 class="truncate text-xl font-semibold">{data.note.title}</h1>
			<p class="text-xs text-base-content/60">
				Form · {data.counts.inbox + data.counts.archived}
				{data.counts.inbox + data.counts.archived === 1 ? 'response' : 'responses'}
				{#if data.closed}· <span class="text-warning">Closed</span>{/if}
			</p>
		</div>
		<button class="btn btn-ghost btn-sm gap-1.5" onclick={copyLink}>
			{#if copied}<Check class="h-4 w-4" /> Copied{:else}<Copy class="h-4 w-4" /> Copy form link{/if}
		</button>
		<a class="btn btn-ghost btn-sm gap-1.5" href={data.formUrl} target="_blank" rel="noopener">
			<ExternalLink class="h-4 w-4" /> Open form
		</a>
		<a
			class="btn btn-ghost btn-sm gap-1.5"
			href={`${resolve('/(app)/notes/[id]/edit', { id: data.note.publicId })}?mode=edit`}
		>
			<FileText class="h-4 w-4" /> Edit questions
		</a>
		<button class="btn btn-primary btn-sm gap-1.5" onclick={() => inviteDialog?.showModal()}>
			<Mail class="h-4 w-4" /> Invite people
		</button>
	</div>

	{#if data.warnings.length}
		<div role="alert" class="alert alert-warning items-start">
			<TriangleAlert class="mt-0.5 h-4 w-4" />
			<div>
				<p class="font-medium">Some questions need a look:</p>
				<ul class="mt-1 list-disc pl-5 text-sm">
					{#each data.warnings as w (w)}<li>{w}</li>{/each}
				</ul>
			</div>
		</div>
	{/if}

	{#if data.invites.length}
		{@const live = data.invites.filter((i) => !i.revoked)}
		<details class="rounded-box border border-base-300 bg-base-100 text-sm">
			<summary class="flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3">
				<span>
					<strong>{live.length - data.notAnswered.length} of {live.length}</strong>
					invited {live.length === 1 ? 'person has' : 'people have'} answered.
				</span>
				{#if data.notAnswered.length}
					<span class="truncate text-base-content/60" title={data.notAnswered.join(', ')}
						>Waiting on {data.notAnswered.slice(0, 3).join(', ')}{data.notAnswered.length > 3
							? ` and ${data.notAnswered.length - 3} more`
							: ''}.</span
					>
					<form
						method="POST"
						action={act('invite')}
						class="ml-auto"
						use:enhance={() =>
							async ({ result, update }) => {
								await update({ reset: false });
								if (result.type === 'success') say(`Sent ${result.data?.invited} reminders.`);
							}}
					>
						<input type="hidden" name="remind" value="1" />
						<button class="btn btn-sm">Remind {data.notAnswered.length}</button>
					</form>
				{/if}
			</summary>
			<ul class="divide-y divide-base-300 border-t border-base-300" aria-label="Invited people">
				{#each data.invites as i (i.id)}
					<li class="flex items-center gap-3 px-4 py-2">
						<span class="min-w-0 flex-1 truncate {i.revoked ? 'line-through opacity-50' : ''}"
							>{i.email}</span
						>
						{#if i.revoked}
							<span class="text-xs text-base-content/60">Link revoked</span>
						{:else if i.answered}
							<span class="badge badge-success badge-sm">Answered</span>
						{:else}
							<span class="text-xs text-base-content/60"
								>{i.remindedAt ? 'Reminded' : i.sentAt ? 'Sent' : 'Not sent'}</span
							>
						{/if}
						{#if !i.revoked}
							<form
								method="POST"
								action={act('revoke')}
								use:enhance={() =>
									async ({ result, update }) => {
										await update({ reset: false });
										if (result.type === 'success') say(`Revoked the link for ${i.email}.`);
									}}
							>
								<input type="hidden" name="invite" value={i.id} />
								<button class="btn btn-ghost btn-xs" aria-label="Revoke the link for {i.email}"
									>Revoke</button
								>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		</details>
	{/if}

	<div class="flex flex-wrap items-center gap-3">
		<div role="tablist" aria-label="Responses" class="tabs tabs-box tabs-sm">
			{#each tabs as t (t.view)}
				<a
					role="tab"
					href={link({ view: t.view === 'inbox' ? null : t.view, r: null })}
					class="tab gap-1.5 {data.view === t.view ? 'tab-active' : ''}"
					aria-selected={data.view === t.view}
				>
					{t.label}
					{#if t.n !== null}<span class="text-xs opacity-60">{t.n}</span>{/if}
				</a>
			{/each}
		</div>
		{#if data.view !== 'summary'}
			<form method="GET" role="search" class="ml-auto flex items-center gap-2">
				{#if data.view !== 'inbox'}<input type="hidden" name="view" value={data.view} />{/if}
				<label class="input input-sm w-64">
					<Search class="h-4 w-4 opacity-50" />
					<input
						name="q"
						value={data.q}
						placeholder="Search answers or emails"
						aria-label="Search responses"
					/>
				</label>
			</form>
			<a
				class="btn btn-ghost btn-sm gap-1.5"
				href="{page.url.pathname}/export?view={data.view}"
				data-sveltekit-reload
			>
				<Download class="h-4 w-4" /> CSV
			</a>
		{/if}
	</div>

	{#if data.view === 'summary' && data.summary}
		<section class="grid gap-4 md:grid-cols-2" aria-label="Summary">
			{#each data.summary.questions as s (s.id)}
				<article class="rounded-box border border-base-300 bg-base-100 p-4">
					<h2 class="font-medium">{s.title}</h2>
					<p class="text-xs text-base-content/60">
						{s.answered} of {data.summary.total} answered{s.average !== undefined
							? ` · average ${s.average}`
							: ''}{s.type === 'number' && s.sum !== undefined ? ` · total ${s.sum}` : ''}
					</p>
					{#if s.counts}
						{@const max = Math.max(1, ...s.counts.map((c) => c.n))}
						<ul class="mt-3 space-y-1.5">
							{#each s.counts as c (c.label)}
								<li class="grid grid-cols-[minmax(0,8rem)_1fr_2rem] items-center gap-2 text-sm">
									<span class="truncate">{c.label}</span>
									<span class="h-2 rounded bg-base-200"
										><span class="block h-2 rounded bg-primary" style="width: {(c.n / max) * 100}%"
										></span></span
									>
									<span class="text-right tabular-nums">{c.n}</span>
								</li>
							{/each}
						</ul>
					{:else if s.grid?.length}
						<table class="table table-xs mt-2">
							<thead><tr><th></th><th>Column</th><th class="text-right">Total</th></tr></thead>
							<tbody>
								{#each s.grid as g, i (i)}
									<tr
										><td>{g.row}</td><td>{g.column}</td><td class="text-right tabular-nums"
											>{g.sum}</td
										></tr
									>
								{/each}
							</tbody>
						</table>
					{:else if s.samples?.length}
						<ul class="mt-2 space-y-1 text-sm text-base-content/80">
							{#each s.samples as t, i (i)}<li class="truncate">“{t}”</li>{/each}
						</ul>
					{/if}
				</article>
			{/each}
		</section>
	{:else}
		<div class="grid gap-4 {data.selected ? 'lg:grid-cols-[minmax(0,1fr)_26rem]' : ''}">
			<section class="min-w-0 rounded-box border border-base-300 bg-base-100">
				{#if selected.length}
					<form
						method="POST"
						class="flex flex-wrap items-center gap-2 border-b border-base-300 px-3 py-2"
						role="toolbar"
						aria-label="Bulk actions"
						use:enhance={changeEnhance}
					>
						{#each selected as id (id)}<input type="hidden" name="ids" value={id} />{/each}
						<span class="text-sm font-medium">{selected.length} selected</span>
						<button type="button" class="btn btn-ghost btn-xs" onclick={() => (selected = [])}
							>Clear</button
						>
						<span class="flex-1"></span>
						{#if data.view === 'inbox'}
							<button class="btn btn-sm gap-1" formaction={act('archive')}
								><Archive class="h-4 w-4" /> Archive</button
							>
						{:else if data.view === 'archived'}
							<button class="btn btn-sm gap-1" formaction={act('unarchive')}
								><ArchiveRestore class="h-4 w-4" /> Move to inbox</button
							>
						{/if}
						{#if data.view === 'trash'}
							<button class="btn btn-sm gap-1" formaction={act('restore')}
								><RotateCcw class="h-4 w-4" /> Restore</button
							>
							{#if purgeArmed}
								<button
									class="btn btn-error btn-sm"
									formaction={act('purge')}
									onclick={() => setTimeout(() => (purgeArmed = false))}
									>Click again to delete for good</button
								>
							{:else}
								<button
									type="button"
									class="btn btn-ghost btn-sm text-error"
									onclick={() => (purgeArmed = true)}>Delete for good</button
								>
							{/if}
						{:else}
							<button class="btn btn-ghost btn-sm gap-1 text-error" formaction={act('delete')}
								><Trash2 class="h-4 w-4" /> Delete</button
							>
						{/if}
					</form>
				{/if}

				{#if !data.rows.length}
					<div class="p-10 text-center text-base-content/60">
						{#if data.q}No responses match “{data.q}”.
						{:else if data.view === 'archived'}Nothing archived. Archive a response to take it out
							of the inbox without deleting it.
						{:else if data.view === 'trash'}The trash is empty.
						{:else}No responses yet. Share the form link or invite people.{/if}
					</div>
				{:else}
					<div class="overflow-x-auto">
						<table class="table table-sm" aria-label="Responses list">
							<thead>
								<tr>
									<th class="w-8">
										<input
											type="checkbox"
											class="checkbox checkbox-xs rounded-sm"
											aria-label="Select all responses"
											checked={allChecked}
											onchange={(e) =>
												(selected = e.currentTarget.checked ? data.rows.map((r) => r.id) : [])}
										/>
									</th>
									<th>From</th>
									{#each data.columns as c (c.id)}<th class="max-w-48 truncate">{c.title}</th
										>{/each}
									<th>Submitted</th>
								</tr>
							</thead>
							<tbody>
								{#each data.rows as r (r.id)}
									<tr
										class="hover:bg-base-200/50 {data.selected?.id === r.id ? 'bg-primary/5' : ''}"
									>
										<td>
											<input
												type="checkbox"
												class="checkbox checkbox-xs rounded-sm"
												aria-label="Select response from {r.email ?? 'anonymous'}"
												checked={selected.includes(r.id)}
												onchange={(e) =>
													(selected = e.currentTarget.checked
														? [...selected, r.id]
														: selected.filter((x) => x !== r.id))}
											/>
										</td>
										<td>
											<a
												href={link({ r: r.id, page: String(data.page) })}
												class="font-medium hover:underline"
												data-sveltekit-noscroll
											>
												{r.email ?? r.name ?? 'Anonymous'}
											</a>
										</td>
										{#each r.cells as cell, i (i)}<td class="max-w-48 truncate" title={cell}
												>{cell}</td
											>{/each}
										<td class="whitespace-nowrap text-base-content/70">
											{formatDateTime(new Date(r.createdAt))}
											{#if r.updatedAt !== r.createdAt}<span class="badge badge-ghost badge-xs"
													>edited</span
												>{/if}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					<div
						class="flex items-center justify-between border-t border-base-300 px-3 py-2 text-sm text-base-content/70"
					>
						<span>Showing {from} to {to} of {data.total}</span>
						<div class="join">
							<a
								class="btn btn-ghost btn-xs join-item {data.page <= 1 ? 'btn-disabled' : ''}"
								href={link({ page: String(data.page - 1) })}
								aria-label="Previous page">‹</a
							>
							<a
								class="btn btn-ghost btn-xs join-item {to >= data.total ? 'btn-disabled' : ''}"
								href={link({ page: String(data.page + 1) })}
								aria-label="Next page">›</a
							>
						</div>
					</div>
				{/if}
			</section>

			{#if data.selected}
				{@const s = data.selected}
				<aside class="rounded-box border border-base-300 bg-base-100 p-4" aria-label="Response">
					<div class="flex items-start gap-2">
						<div class="min-w-0 flex-1">
							<h2 class="truncate font-semibold">{s.email ?? s.name ?? 'Anonymous'}</h2>
							<p class="text-xs text-base-content/60">
								Sent {formatDateTime(new Date(s.createdAt))}{s.updatedAt !== s.createdAt
									? ` · changed ${formatDateTime(new Date(s.updatedAt))}`
									: ''}
								{#if s.deleted}· <span class="text-error">In the trash</span>{:else if s.archived}·
									Archived{/if}
							</p>
						</div>
						<a
							href={link({ r: null, page: String(data.page) })}
							class="btn btn-ghost btn-xs btn-square"
							aria-label="Close response"
							data-sveltekit-noscroll><X class="h-4 w-4" /></a
						>
					</div>

					<form method="POST" class="mt-3 flex flex-wrap gap-2" use:enhance={changeEnhance}>
						<input type="hidden" name="ids" value={s.id} />
						{#if s.deleted}
							<button class="btn btn-sm gap-1" formaction={act('restore')}
								><RotateCcw class="h-4 w-4" /> Restore</button
							>
						{:else}
							{#if s.archived}
								<button class="btn btn-sm gap-1" formaction={act('unarchive')}
									><ArchiveRestore class="h-4 w-4" /> Move to inbox</button
								>
							{:else}
								<button class="btn btn-sm gap-1" formaction={act('archive')}
									><Archive class="h-4 w-4" /> Archive</button
								>
							{/if}
							<button class="btn btn-ghost btn-sm gap-1 text-error" formaction={act('delete')}
								><Trash2 class="h-4 w-4" /> Delete</button
							>
						{/if}
					</form>

					{#if Object.keys(s.hidden).length}
						<p class="mt-3 text-xs text-base-content/60">
							{#each Object.entries(s.hidden) as [k, v] (k)}<span class="mr-2"
									><code>{k}</code> {v}</span
								>{/each}
						</p>
					{/if}

					<dl class="mt-4 space-y-4">
						{#each data.questions as qq (qq.id)}
							{@const a = s.answers[qq.id]}
							<div>
								<dt class="text-xs font-medium text-base-content/60">{qq.title}</dt>
								<dd class="mt-1 text-sm">
									{#if a === undefined}
										<span class="text-base-content/40">No answer</span>
									{:else if qq.type === 'grid' && Array.isArray(a)}
										<div class="overflow-x-auto">
											<table class="table table-xs">
												<thead
													><tr
														>{#if qq.rows.length}<th></th>{/if}{#each qq.columns as c (c)}<th
																>{c}</th
															>{/each}</tr
													></thead
												>
												<tbody>
													{#each a as row, i (i)}
														{@const cells = row as Record<string, unknown>}
														<tr>
															{#if qq.rows.length}<th>{cells._row}</th>{/if}
															{#each qq.columns as c (c)}<td class="tabular-nums"
																	>{cells[c] ?? ''}</td
																>{/each}
														</tr>
													{/each}
												</tbody>
											</table>
										</div>
									{:else if qq.type === 'file' && Array.isArray(a)}
										<ul>
											{#each a as f, i (i)}
												{@const file = f as { key: string; name: string }}
												<li>
													<a
														class="link"
														href="{page.url.pathname}/file?key={encodeURIComponent(file.key)}"
														data-sveltekit-reload>{file.name}</a
													>
												</li>
											{/each}
										</ul>
									{:else}
										{s.text[qq.title] ?? String(a)}
									{/if}
								</dd>
							</div>
						{/each}
					</dl>
				</aside>
			{/if}
		</div>
	{/if}
</div>

<dialog
	bind:this={inviteDialog}
	class="modal"
	aria-label="Invite people"
	{@attach (d) => {
		// A form just made from a sheet arrives with ?invite=1: open straight to sending it.
		if (untrack(() => page.url.searchParams.get('invite')) === '1') d.showModal();
	}}
>
	<div class="modal-box">
		<h3 class="text-lg font-semibold">Invite people</h3>
		<p class="mt-1 text-sm text-base-content/70">
			Each person gets their own link by email, and their answers are filed under their address.
			This page then shows who has answered, and Remind emails only the rest.
		</p>
		<form
			method="POST"
			action={act('invite')}
			class="mt-4"
			use:enhance={() => {
				sendingInvites = true;
				return async ({ result, update }) => {
					await update({ reset: result.type === 'success' });
					sendingInvites = false;
					if (result.type === 'success') {
						inviteDialog?.close();
						const n = Number(result.data?.invited);
						say(`Sent ${n} ${n === 1 ? 'invite' : 'invites'}.`);
					}
				};
			}}
		>
			<textarea
				name="emails"
				rows="5"
				class="textarea w-full"
				aria-label="Emails to invite"
				placeholder="One email per line, or separated by commas"
				>{data.suggested.join('\n')}</textarea
			>
			{#if form?.message}<p class="mt-2 text-sm text-error" role="alert">{form.message}</p>{/if}
			<div class="modal-action">
				<button type="button" class="btn btn-ghost" onclick={() => inviteDialog?.close()}
					>Cancel</button
				>
				<button class="btn btn-primary" disabled={sendingInvites}>
					{#if sendingInvites}<span class="loading loading-spinner loading-xs"></span>{/if}
					Send invites
				</button>
			</div>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>close</button></form>
</dialog>

{#if toast}
	<div class="toast toast-end z-50">
		<div class="alert alert-success" role="status">{toast}</div>
	</div>
{/if}
