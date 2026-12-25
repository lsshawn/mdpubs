<script lang="ts">
	import { Blocks, History, Plus, Trash2 } from 'lucide-svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type Block = PageData['blocks'][number];
	type Version = {
		version: number;
		description: string;
		content: string;
		createdAt: string;
		createdBy: string | null;
	};

	const api = (path = '') => `/api/orgs/${data.org.slug}/blocks${path}`;

	let blocks = $state<Block[]>(data.blocks);

	// The open block lives in the URL (?block=letterhead, or ?block=new).
	let selected = $derived(page.url.searchParams.get('block') ?? blocks[0]?.name ?? 'new');
	let isNew = $derived(selected === 'new' || !blocks.some((b) => b.name === selected));

	// The draft being edited. Reset whenever another block is opened (see open()).
	let name = $state('');
	let description = $state('');
	let content = $state('');
	let previewHtml = $state('');
	let saving = $state(false);
	let msg = $state<{ type: 'success' | 'error'; text: string } | null>(null);
	let versions = $state<Version[] | null>(null);
	let loadedFor = $state<string | null>(null);

	let dirty = $derived.by(() => {
		const b = blocks.find((x) => x.name === selected);
		if (!b) return content.length > 0 || name.length > 0;
		return b.content !== content || b.description !== description;
	});

	// A block named *-css is a stylesheet: notes ask for it in their frontmatter.
	let blockName = $derived((isNew ? name : selected) || 'name');
	let isCss = $derived(blockName.endsWith('-css'));
	let dropped = $state<string[]>([]);
	let marker = $derived(
		isCss ? `mdpubs-style: ${blockName.slice(0, -4)}` : `<!-- mdpubs-block: ${blockName} -->`
	);
	let slots = $derived([
		...new Set([...content.matchAll(/\{\{\s*([a-zA-Z0-9_-]+)/g)].map((m) => m[1]))
	]);

	function fill(target: string) {
		const b = blocks.find((x) => x.name === target);
		name = b?.name ?? '';
		description = b?.description ?? '';
		content = b?.content ?? '';
		versions = null;
		msg = null;
		loadedFor = target;
		renderPreview();
	}

	// First paint and every ?block= change (links, back/forward): load the
	// selected block into the draft.
	afterNavigate(() => {
		if (loadedFor !== selected) fill(selected);
	});

	function open(target: string) {
		if (dirty && !confirm('Discard unsaved changes?')) return;
		const url = new URL(page.url.href);
		url.searchParams.set('block', target);
		goto(url, { replace: true });
	}

	let previewTimer: ReturnType<typeof setTimeout> | undefined;
	function renderPreview() {
		clearTimeout(previewTimer);
		previewTimer = setTimeout(async () => {
			if (!content.trim()) {
				dropped = [];
				previewHtml = '';
				return;
			}
			const res = await fetch(api(), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content, css: isCss })
			});
			if (!res.ok) return;
			const r = await res.json();
			previewHtml = r.html ?? '';
			dropped = r.dropped ?? [];
		}, 250);
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		const target = isNew ? name.trim() : selected;
		if (!target) return;
		saving = true;
		msg = null;
		try {
			const res = await fetch(api(`/${encodeURIComponent(target)}`), {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content, description })
			});
			const r = await res.json();
			if (!res.ok) {
				msg = { type: 'error', text: r.error ?? 'Could not save.' };
				return;
			}
			blocks = [...blocks.filter((b) => b.name !== r.name), r].sort((a, b) =>
				a.name.localeCompare(b.name)
			);
			msg = { type: 'success', text: `Saved as version ${r.version}.` };
			versions = null;
			if (isNew) {
				loadedFor = r.name;
				open(r.name);
			}
		} finally {
			saving = false;
		}
	}

	async function remove() {
		if (
			!confirm(
				`Delete "${selected}"? Drafts using it will show nothing in its place. Signed documents keep the version they were signed with.`
			)
		)
			return;
		const res = await fetch(api(`/${encodeURIComponent(selected)}`), { method: 'DELETE' });
		if (res.ok) {
			blocks = blocks.filter((b) => b.name !== selected);
			loadedFor = null;
			open(blocks[0]?.name ?? 'new');
		} else {
			msg = { type: 'error', text: (await res.json()).error ?? 'Could not delete.' };
		}
	}

	async function showHistory() {
		const res = await fetch(api(`/${encodeURIComponent(selected)}?versions=1`));
		if (res.ok) versions = (await res.json()).versions;
	}

	function restore(v: Version) {
		content = v.content;
		description = v.description;
		msg = { type: 'success', text: `Loaded version ${v.version}. Save to make it current.` };
		renderPreview();
	}
</script>

<svelte:head><title>Blocks · {data.org.name} | MdPubs</title></svelte:head>

<div class="mx-auto max-w-6xl">
	<h1 class="flex items-center gap-2 text-2xl font-bold">
		<Blocks class="h-6 w-6 text-primary" /> Blocks
	</h1>
	<p class="mt-1 mb-6 max-w-2xl text-sm text-base-content/60">
		Reusable pieces for {data.org.name} documents: a letterhead, payment terms, a signature block. Put
		the marker on its own line in any note filed under
		<code class="rounded bg-base-200 px-1">mdpubs-company: {data.org.slug}</code>. Editing a block
		updates every draft that uses it. Signed documents keep the version they were signed with.
	</p>

	<div class="grid gap-6 lg:grid-cols-[14rem_1fr]">
		<!-- Block list -->
		<nav class="flex flex-col gap-1" aria-label="Blocks">
			{#each blocks as b (b.name)}
				<button
					class="rounded-lg px-3 py-2 text-left hover:bg-base-200 {selected === b.name
						? 'bg-base-200 font-medium'
						: ''}"
					onclick={() => open(b.name)}
				>
					<div class="truncate text-sm">{b.name}</div>
					{#if b.description}
						<div class="truncate text-xs text-base-content/50">{b.description}</div>
					{/if}
				</button>
			{/each}
			<button
				class="btn mt-2 justify-start btn-ghost btn-sm {isNew ? 'btn-active' : ''}"
				onclick={() => open('new')}
			>
				<Plus class="h-4 w-4" /> New block
			</button>
		</nav>

		<!-- Editor + preview -->
		<form class="min-w-0" onsubmit={save}>
			<div class="grid gap-3 sm:grid-cols-[1fr_2fr]">
				<label class="flex flex-col gap-1">
					<span class="text-sm font-medium">Name</span>
					{#if isNew}
						<input
							class="input input-bordered"
							bind:value={name}
							oninput={renderPreview}
							placeholder="payment-terms"
							pattern="[a-z0-9]([a-z0-9\-]*[a-z0-9])?"
							required
						/>
					{:else}
						<input class="input input-bordered" value={selected} disabled />
					{/if}
				</label>
				<label class="flex flex-col gap-1">
					<span class="text-sm font-medium">When to use it</span>
					<input
						class="input input-bordered"
						bind:value={description}
						maxlength="300"
						placeholder="Top of every client letter, proposal and LoE"
					/>
				</label>
			</div>

			<div class="mt-3 flex flex-wrap items-center gap-2 text-sm">
				<span class="text-base-content/60">{isCss ? 'Use it in the frontmatter with' : 'Use it with'}</span>
				<code class="rounded bg-base-200 px-2 py-1 select-all">{marker}</code>
				{#if slots.length && !isCss}
					<span class="text-base-content/60">
						Parameters: {slots.map((s) => `${s}="…"`).join(' ')}
					</span>
				{/if}
			</div>

			<div class="mt-3 grid gap-4 xl:grid-cols-2">
				<label class="flex flex-col gap-1">
					<span class="text-sm font-medium">{isCss ? 'CSS' : 'Markdown or HTML'}</span>
					<textarea
						class="textarea textarea-bordered min-h-[28rem] font-mono text-xs leading-relaxed"
						bind:value={content}
						oninput={renderPreview}
						spellcheck="false"
						placeholder={'<div style="border-left:4px solid #00C853;padding:12px">\n  **{{title|Note}}**: {{text}}\n</div>'}
					></textarea>
					<span class="text-xs text-base-content/50">
						{#if isCss}
							Applies only inside the document. Images and fonts must be hosted on mdpubs.
						{:else}
						<code>{'{{name}}'}</code> or <code>{'{{name|default}}'}</code> is filled from the marker's
						parameters, as plain text. Scripts and styles are removed, same as in a note. End
							the name in <code>-css</code> to make a stylesheet.
						{/if}
					</span>
				</label>
				<div class="flex min-w-0 flex-col gap-1">
					<span class="text-sm font-medium">{isCss ? 'Check' : 'Preview'}</span>
					<div
						class="prose min-h-[28rem] max-w-none overflow-auto rounded-lg border border-base-300 bg-base-100 p-6"
					>
						{#if isCss}
							{#if dropped.length}
								<p>These parts won't apply:</p>
								<ul>
									{#each dropped as d, i (i)}<li><code>{d}</code></li>{/each}
								</ul>
							{:else}
								<p class="text-base-content/60">Every rule applies.</p>
							{/if}
						{:else if previewHtml}
							<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized server-side -->
							{@html previewHtml}
						{:else}
							<p class="text-base-content/40">Nothing to show yet.</p>
						{/if}
					</div>
				</div>
			</div>

			<div class="mt-4 flex flex-wrap items-center gap-2">
				<button class="btn btn-primary" disabled={saving || !dirty}>
					{#if saving}<span class="loading loading-sm loading-spinner"></span>{/if}
					{isNew ? 'Create block' : 'Save'}
				</button>
				{#if !isNew}
					<button type="button" class="btn btn-ghost" onclick={showHistory}>
						<History class="h-4 w-4" /> History
					</button>
					{#if data.canDelete}
						<button type="button" class="btn text-error btn-ghost" onclick={remove}>
							<Trash2 class="h-4 w-4" /> Delete
						</button>
					{/if}
				{/if}
				{#if msg}
					<span class="text-sm {msg.type === 'error' ? 'text-error' : 'text-success'}">
						{msg.text}
					</span>
				{/if}
			</div>

			{#if versions}
				<section class="mt-6 rounded-lg border border-base-300 p-4">
					<h2 class="mb-3 text-sm font-semibold">Versions</h2>
					<div class="flex flex-col gap-1">
						{#each versions as v (v.version)}
							<div class="flex items-center justify-between gap-2 text-sm">
								<span>
									v{v.version} · {v.createdAt} UTC{v.createdBy ? ` · ${v.createdBy}` : ''}
								</span>
								<button type="button" class="btn btn-ghost btn-xs" onclick={() => restore(v)}>
									Load
								</button>
							</div>
						{/each}
					</div>
				</section>
			{/if}
		</form>
	</div>
</div>
