<script lang="ts" module>
	/** Who a guest says they are, kept in this browser so we only ask once. */
	export type Commenter = { name: string; email: string; key: string };

	const STORE = 'mdpubs:commenter';

	export function loadCommenter(): Commenter {
		try {
			const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
			if (saved && typeof saved.key === 'string') {
				return { name: saved.name || '', email: saved.email || '', key: saved.key };
			}
		} catch {
			// Private window or blocked storage: carry on without remembering.
		}
		const bytes = crypto.getRandomValues(new Uint8Array(24));
		const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
		// Saved straight away so every composer on the page signs with the same key.
		const fresh = { name: '', email: '', key };
		saveCommenter(fresh);
		return fresh;
	}

	/** The saved key, without making one. Sent with reads so a guest's own comments come back marked. */
	export function commenterKey(): string | null {
		try {
			const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
			return typeof saved?.key === 'string' ? saved.key : null;
		} catch {
			return null;
		}
	}

	function saveCommenter(c: Commenter) {
		try {
			localStorage.setItem(STORE, JSON.stringify(c));
		} catch {
			// Nothing to do: they will be asked again next time.
		}
	}
</script>

<script lang="ts">
	import { fly } from 'svelte/transition';
	import { page } from '$app/state';

	type Props = {
		/** The signed-in viewer's name, or null for a guest. */
		viewerName: string | null;
		email: 'optional' | 'required' | 'off';
		placeholder?: string;
		/**
		 * Where to keep what has been typed but not posted, so closing the box or
		 * clicking away by accident loses nothing. Cleared when the comment is posted.
		 */
		draftKey?: string;
		focus?: boolean;
		/** Who can be @mentioned. `emailed`: they'll get an email about it. */
		people?: { name: string; emailed: boolean }[];
		onsubmit: (input: {
			body: string;
			name?: string;
			email?: string;
			key?: string;
			website?: string;
		}) => Promise<string | null>;
		oncancel: () => void;
	};
	let {
		viewerName,
		email,
		placeholder = 'Add a comment',
		focus = true,
		draftKey,
		people = [],
		onsubmit,
		oncancel
	}: Props = $props();

	const who = loadCommenter();
	let name = $state(who.name);
	let mail = $state(who.email);
	// Ask for a name until one is saved; after that, only when they choose to change it.
	let editingWho = $state(!who.name);
	const DRAFTS = 'mdpubs:draft:';
	function savedDraft(): string {
		if (!draftKey) return '';
		try {
			return localStorage.getItem(DRAFTS + draftKey) ?? '';
		} catch {
			return '';
		}
	}
	function keepDraft(text: string) {
		if (!draftKey) return;
		try {
			if (text.trim()) localStorage.setItem(DRAFTS + draftKey, text);
			else localStorage.removeItem(DRAFTS + draftKey);
		} catch {
			// Storage blocked: the draft lives only while the box is open.
		}
	}
	let body = $state(savedDraft());
	let website = $state('');
	let sending = $state(false);
	let error = $state('');

	// @mentions: typing "@" and a few letters offers the matching people.
	let area = $state<HTMLTextAreaElement | null>(null);
	let caret = $state(0);
	let pick = $state(0);
	/** The caret where the list was closed with Escape; it stays closed there. */
	let dismissed = $state(-1);
	const mentionQuery = $derived.by(() => {
		if (caret === dismissed) return null;
		// "@ann" or "@ann le" (a name), or "@ann@corp.com" (a new person by email).
		const m = /(?:^|\s)@([^\s@]{0,30}(?: [^\s@]{0,30})?|[^\s@,;]{1,60}@[^\s@,;]{0,80})$/.exec(
			body.slice(0, caret)
		);
		if (!m || (!people.length && !m[1].includes('@'))) return null;
		return m[1];
	});
	type Option = { value: string; emailed: boolean; fresh: boolean };
	const matches = $derived.by((): Option[] => {
		if (mentionQuery === null) return [];
		const q = mentionQuery.toLowerCase();
		const out: Option[] = people
			.filter((p) => {
				const l = p.name.toLowerCase();
				return l.startsWith(q) || l.includes(` ${q}`);
			})
			.slice(0, 5)
			.map((p) => ({ value: p.name, emailed: p.emailed, fresh: false }));
		// A whole email address that nobody on the note has: offer to tag it.
		// Anyone can; the address becomes a guest and shows by name.
		if (/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]*[^\s@,;.]$/.test(q)) {
			out.push({ value: q, emailed: true, fresh: true });
		}
		return out;
	});
	function trackCaret() {
		if (area) caret = area.selectionStart ?? body.length;
	}
	function mention(name: string) {
		if (mentionQuery === null || !area) return;
		const start = caret - mentionQuery.length - 1;
		const insert = `@${name} `;
		body = body.slice(0, start) + insert + body.slice(caret);
		keepDraft(body);
		const at = start + insert.length;
		caret = at;
		pick = 0;
		const node = area;
		requestAnimationFrame(() => {
			node.focus();
			node.setSelectionRange(at, at);
		});
	}
	function onAreaKeydown(e: KeyboardEvent) {
		if (!matches.length) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			pick = (pick + step + matches.length) % matches.length;
		} else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
			e.preventDefault();
			e.stopPropagation();
			mention(matches[Math.min(pick, matches.length - 1)].value);
		} else if (e.key === 'Escape') {
			e.stopPropagation();
			dismissed = caret;
		}
	}

	const guest = $derived(viewerName === null);
	const ready = $derived(
		!!body.trim() && (!guest || (!!name.trim() && (email !== 'required' || !!mail.trim())))
	);

	async function send() {
		if (!ready || sending) return;
		sending = true;
		error = '';
		const input = guest
			? { body, name: name.trim(), email: mail.trim(), key: who.key, website }
			: { body };
		const problem = await onsubmit(input);
		sending = false;
		if (problem) {
			error = problem;
			return;
		}
		if (guest) saveCommenter({ name: name.trim(), email: mail.trim(), key: who.key });
		body = '';
		keepDraft('');
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			send();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			oncancel();
		}
	}

	function autofocus(node: HTMLElement) {
		if (focus) node.focus({ preventScroll: true });
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="mc-composer" {onkeydown}>
	{#if guest && editingWho}
		<input
			class="mc-field"
			type="text"
			placeholder="Your name"
			maxlength="60"
			autocomplete="name"
			bind:value={name}
			{@attach (node) => {
				if (!name) autofocus(node);
			}}
		/>
		{#if email !== 'off'}
			<input
				class="mc-field"
				type="email"
				placeholder={email === 'required' ? 'Email' : 'Email (optional)'}
				maxlength="200"
				autocomplete="email"
				bind:value={mail}
			/>
			<p class="mc-hint">Enter your email to get notified when someone replies to your comment.</p>
		{/if}
	{/if}
	<!-- Bots fill this in; people never see it. -->
	<input
		class="mc-trap"
		type="text"
		tabindex="-1"
		autocomplete="off"
		aria-hidden="true"
		bind:value={website}
	/>
	<textarea
		class="mc-field"
		rows="3"
		maxlength="4000"
		{placeholder}
		bind:value={body}
		bind:this={area}
		oninput={() => {
			keepDraft(body);
			trackCaret();
			pick = 0;
		}}
		onkeyup={trackCaret}
		onclick={trackCaret}
		onkeydown={onAreaKeydown}
		{@attach (node) => {
			if (!guest || name) autofocus(node);
		}}></textarea>
	{#if matches.length}
		<div class="mc-pop" role="presentation" transition:fly={{ y: -6, duration: 140 }}>
			<p class="mc-pop-head">{matches.some((m) => m.fresh) ? 'Tag by email' : 'Mention someone'}</p>
			<ul role="listbox" aria-label="Mention someone">
				{#each matches as person, i (person.value)}
					<li role="option" aria-selected={i === pick}>
						<button
							type="button"
							class:mc-picked={i === pick}
							onmousedown={(e) => {
								e.preventDefault();
								mention(person.value);
							}}
						>
							<span class="mc-avatar" aria-hidden="true"
								>{person.fresh ? '@' : person.value[0]}</span
							>
							<span class="mc-opt">
								<span class="mc-opt-name">{person.fresh ? person.value : `@${person.value}`}</span>
								{#if person.fresh}
									<span class="mc-noemail"
										>Gets an email, is added as a guest, and shows by name</span
									>
								{:else if !person.emailed}
									<span class="mc-noemail">No email, won't be notified</span>
								{/if}
							</span>
						</button>
					</li>
				{/each}
			</ul>
			<p class="mc-pop-foot">↑↓ to move · Enter to pick · Esc to close</p>
		</div>
	{/if}
	{#if error}
		<p class="mc-error">{error}</p>
	{/if}
	{#if guest}
		<p class="mc-hint mc-login">
			Have an account?
			<a href="/login?redirectTo={encodeURIComponent(page.url.pathname + page.url.search)}"
				>Log in</a
			>
		</p>
	{/if}
	<div class="mc-row">
		<span class="mc-who">
			{#if !guest}
				<span class="mc-name">as {viewerName}</span>
			{:else if !editingWho}
				<button
					type="button"
					class="mc-name"
					title="Change your name{email !== 'off' ? ' or email' : ''}"
					onclick={() => (editingWho = true)}
				>
					as <u>{name}</u>
				</button>
			{:else if email !== 'off'}
				<span class="mc-name">Email stays private</span>
			{/if}
		</span>
		<button type="button" class="mc-quiet" onclick={oncancel}>Cancel</button>
		<button type="button" class="mc-send" disabled={!ready || sending} onclick={send}>
			{sending ? 'Posting' : 'Comment'}
		</button>
	</div>
</div>

<style>
	.mc-composer {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		width: 100%;
		padding: 0.5rem;
		border-radius: 0.75rem;
		background: var(--color-base-100);
		box-shadow:
			0 4px 20px color-mix(in oklch, var(--color-base-content) 10%, transparent),
			inset 0 0 0 1px color-mix(in oklch, var(--color-base-content) 8%, transparent);
		font-family: inherit;
		text-align: left;
	}
	.mc-field {
		width: 100%;
		padding: 0.375rem 0.5rem;
		border: 1px solid color-mix(in oklch, var(--color-base-content) 12%, transparent);
		border-radius: 0.5rem;
		background: transparent;
		color: var(--color-base-content);
		/* 16px keeps iOS from zooming the page when the field is focused. */
		font-size: 1rem;
		line-height: 1.35;
		outline: none;
		resize: vertical;
	}
	@media (min-width: 640px) {
		.mc-field {
			font-size: 0.8125rem;
		}
	}
	.mc-field:focus {
		border-color: #3c82f7;
	}
	.mc-trap {
		position: absolute;
		left: -9999px;
		width: 1px;
		height: 1px;
		opacity: 0;
	}
	.mc-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.75rem;
	}
	.mc-who {
		display: flex;
		flex: 1;
		gap: 0.3rem;
		min-width: 0;
		color: color-mix(in oklch, var(--color-base-content) 45%, transparent);
	}
	/* A long name is cut short; "change" beside it always stays in reach. */
	.mc-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mc-who button {
		text-align: left;
		cursor: pointer;
	}
	.mc-who button:hover {
		color: var(--color-base-content);
	}
	.mc-quiet {
		color: color-mix(in oklch, var(--color-base-content) 55%, transparent);
		cursor: pointer;
	}
	.mc-send {
		padding: 0.25rem 0.625rem;
		border-radius: 999px;
		background: var(--color-base-content);
		color: var(--color-base-100);
		font-weight: 500;
		cursor: pointer;
	}
	.mc-send:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.mc-pop {
		margin-top: -0.125rem;
		border: 1px solid color-mix(in oklch, var(--color-base-content) 18%, transparent);
		border-radius: 0.75rem;
		background: var(--color-base-100);
		box-shadow: 0 10px 30px color-mix(in oklch, var(--color-base-content) 22%, transparent);
		overflow: hidden;
		font-size: 0.8125rem;
	}
	.mc-pop ul {
		display: flex;
		flex-direction: column;
		padding: 0.25rem;
	}
	.mc-pop-head,
	.mc-pop-foot {
		padding: 0.3rem 0.6rem;
		background: color-mix(in oklch, var(--color-base-content) 5%, transparent);
		color: color-mix(in oklch, var(--color-base-content) 55%, transparent);
		font-size: 0.6875rem;
	}
	.mc-pop-head {
		border-bottom: 1px solid color-mix(in oklch, var(--color-base-content) 10%, transparent);
		font-weight: 600;
		letter-spacing: 0.03em;
		text-transform: uppercase;
	}
	.mc-pop-foot {
		border-top: 1px solid color-mix(in oklch, var(--color-base-content) 10%, transparent);
	}
	.mc-pop button {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		padding: 0.3rem 0.4rem;
		border-radius: 0.5rem;
		text-align: left;
		cursor: pointer;
		transition: background-color 120ms ease;
	}
	.mc-pop button.mc-picked,
	.mc-pop button:hover {
		background: color-mix(in oklch, #3c82f7 14%, transparent);
	}
	.mc-avatar {
		display: grid;
		flex: none;
		place-items: center;
		width: 1.5rem;
		height: 1.5rem;
		border-radius: 999px;
		background: color-mix(in oklch, var(--color-base-content) 12%, transparent);
		font-size: 0.7rem;
		font-weight: 600;
		text-transform: uppercase;
	}
	.mc-opt {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.mc-opt-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mc-noemail {
		color: color-mix(in oklch, var(--color-base-content) 50%, transparent);
		font-size: 0.6875rem;
	}
	.mc-login {
		margin-top: 0;
	}
	.mc-login a {
		text-decoration: underline;
	}
	.mc-hint {
		margin-top: -0.25rem;
		font-size: 0.6875rem;
		color: color-mix(in oklch, var(--color-base-content) 45%, transparent);
	}
	.mc-error {
		font-size: 0.75rem;
		color: var(--color-error);
	}
</style>
