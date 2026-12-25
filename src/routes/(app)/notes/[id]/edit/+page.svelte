<script lang="ts">
	import 'katex/dist/katex.min.css';
	import { resolve } from '$app/paths';
	import { beforeNavigate, invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { noteClass } from '#lib/helpers/note-prose.js';
	import { formatDateTime } from '#lib/helpers/index.js';
	import { isSheet } from '#lib/sheet/markdown.js';
	import { isView } from '#lib/records.js';
	import PinButton from '#lib/components/PinButton.svelte';
	import { isForm } from '#lib/form/schema.js';
	import { onMount } from 'svelte';
	import { watchEmbedHeights } from '#lib/helpers/embed-frames.js';
	import { LiveRoom } from '#lib/live/room.svelte.js';
	import LivePresence from '#lib/live/LivePresence.svelte';

	let { data } = $props();
	let pinnedHere = $derived(
		((page.data.pinned ?? []) as { id: string }[]).some((p) => p.id === data.note.publicId)
	);

	// Readers of the published note see you editing; you see who is reading.
	let live = $state<LiveRoom | null>(null);
	onMount(() => {
		if (!data.live) return;
		const room = new LiveRoom(data.live.url);
		room.connect();
		live = room;
		return () => room.close();
	});

	/**
	 * The editor's source of truth is this string. It is plain markdown text —
	 * deliberately NOT a rich document model — so nothing here can rewrite or
	 * mangle what the nvim plugin synced. The preview is a pure function of it.
	 *
	 * Seeded from `data` on purpose (hence the state_referenced_locally suppressions):
	 * this is the draft buffer, and a later reload of `data` must NOT clobber what
	 * the author has typed since.
	 */
	// svelte-ignore state_referenced_locally
	let content = $state(data.note.content);
	/** The last text we know the server has, used to decide if a save is needed. */
	// svelte-ignore state_referenced_locally
	let savedContent = $state(data.note.content);
	// svelte-ignore state_referenced_locally
	let title = $state(data.note.title);

	let textarea: HTMLTextAreaElement | undefined = $state();
	let previewEl: HTMLElement | undefined = $state();
	// <!-- mdpubs-embed --> frames in the preview fit their content.
	onMount(() => watchEmbedHeights(() => previewEl));

	let dirty = $derived(content !== savedContent);

	type SaveState = 'idle' | 'saving' | 'saved' | 'error';
	let saveState = $state<SaveState>('idle');
	let saveError = $state<string | null>(null);
	let lastSavedAt = $state<Date | null>(null);

	// Rendered with the page (see +page.server.ts), so view mode paints at once.
	// svelte-ignore state_referenced_locally
	let previewHtml = $state(data.html);
	// The company stylesheet (mdpubs-style) and whether the note is raw (mdpubs-raw).
	let previewCss = $state(data.css);
	let previewFm = $state<Record<string, unknown>>(data.frontmatter);
	/** The text previewHtml was rendered from: no re-render until it changes. */
	// svelte-ignore state_referenced_locally
	let renderedContent = data.note.content;
	let previewError = $state<string | null>(null);
	let rendering = $state(false);

	let uploading = $state(0);
	let uploadError = $state<string | null>(null);
	let dragOver = $state(false);

	/** Live preview vs. raw HTML source of the rendered output. */
	let showSource = $state(false);
	/** On narrow screens the panes stack; this picks which one is showing. */
	let mobilePane = $state<'write' | 'preview'>('write');

	/**
	 * View reads the note; edit slides the editor in on the left, beside the
	 * preview on wide screens. Kept in `?mode=` so a link can open either. Only
	 * the author gets edit. Switching is a shallow URL change, not a navigation:
	 * nothing reloads and the unsaved-changes guard doesn't fire.
	 */
	// svelte-ignore state_referenced_locally
	let mode = $state<'view' | 'edit'>(
		data.canEdit && page.url.searchParams.get('mode') === 'edit' ? 'edit' : 'view'
	);
	function setMode(next: 'view' | 'edit') {
		if (next === mode || (next === 'edit' && !data.canEdit)) return;
		mode = next;
		const url = new URL(page.url.href);
		if (next === 'edit') url.searchParams.set('mode', 'edit');
		else url.searchParams.delete('mode');
		replaceState(url, page.state);
		if (next === 'edit') requestAnimationFrame(() => textarea?.focus({ preventScroll: true }));
	}

	const AUTOSAVE_MS = 1500;
	const PREVIEW_MS = 250;

	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let previewTimer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * Serialise saves. Two debounced saves could otherwise overlap and land out of
	 * order, letting an older body win. While one is in flight we mark that another
	 * is wanted and fire it on completion.
	 */
	let saveInFlight = false;
	let saveQueued = false;

	/** Suggestions read as prose: a link shows as its text. */
	const prose = (md: string) =>
		md.replace(/\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)/g, '$1');
	let settling = $state<string | null>(null);
	let suggestionError = $state<string | null>(null);
	async function settle(id: string, action: 'accept' | 'dismiss') {
		if (action === 'accept' && dirty) {
			suggestionError = 'Save your changes first, then accept.';
			return;
		}
		settling = id;
		suggestionError = null;
		const res = await fetch(`/notes/${data.note.publicId}/suggestions`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ suggestion: id, action })
		});
		if (!res.ok) suggestionError = (await res.json().catch(() => null))?.message ?? 'That failed.';
		await invalidateAll();
		if (res.ok && action === 'accept') {
			content = data.note.content;
			savedContent = data.note.content;
		}
		settling = null;
	}

	async function save({ silent }: { silent: boolean }) {
		if (data.locked || !data.canEdit) return;
		if (saveInFlight) {
			saveQueued = true;
			return;
		}
		// Snapshot what we're about to persist: `content` can change mid-request.
		const body = content;
		if (body === savedContent && silent) return;

		saveInFlight = true;
		saveState = 'saving';
		saveError = null;

		try {
			// ?silent=true skips the note_versions row for autosaves so the history
			// stays meaningful revisions rather than keystroke snapshots. An explicit
			// save (Cmd+S / Save button) omits it and does create a version.
			const res = await fetch(`/api/notes/${data.note.publicId}${silent ? '?silent=true' : ''}`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content: body })
			});

			if (!res.ok) {
				const payload = await res.json().catch(() => ({}));
				throw new Error(payload.error || `Save failed (${res.status})`);
			}

			const updated = await res.json();
			savedContent = body;
			// The server fills linked values from their sources. Show them, unless
			// the author has typed since.
			if (typeof updated?.content === 'string' && updated.content !== body && content === body) {
				content = updated.content;
				savedContent = updated.content;
			}
			// The server re-reads `title:` from frontmatter on every update, so the
			// heading follows what the document actually declares.
			if (updated?.title) title = updated.title;
			lastSavedAt = new Date();
			saveState = 'saved';
		} catch (e) {
			saveState = 'error';
			saveError = e instanceof Error ? e.message : 'Save failed';
		} finally {
			saveInFlight = false;
			if (saveQueued) {
				saveQueued = false;
				void save({ silent: true });
			}
		}
	}

	async function renderPreview() {
		const body = content;
		rendering = true;
		try {
			// Rendered server-side through the SAME chain as the published page, so
			// the preview can't drift from what readers will see.
			const res = await fetch(`/api/notes/${data.note.publicId}/preview`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ content: body })
			});
			const payload = await res.json().catch(() => ({}));
			if (!res.ok) {
				// 422 is an expected state while typing (e.g. a half-written frontmatter
				// fence). Keep the last good HTML on screen and show the reason.
				previewError = payload.error || `Preview failed (${res.status})`;
				return;
			}
			previewHtml = payload.html ?? '';
			previewCss = payload.css ?? '';
			previewFm = payload.frontmatter ?? {};
			renderedContent = body;
			previewError = null;
		} catch (e) {
			previewError = e instanceof Error ? e.message : 'Preview failed';
		} finally {
			rendering = false;
		}
	}

	/**
	 * Drive both debounces off content changes. Reading `content` is what
	 * subscribes this effect; the timers are cleared on re-run so only the last
	 * keystroke in a burst schedules work.
	 */
	$effect(() => {
		void content;

		clearTimeout(previewTimer);
		if (data.canEdit && content !== renderedContent) {
			previewTimer = setTimeout(renderPreview, PREVIEW_MS);
		}

		if (!data.locked && data.canEdit && content !== savedContent) {
			clearTimeout(saveTimer);
			saveTimer = setTimeout(() => void save({ silent: true }), AUTOSAVE_MS);
		}

		return () => {
			clearTimeout(previewTimer);
			clearTimeout(saveTimer);
		};
	});

	/** Warn before losing unsaved text — both in-app and on tab close. */
	beforeNavigate(({ cancel, shallow, type }) => {
		if (shallow && type === 'goto') return;
		if (!dirty) return;
		if (!confirm('You have unsaved changes. Leave anyway?')) cancel();
	});

	$effect(() => {
		if (!dirty) return;
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			// Required for Chrome to show the native prompt.
			e.returnValue = '';
		};
		window.addEventListener('beforeunload', onBeforeUnload);
		return () => window.removeEventListener('beforeunload', onBeforeUnload);
	});

	function onKeydown(e: KeyboardEvent) {
		if (mode !== 'edit') return;
		// Cmd/Ctrl+S — explicit save, which DOES create a version.
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			clearTimeout(saveTimer);
			void save({ silent: false });
			return;
		}
		// Tab indents instead of leaving the textarea — this is a code-ish surface.
		if (e.key === 'Tab' && textarea) {
			e.preventDefault();
			insertAtCursor('\t');
		}
	}

	/** Replace the selection with `text`, then restore a sensible caret. */
	function insertAtCursor(text: string, selectInserted = false) {
		if (!textarea) {
			content += text;
			return;
		}
		const start = textarea.selectionStart;
		const end = textarea.selectionEnd;
		content = content.slice(0, start) + text + content.slice(end);
		const caret = selectInserted ? start : start + text.length;
		const caretEnd = start + text.length;
		// Wait for the bound value to flush before moving the caret.
		requestAnimationFrame(() => {
			textarea?.focus();
			textarea?.setSelectionRange(caret, caretEnd);
		});
	}

	/**
	 * Wrap the selection in `before`/`after` (bold, italic, code). With nothing
	 * selected, insert the markers and place the caret between them.
	 */
	function wrapSelection(before: string, after = before) {
		if (!textarea) return;
		const start = textarea.selectionStart;
		const end = textarea.selectionEnd;
		const selected = content.slice(start, end);
		content = content.slice(0, start) + before + selected + after + content.slice(end);
		const caret = start + before.length;
		requestAnimationFrame(() => {
			textarea?.focus();
			textarea?.setSelectionRange(caret, caret + selected.length);
		});
	}

	/** Prefix every line of the selection (lists, quotes, headings). */
	function prefixLines(prefix: string) {
		if (!textarea) return;
		const start = textarea.selectionStart;
		const end = textarea.selectionEnd;
		const lineStart = content.lastIndexOf('\n', start - 1) + 1;
		const lineEnd = content.indexOf('\n', end) === -1 ? content.length : content.indexOf('\n', end);
		const block = content.slice(lineStart, lineEnd);
		const prefixed = block
			.split('\n')
			.map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : prefix + l))
			.join('\n');

		content = content.slice(0, lineStart) + prefixed + content.slice(lineEnd);
		requestAnimationFrame(() => {
			textarea?.focus();
			textarea?.setSelectionRange(lineStart, lineStart + prefixed.length);
		});
	}

	/**
	 * Upload one file and insert a reference at the caret.
	 *
	 * The endpoint returns an absolute R2 URL and we insert that directly, rather
	 * than a local filename resolved via imageMap — an absolute URL needs no map
	 * entry, so a paste can never race an in-flight autosave into a broken image.
	 */
	async function uploadAndInsert(file: File) {
		uploading++;
		uploadError = null;
		// A placeholder marks the spot so the caret can move on while bytes upload.
		const token = `![uploading ${file.name}…]()`;
		insertAtCursor(token);

		try {
			const form = new FormData();
			form.append('file', file);
			const res = await fetch(`/api/notes/${data.note.publicId}/assets`, {
				method: 'POST',
				body: form
			});
			const payload = await res.json().catch(() => ({}));
			if (!res.ok) throw new Error(payload.error || `Upload failed (${res.status})`);

			// Video renders as <video> by the shared renderer when the path ends in a
			// video extension, so image syntax is correct for both kinds.
			const alt = payload.kind === 'video' ? 'video' : file.name.replace(/\.[^.]+$/, '');
			const markdown = `![${alt}](${payload.url})`;
			content = content.replace(token, markdown);
		} catch (e) {
			uploadError = e instanceof Error ? e.message : 'Upload failed';
			// Leave no dead placeholder behind.
			content = content.replace(token, '');
		} finally {
			uploading--;
		}
	}

	function filesFrom(list: FileList | null | undefined): File[] {
		if (!list) return [];
		return Array.from(list).filter(
			(f) => f.type.startsWith('image/') || f.type.startsWith('video/')
		);
	}

	function onPaste(e: ClipboardEvent) {
		if (data.locked) return;
		const files = filesFrom(e.clipboardData?.files);
		if (files.length === 0) return; // plain text paste — let the browser handle it
		e.preventDefault();
		for (const f of files) void uploadAndInsert(f);
	}

	function onDrop(e: DragEvent) {
		dragOver = false;
		if (data.locked) return;
		const files = filesFrom(e.dataTransfer?.files);
		if (files.length === 0) return;
		e.preventDefault();
		for (const f of files) void uploadAndInsert(f);
	}

	function pickFiles() {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = 'image/*,video/*';
		input.multiple = true;
		input.onchange = () => {
			for (const f of filesFrom(input.files)) void uploadAndInsert(f);
		};
		input.click();
	}

	/** Keep the preview roughly aligned with the caret as you scroll the source. */
	function syncScroll() {
		if (!textarea || !previewEl) return;
		const max = textarea.scrollHeight - textarea.clientHeight;
		if (max <= 0) return;
		const ratio = textarea.scrollTop / max;
		previewEl.scrollTop = ratio * (previewEl.scrollHeight - previewEl.clientHeight);
	}

	let statusText = $derived.by(() => {
		if (!data.canEdit) return 'Read only';
		if (data.locked) return 'Signed, read only';
		if (saveState === 'saving') return 'Saving…';
		if (saveState === 'error') return saveError ?? 'Save failed';
		if (dirty) return 'Unsaved changes';
		if (lastSavedAt) return `Saved ${formatDateTime(lastSavedAt)}`;
		return 'Up to date';
	});

	let wordCount = $derived(content.trim() ? content.trim().split(/\s+/).length : 0);
</script>

<svelte:head>
	{#if previewCss}
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- cleaned and scoped by cleanDocCss -->
		{@html `<style data-doc-css>${previewCss}</style>`}
	{/if}<title>{title || 'Untitled'}{mode === 'edit' ? ' · Edit' : ''}</title></svelte:head
>
<svelte:window on:keydown={onKeydown} />

<!--
	Layout stays put between modes. The header is the same row in both; the
	toolbar and editor notices live inside the editor pane, which slides in from
	the left (its width animates from 0), so the preview never jumps down. The
	preview keeps one reading width (max-w-4xl) in both modes.
-->
<div class="flex h-[calc(100vh-4rem)] flex-col">
	<header class="flex flex-wrap items-center gap-2 border-b border-base-300 px-4 py-2">
		<a href={resolve('/(app)/notes')} class="btn btn-ghost btn-sm" aria-label="Back to notes">←</a>

		<div class="min-w-0 flex-1">
			<h1 class="truncate text-sm font-semibold">{title || 'Untitled'}</h1>
			<p class="text-xs text-base-content/60">
				<span
					class:text-error={saveState === 'error'}
					class:text-warning={dirty && saveState !== 'error'}>{statusText}</span
				>
				<span class="mx-1">·</span>v{data.note.version}
				<span class="mx-1">·</span>{wordCount} words
				{#if uploading > 0}
					<span class="mx-1">·</span><span class="text-info"
						>Uploading {uploading} file{uploading === 1 ? '' : 's'}…</span
					>
				{/if}
			</p>
		</div>

		{#if isForm(content)}
			<a href="/f/{data.note.publicId}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm"
				>Open form</a
			>
			<a
				href={resolve('/(app)/notes/[id]/responses', { id: data.note.publicId })}
				class="btn btn-ghost btn-sm">Responses</a
			>
		{/if}
		{#if isSheet(content)}
			<a
				href={resolve('/(app)/notes/[id]/sheet', { id: data.note.publicId })}
				class="btn btn-ghost btn-sm">Open as sheet</a
			>
		{/if}
		{#if isView(content)}
			<a
				href={resolve('/(app)/notes/[id]/board', { id: data.note.publicId })}
				class="btn btn-ghost btn-sm">Open board</a
			>
		{/if}
		<PinButton id={data.note.publicId} pinned={pinnedHere} />

		{#if data.canEdit}
			<div class="join" role="group" aria-label="Mode">
				<button
					class="btn join-item btn-sm"
					class:btn-active={mode === 'view'}
					aria-pressed={mode === 'view'}
					onclick={() => setMode('view')}>View</button
				>
				<button
					class="btn join-item btn-sm"
					class:btn-active={mode === 'edit'}
					aria-pressed={mode === 'edit'}
					onclick={() => setMode('edit')}>Edit</button
				>
			</div>
		{/if}

		<!-- Write / Preview, in edit mode on screens too narrow for both side by side. -->
		{#if mode === 'edit'}
			<div class="join lg:hidden">
				<button
					class="btn join-item btn-sm"
					class:btn-active={mobilePane === 'write'}
					onclick={() => (mobilePane = 'write')}>Write</button
				>
				<button
					class="btn join-item btn-sm"
					class:btn-active={mobilePane === 'preview'}
					onclick={() => (mobilePane = 'preview')}>Preview</button
				>
			</div>
		{/if}

		{#if live}
			<LivePresence room={live} />
		{/if}
		<a
			href={resolve('/(public)/[id]', { id: data.note.publicId })}
			target="_blank"
			rel="noopener"
			class="btn btn-ghost btn-sm">Open page</a
		>
		{#if data.canEdit}
			<button
				class="btn btn-primary btn-sm"
				disabled={data.locked || saveState === 'saving' || !dirty}
				onclick={() => {
					clearTimeout(saveTimer);
					void save({ silent: false });
				}}
			>
				{saveState === 'saving' ? 'Saving…' : 'Save version'}
			</button>
		{/if}
	</header>

	{#if data.suggestions.length}
		<section
			aria-label="Suggested updates"
			class="max-h-72 overflow-y-auto border-b border-base-300 bg-info/5 px-4 py-3 text-sm"
		>
			<h2 class="font-semibold">Linked data changed. Want to update the text around it?</h2>
			{#if suggestionError}<p role="alert" class="mt-1 text-error">{suggestionError}</p>{/if}
			<ul class="mt-2 space-y-3">
				{#each data.suggestions as sug (sug.id)}
					<li aria-label="Suggestion" class="rounded-box border border-base-300 bg-base-100 p-3">
						<p class="text-xs text-base-content/60">{sug.reason}</p>
						<p class="mt-2 text-base-content/50 line-through">{prose(sug.oldText)}</p>
						<p class="mt-1">{prose(sug.newText)}</p>
						<div class="mt-2 flex gap-2">
							<button
								class="btn btn-primary btn-xs"
								disabled={settling !== null}
								onclick={() => settle(sug.id, 'accept')}>Accept</button
							>
							<button
								class="btn btn-ghost btn-xs"
								disabled={settling !== null}
								onclick={() => settle(sug.id, 'dismiss')}>Dismiss</button
							>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.linkedFrom.length}
		<nav
			aria-label="Linked from"
			class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-base-300 px-4 py-1.5 text-xs"
		>
			<span class="text-base-content/50">Linked from</span>
			{#each data.linkedFrom as l (l.id)}
				<a href={resolve('/(app)/notes/[id]/edit', { id: l.id })} class="link link-hover"
					>{l.title || 'Untitled'}</a
				>
			{/each}
		</nav>
	{/if}

	<div class="flex min-h-0 flex-1 overflow-hidden">
		<!-- Editor: slides in from the left in edit mode. -->
		<!--
			role="group" satisfies the a11y rule for a drag/drop container. The drop
			handler is a convenience only: the same upload is always reachable from the
			toolbar's Upload button and from paste, both of which are keyboard-usable.
		-->
		<section
			role="group"
			aria-label="Markdown source"
			aria-hidden={mode !== 'edit'}
			inert={mode !== 'edit'}
			class="relative flex min-h-0 shrink-0 flex-col overflow-hidden border-base-300 bg-base-100 transition-[width] duration-300 ease-out motion-reduce:transition-none {mode !==
			'edit'
				? 'w-0'
				: mobilePane === 'write'
					? 'w-full border-r lg:w-1/2'
					: 'w-0 lg:w-1/2 lg:border-r'}"
			ondragover={(e) => {
				e.preventDefault();
				dragOver = true;
			}}
			ondragleave={() => (dragOver = false)}
			ondrop={onDrop}
		>
			<!-- Fixed minimum width, so text doesn't rewrap on every frame of the slide. -->
			<div class="flex min-h-0 w-full min-w-[20rem] flex-1 flex-col">
				<div class="flex flex-wrap items-center gap-1 border-b border-base-300 px-3 py-1.5">
					{#if !data.locked}
						<button
							class="btn btn-ghost btn-xs font-bold"
							title="Bold (**)"
							onclick={() => wrapSelection('**')}>B</button
						>
						<button
							class="btn btn-ghost btn-xs italic"
							title="Italic (_)"
							onclick={() => wrapSelection('_')}>I</button
						>
						<button
							class="btn btn-ghost btn-xs font-mono"
							title="Inline code (`)"
							onclick={() => wrapSelection('`')}>&lt;/&gt;</button
						>
						<div class="mx-1 h-4 w-px bg-base-300"></div>
						<button class="btn btn-ghost btn-xs" title="Heading" onclick={() => prefixLines('## ')}
							>H2</button
						>
						<button
							class="btn btn-ghost btn-xs"
							title="Bullet list"
							onclick={() => prefixLines('- ')}>List</button
						>
						<button class="btn btn-ghost btn-xs" title="Quote" onclick={() => prefixLines('> ')}
							>Quote</button
						>
						<button
							class="btn btn-ghost btn-xs"
							title="Code block"
							onclick={() => insertAtCursor('\n```\n\n```\n')}>Block</button
						>
						<button
							class="btn btn-ghost btn-xs"
							title="Link"
							onclick={() => wrapSelection('[', '](url)')}>Link</button
						>
						<div class="mx-1 h-4 w-px bg-base-300"></div>
						<button class="btn btn-ghost btn-xs" title="Upload image or video" onclick={pickFiles}>
							Upload
						</button>
					{/if}
					<span class="ml-auto text-xs text-base-content/50">{rendering ? 'Rendering…' : ''}</span>
					<label class="flex cursor-pointer items-center gap-1 text-xs">
						<input type="checkbox" class="toggle toggle-xs" bind:checked={showSource} />
						HTML
					</label>
				</div>

				{#if data.locked}
					<div role="alert" class="alert alert-warning m-3 py-2">
						<span class="text-sm">
							This document has been signed, so its text is locked to preserve what the signers
							agreed to. Duplicate it to make a new version.
						</span>
					</div>
				{/if}
				{#if saveState === 'error' && saveError}
					<div role="alert" class="alert alert-error m-3 py-2">
						<span class="text-sm">{saveError}</span>
						<button class="btn btn-ghost btn-xs" onclick={() => void save({ silent: false })}
							>Retry</button
						>
					</div>
				{/if}
				{#if uploadError}
					<div role="alert" class="alert alert-error m-3 py-2">
						<span class="text-sm">{uploadError}</span>
						<button class="btn btn-ghost btn-xs" onclick={() => (uploadError = null)}
							>Dismiss</button
						>
					</div>
				{/if}
				{#if previewError}
					<div role="alert" class="alert alert-warning m-3 py-2">
						<span class="text-xs">{previewError}</span>
					</div>
				{/if}

				<textarea
					bind:this={textarea}
					bind:value={content}
					onpaste={onPaste}
					onscroll={syncScroll}
					readonly={data.locked}
					spellcheck="false"
					placeholder="# Start writing — markdown on the left, preview on the right."
					class="min-h-0 w-full flex-1 resize-none border-0 bg-base-100 p-4 font-mono text-sm leading-relaxed text-base-content focus:outline-none"
					class:opacity-60={data.locked}></textarea>
			</div>

			{#if dragOver && !data.locked}
				<div
					class="pointer-events-none absolute inset-2 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/10"
				>
					<span class="text-sm font-medium text-primary">Drop to upload</span>
				</div>
			{/if}
		</section>

		<!-- Preview: the note as readers see it. Same place and width in both modes. -->
		<section
			bind:this={previewEl}
			aria-label="Preview"
			class="min-h-0 min-w-0 flex-1 overflow-y-auto bg-base-100"
		>
			<div class="mx-auto max-w-4xl p-6 pb-24">
				{#if showSource && mode === 'edit'}
					<pre class="overflow-x-auto text-xs text-base-content"><code>{previewHtml}</code></pre>
				{:else}
					<!--
						Rendered by our own server-side pipeline from the author's own
						markdown, matching how the published page injects it.
					-->
					<article class={noteClass(previewFm)}>
						<!-- eslint-disable-next-line svelte/no-at-html-tags -->
						{@html previewHtml}
					</article>
				{/if}
			</div>
		</section>
	</div>
</div>

<style>
	/* KaTeX display math can overflow the narrower preview pane. */
	:global(.prose .katex-display) {
		overflow-x: auto;
		overflow-y: hidden;
	}
</style>
