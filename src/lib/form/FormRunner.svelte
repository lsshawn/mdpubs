<script lang="ts">
	/**
	 * A form, one question per screen.
	 *
	 * Enter moves on (Shift+Enter is a new line in long answers), letters pick
	 * choices, digits pick ratings and scales, Y and N answer yes/no. Each step
	 * is checked with the same rules the server uses (checkAnswer) before it
	 * moves on, so the server's 422 is a backstop, not the usual path.
	 *
	 * The unsent draft lives in localStorage, so a closed tab doesn't lose it.
	 */
	import { fly } from 'svelte/transition';
	import { ArrowDown, ArrowUp, Check, CornerDownLeft, Star, Upload, X } from 'lucide-svelte';
	import GridInput from './GridInput.svelte';
	import {
		checkAnswer,
		isEmail,
		isVisible,
		type Answers,
		type FileRef
	} from '#lib/form/answers.js';
	import type { FormDef, Question } from '#lib/form/schema.js';

	type Props = {
		id: string;
		form: FormDef;
		email: string;
		emailFixed: boolean;
		invite: string | null;
		hidden: Record<string, string>;
		editing: { id: string; key: string; answers: Answers; name: string | null } | null;
		/** Answers to start with, like a sheet grid's current numbers. */
		initial?: Answers | null;
		blocked: string | null;
	};
	let {
		id,
		form,
		email: initialEmail,
		emailFixed,
		invite,
		hidden,
		editing,
		initial = null,
		blocked
	}: Props = $props();

	const draftKey = () => `mdpubs-form:${id}:${editing?.id ?? 'new'}`;

	// Seeded once: these are the respondent's unsent answers from here on.
	// svelte-ignore state_referenced_locally
	let answers = $state<Record<string, unknown>>(
		editing ? { ...editing.answers } : { ...(initial ?? {}) }
	);
	// svelte-ignore state_referenced_locally
	let email = $state(initialEmail);
	let errors = $state<Record<string, string>>({});
	let started = $state(false);
	let done = $state<{ editUrl: string | null; updated: boolean } | null>(null);
	let sending = $state(false);
	let sendError = $state('');
	let direction = $state(1);

	type Step = { kind: 'email' } | { kind: 'question'; q: Question; n: number };
	let steps = $derived.by<Step[]>(() => {
		const out: Step[] = [];
		if (form.config.email !== 'off' && !emailFixed) out.push({ kind: 'email' });
		let n = 0;
		for (const q of form.questions) {
			if (q.type !== 'statement') n++;
			if (isVisible(q, answers as Answers)) out.push({ kind: 'question', q, n });
		}
		return out;
	});
	let at = $state(0);
	let step = $derived(steps[Math.min(at, steps.length - 1)]);
	let last = $derived(at >= steps.length - 1);
	let answeredCount = $derived(
		form.questions.filter(
			(q) =>
				q.type !== 'statement' &&
				isVisible(q, answers as Answers) &&
				checkAnswer(q, answers[q.id]).value !== undefined
		).length
	);
	const questionCount = $derived(form.questions.filter((q) => q.type !== 'statement').length);
	let total = $derived(
		form.questions.filter((q) => q.type !== 'statement' && isVisible(q, answers as Answers)).length
	);

	function start() {
		if (!editing) {
			try {
				const saved = JSON.parse(localStorage.getItem(draftKey()) ?? 'null');
				if (saved?.answers) answers = saved.answers;
				if (saved?.email && !emailFixed) email = saved.email;
			} catch {
				// A broken draft is just no draft.
			}
		}
		started = true;
		at = 0;
	}

	function keep() {
		try {
			localStorage.setItem(draftKey(), JSON.stringify({ answers, email }));
		} catch {
			// Private mode: no draft, the form still works.
		}
	}

	function setAnswer(qid: string, v: unknown) {
		answers = { ...answers, [qid]: v };
		if (errors[qid]) errors = { ...errors, [qid]: '' };
		keep();
	}

	/** The current step's problem, or '' when it's fine to move on. */
	function stepError(s: Step): string {
		if (s.kind === 'email') {
			if (!email.trim()) return form.config.email === 'required' ? 'Your email is required.' : '';
			return isEmail(email) ? '' : 'That email address looks wrong.';
		}
		return checkAnswer(s.q, answers[s.q.id]).error ?? '';
	}

	function next() {
		const s = step;
		if (!s) return;
		const err = stepError(s);
		const key = s.kind === 'email' ? '_email' : s.q.id;
		if (err) {
			errors = { ...errors, [key]: err };
			return;
		}
		if (last) return submit();
		direction = 1;
		at++;
	}

	function back() {
		if (at === 0) return;
		direction = -1;
		at--;
	}

	async function submit() {
		sending = true;
		sendError = '';
		const visible: Record<string, unknown> = {};
		for (const s of steps)
			if (s.kind === 'question' && answers[s.q.id] !== undefined) visible[s.q.id] = answers[s.q.id];
		try {
			const res = await fetch(`/f/${id}/submit`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					answers: visible,
					email: email || undefined,
					hidden,
					invite: invite ?? undefined,
					responseId: editing?.id,
					key: editing?.key
				})
			});
			const out = await res.json().catch(() => ({}));
			if (res.status === 422 && out.errors) {
				errors = out.errors;
				const first = steps.findIndex((s) =>
					s.kind === 'email' ? !!out.errors._email : !!out.errors[s.q.id]
				);
				if (first >= 0) at = first;
				sendError = out.error;
				return;
			}
			if (!res.ok) throw new Error(out.error || 'Sending failed. Try again.');
			localStorage.removeItem(draftKey());
			done = { editUrl: out.editUrl, updated: !out.created };
		} catch (e) {
			sendError = e instanceof Error ? e.message : 'Sending failed. Try again.';
		} finally {
			sending = false;
		}
	}

	// ---------------------------------------------------------------- keys

	const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

	function toggle(q: Question, option: string) {
		const cur = answers[q.id];
		if (q.multiple) {
			const list = Array.isArray(cur) ? (cur as string[]) : [];
			setAnswer(q.id, list.includes(option) ? list.filter((o) => o !== option) : [...list, option]);
		} else {
			setAnswer(q.id, cur === option ? undefined : option);
			if (cur !== option) setTimeout(next, 250);
		}
	}

	function onKey(e: KeyboardEvent) {
		if (done || blocked || e.metaKey || e.ctrlKey || e.altKey) return;
		const target = e.target as HTMLElement;
		if (!started) {
			if (e.key === 'Enter' && !target.matches('button, a, input')) {
				e.preventDefault();
				start();
			}
			return;
		}
		if (!step) return;
		// Only a field still on screen counts: focus can linger on one the last step removed.
		const typing = target.matches('input, textarea, select') && target.isConnected;
		if (e.key === 'Enter') {
			if (target.matches('textarea') && e.shiftKey) return;
			// Enter on a picked choice means OK, as in Typeform; other buttons click.
			if (target.matches('button, a') && !target.matches('.choice, .scale-box, [role=radio]'))
				return;
			if (step.kind === 'question' && step.q.type === 'grid' && typing) return;
			e.preventDefault();
			next();
			return;
		}
		if (typing || step.kind !== 'question') return;
		const q = step.q;
		const k = e.key.toUpperCase();
		if (q.type === 'choice') {
			const i = LETTERS.indexOf(k);
			if (i >= 0 && i < q.options.length) {
				e.preventDefault();
				toggle(q, q.options[i]);
			}
		} else if (q.type === 'yesno' && (k === 'Y' || k === 'N')) {
			e.preventDefault();
			setAnswer(q.id, k === 'Y');
			setTimeout(next, 250);
		} else if ((q.type === 'rating' || q.type === 'scale') && /^\d$/.test(e.key)) {
			const n = e.key === '0' && (q.min ?? 1) > 0 ? 10 : Number(e.key);
			if (n >= (q.min ?? 1) && n <= (q.max ?? 5)) {
				e.preventDefault();
				setAnswer(q.id, n);
				setTimeout(next, 250);
			}
		}
	}

	function focusFirst(node: HTMLElement) {
		// After the slide, so the browser doesn't scroll mid-transition.
		// Leave focus alone if the person already clicked into this step.
		setTimeout(() => {
			if (node.contains(document.activeElement)) return;
			node
				.querySelector<HTMLElement>('input:not([type=file]):not(.choice-other), textarea, select')
				?.focus();
		}, 320);
	}

	// ---------------------------------------------------------------- files

	let uploading = $state(false);
	async function onFiles(q: Question, list: FileList | null) {
		if (!list?.length) return;
		uploading = true;
		const have = Array.isArray(answers[q.id]) ? (answers[q.id] as FileRef[]) : [];
		const added: FileRef[] = [];
		try {
			for (const file of [...list].slice(0, q.maxFiles - have.length)) {
				const body = new FormData();
				body.set('question', q.id);
				body.set('file', file);
				const res = await fetch(`/f/${id}/upload`, { method: 'POST', body });
				const out = await res.json().catch(() => ({}));
				if (!res.ok) throw new Error(out.error || `Couldn't upload ${file.name}.`);
				added.push(out);
			}
		} catch (e) {
			errors = { ...errors, [q.id]: e instanceof Error ? e.message : 'Upload failed.' };
		} finally {
			uploading = false;
			if (added.length) setAnswer(q.id, [...have, ...added]);
		}
	}

	const isChosen = (q: Question, o: string) => {
		const v = answers[q.id];
		return Array.isArray(v) ? v.includes(o) : v === o;
	};
	const otherValue = (q: Question) => {
		const v = answers[q.id];
		const list = Array.isArray(v) ? v : v ? [v] : [];
		return (list as string[]).find((x) => !q.options.includes(x)) ?? '';
	};
	function setOther(q: Question, text: string) {
		const v = answers[q.id];
		const list = (Array.isArray(v) ? v : v ? [v] : []).filter((x) =>
			q.options.includes(x as string)
		) as string[];
		if (q.multiple) setAnswer(q.id, text ? [...list, text] : list);
		else setAnswer(q.id, text || undefined);
	}
</script>

<svelte:window onkeydown={onKey} />

<div class="form-shell flex min-h-dvh flex-col bg-base-100">
	{#if started && !done}
		<div class="fixed inset-x-0 top-0 z-10 h-1 bg-base-200">
			<div
				class="h-full bg-primary transition-[width] duration-300"
				style="width: {total ? (answeredCount / total) * 100 : 0}%"
				role="progressbar"
				aria-label="Progress"
				aria-valuenow={answeredCount}
				aria-valuemax={total}
			></div>
		</div>
	{/if}

	<main class="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-16">
		{#if blocked}
			<h1 class="text-3xl font-semibold">{form.title}</h1>
			<p class="mt-4 text-lg text-base-content/70">{blocked}</p>
		{:else if done}
			<div in:fly={{ y: 24, duration: 300 }}>
				<div class="mb-6 grid h-12 w-12 place-items-center rounded-full bg-success/15 text-success">
					<Check class="h-6 w-6" />
				</div>
				<h1 class="text-3xl font-semibold">
					{done.updated ? 'Your answers are updated.' : form.config.thanks}
				</h1>
				{#if done.editUrl}
					<p class="mt-4 text-base-content/70">
						Keep this link if you want to change your answers later:
					</p>
					<div class="mt-2 flex gap-2">
						<input
							class="input input-sm flex-1 font-mono text-xs"
							readonly
							value={done.editUrl}
							aria-label="Edit link"
						/>
						<a class="btn btn-sm" href={done.editUrl}>Change my answers</a>
					</div>
				{/if}
			</div>
		{:else if !started}
			<div in:fly={{ y: 24, duration: 300 }}>
				<h1 class="text-3xl leading-tight font-semibold sm:text-4xl">{form.title}</h1>
				{#if form.intro}
					<!-- Sanitised on the server (sanitizeNoteHtml in /f/[id]/+page.server.ts). -->
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					<div class="prose mt-4 text-lg text-base-content/75">{@html form.intro}</div>
				{/if}
				{#if editing}
					<p class="mt-4 text-base-content/70">You're changing the answers you sent before.</p>
				{/if}
				<div class="mt-8 flex items-center gap-3">
					<button class="btn btn-primary btn-lg" onclick={start}
						>{editing ? 'Change answers' : 'Start'}</button
					>
					<span class="hidden text-sm text-base-content/50 sm:inline"
						>press <kbd class="kbd kbd-sm">Enter</kbd></span
					>
				</div>
				<p class="mt-6 text-sm text-base-content/50">
					{questionCount}
					{questionCount === 1 ? 'question' : 'questions'}
				</p>
			</div>
		{:else if step}
			{#key at}
				<section in:fly={{ y: 40 * direction, duration: 280 }} use:focusFirst>
					{#if step.kind === 'email'}
						<h2 id="q-title" class="text-2xl leading-snug font-medium sm:text-3xl">
							What's your email?
						</h2>
						<p class="mt-2 text-base-content/60">
							{form.config.email === 'required'
								? 'So we know whose answers these are.'
								: 'Optional.'}
						</p>
						<input
							type="email"
							class="mt-8 w-full border-b-2 border-base-300 bg-transparent pb-2 text-2xl outline-none focus:border-primary"
							placeholder="name@example.com"
							aria-label="Your email"
							autocomplete="email"
							bind:value={email}
							oninput={() => {
								errors = { ...errors, _email: '' };
								keep();
							}}
						/>
						{#if errors._email}<p class="mt-3 text-sm text-error" role="alert">
								{errors._email}
							</p>{/if}
					{:else}
						{@const q = step.q}
						<h2 id="q-title" class="flex gap-3 text-2xl leading-snug font-medium sm:text-3xl">
							{#if q.type !== 'statement'}
								<span class="mt-1.5 shrink-0 text-base text-primary">{step.n}→</span>
							{/if}
							<span
								>{q.title}{#if q.required}<span class="text-primary"> *</span>{/if}</span
							>
						</h2>
						{#if q.help}
							<!-- eslint-disable-next-line svelte/no-at-html-tags -->
							<div class="prose mt-2 max-w-none text-base-content/65">{@html q.help}</div>
						{/if}

						<div class="mt-8">
							{#if q.type === 'text' || q.type === 'email' || q.type === 'number'}
								<div class="flex items-end gap-3">
									<input
										type={q.type === 'email' ? 'email' : 'text'}
										inputmode={q.type === 'number' ? 'decimal' : undefined}
										class="w-full border-b-2 border-base-300 bg-transparent pb-2 text-2xl outline-none focus:border-primary"
										placeholder={q.placeholder || 'Type your answer here…'}
										aria-label={q.title}
										value={answers[q.id] ?? ''}
										oninput={(e) => setAnswer(q.id, e.currentTarget.value)}
									/>
									{#if q.unit}<span class="pb-2 text-xl text-base-content/60">{q.unit}</span>{/if}
								</div>
							{:else if q.type === 'long'}
								<textarea
									rows="3"
									class="w-full resize-none border-b-2 border-base-300 bg-transparent pb-2 text-xl outline-none focus:border-primary"
									placeholder={q.placeholder || 'Type your answer here…'}
									aria-label={q.title}
									value={String(answers[q.id] ?? '')}
									oninput={(e) => setAnswer(q.id, e.currentTarget.value)}></textarea>
								<p class="mt-2 text-xs text-base-content/50">
									<kbd class="kbd kbd-xs">Shift</kbd> + <kbd class="kbd kbd-xs">Enter</kbd> for a new
									line
								</p>
							{:else if q.type === 'date'}
								<input
									type="date"
									class="input input-lg"
									aria-label={q.title}
									value={answers[q.id] ?? ''}
									oninput={(e) => setAnswer(q.id, e.currentTarget.value)}
								/>
							{:else if q.type === 'dropdown'}
								<select
									class="select select-lg w-full max-w-md"
									aria-label={q.title}
									value={answers[q.id] ?? ''}
									onchange={(e) => setAnswer(q.id, e.currentTarget.value || undefined)}
								>
									<option value="">Pick one…</option>
									{#each q.options as o (o)}<option value={o}>{o}</option>{/each}
								</select>
							{:else if q.type === 'choice'}
								{#if q.multiple}<p class="mb-3 text-sm text-base-content/60">
										Pick as many as you like.
									</p>{/if}
								<div class="flex max-w-md flex-col gap-2" role="group" aria-label={q.title}>
									{#each q.options as o, i (o)}
										<button
											type="button"
											class="choice {isChosen(q, o) ? 'chosen' : ''}"
											aria-pressed={isChosen(q, o)}
											onclick={() => toggle(q, o)}
										>
											<kbd class="key">{LETTERS[i]}</kbd>
											<span class="flex-1 text-left">{o}</span>
											{#if isChosen(q, o)}<Check class="h-4 w-4" />{/if}
										</button>
									{/each}
									{#if q.other}
										<input
											class="choice-other"
											placeholder="Other…"
											aria-label="Other answer"
											value={otherValue(q)}
											oninput={(e) => setOther(q, e.currentTarget.value.trim())}
										/>
									{/if}
								</div>
							{:else if q.type === 'yesno'}
								<div class="flex max-w-xs flex-col gap-2" role="group" aria-label={q.title}>
									{#each [['Y', 'Yes', true], ['N', 'No', false]] as const as [k, label, v] (k)}
										<button
											type="button"
											class="choice {answers[q.id] === v ? 'chosen' : ''}"
											aria-pressed={answers[q.id] === v}
											onclick={() => {
												setAnswer(q.id, v);
												setTimeout(next, 250);
											}}
										>
											<kbd class="key">{k}</kbd><span class="flex-1 text-left">{label}</span>
										</button>
									{/each}
								</div>
							{:else if q.type === 'rating'}
								<div class="flex gap-1" role="radiogroup" aria-label={q.title}>
									{#each Array.from({ length: q.max ?? 5 }, (_, i) => i + 1) as n (n)}
										<button
											type="button"
											role="radio"
											aria-checked={answers[q.id] === n}
											aria-label="{n} of {q.max}"
											class="rounded p-1 transition hover:scale-110 {Number(answers[q.id] ?? 0) >= n
												? 'text-warning'
												: 'text-base-content/25'}"
											onclick={() => {
												setAnswer(q.id, n);
												setTimeout(next, 250);
											}}
										>
											<Star class="h-9 w-9" fill="currentColor" />
										</button>
									{/each}
								</div>
							{:else if q.type === 'scale'}
								{@const min = q.min ?? 1}
								<div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={q.title}>
									{#each Array.from({ length: (q.max ?? 5) - min + 1 }, (_, i) => i + min) as n (n)}
										<button
											type="button"
											role="radio"
											aria-checked={answers[q.id] === n}
											class="scale-box {answers[q.id] === n ? 'chosen' : ''}"
											onclick={() => {
												setAnswer(q.id, n);
												setTimeout(next, 250);
											}}>{n}</button
										>
									{/each}
								</div>
								{#if q.labels.length}
									<div
										class="mt-2 flex justify-between text-sm text-base-content/60"
										style="max-width: {((q.max ?? 5) - min + 1) * 3.4}rem"
									>
										<span>{q.labels[0]}</span><span>{q.labels[1] ?? ''}</span>
									</div>
								{/if}
							{:else if q.type === 'grid'}
								<GridInput
									{q}
									formId={id}
									bind:value={() => answers[q.id] as never, (v) => setAnswer(q.id, v)}
								/>
							{:else if q.type === 'file'}
								{@const files = (Array.isArray(answers[q.id]) ? answers[q.id] : []) as FileRef[]}
								<label
									class="flex cursor-pointer flex-col items-center gap-2 rounded-box border-2 border-dashed border-base-300 p-8 text-center hover:border-primary"
									ondragover={(e) => e.preventDefault()}
									ondrop={(e) => {
										e.preventDefault();
										onFiles(q, e.dataTransfer?.files ?? null);
									}}
								>
									{#if uploading}<span class="loading loading-spinner"></span>{:else}<Upload
											class="h-6 w-6 text-base-content/60"
										/>{/if}
									<span>Choose a file or drop it here</span>
									<span class="text-xs text-base-content/50">
										{q.accept.length ? q.accept.join(', ') : 'Any file'} · up to {q.maxMb} MB{q.maxFiles >
										1
											? ` · ${q.maxFiles} files`
											: ''}
									</span>
									<input
										type="file"
										class="hidden"
										aria-label="Upload for {q.title}"
										accept={q.accept.join(',') || undefined}
										multiple={q.maxFiles > 1}
										onchange={(e) => onFiles(q, e.currentTarget.files)}
									/>
								</label>
								{#if files.length}
									<ul class="mt-3 space-y-1" aria-label="Uploaded files">
										{#each files as f (f.key)}
											<li class="flex items-center gap-2 text-sm">
												<Check class="h-4 w-4 text-success" />
												<span class="flex-1 truncate">{f.name}</span>
												<button
													type="button"
													class="btn btn-ghost btn-xs"
													aria-label="Remove {f.name}"
													onclick={() =>
														setAnswer(
															q.id,
															files.filter((x) => x.key !== f.key)
														)}><X class="h-3.5 w-3.5" /></button
												>
											</li>
										{/each}
									</ul>
								{/if}
							{/if}
						</div>
						{#if errors[q.id]}
							<p class="mt-4 text-sm text-error" role="alert">{errors[q.id]}</p>
						{/if}
					{/if}

					<div class="mt-8 flex items-center gap-3">
						<button class="btn btn-primary" onclick={next} disabled={sending || uploading}>
							{#if sending}<span class="loading loading-spinner loading-xs"></span>{/if}
							{last ? form.config.submit : 'OK'}
							{#if !last}<Check class="h-4 w-4" />{/if}
						</button>
						<span class="hidden items-center gap-1 text-sm text-base-content/50 sm:inline-flex">
							press <kbd class="kbd kbd-sm">Enter <CornerDownLeft class="ml-1 h-3 w-3" /></kbd>
						</span>
					</div>
					{#if sendError}<p class="mt-4 text-sm text-error" role="alert">{sendError}</p>{/if}
				</section>
			{/key}
		{/if}
	</main>

	{#if started && !done}
		<nav
			class="fixed right-4 bottom-4 flex overflow-hidden rounded-field shadow-md"
			aria-label="Question navigation"
		>
			<button
				class="btn btn-primary btn-sm rounded-none"
				aria-label="Previous question"
				disabled={at === 0}
				onclick={back}
			>
				<ArrowUp class="h-4 w-4" />
			</button>
			<button
				class="btn btn-primary btn-sm rounded-none"
				aria-label="Next question"
				disabled={last}
				onclick={next}
			>
				<ArrowDown class="h-4 w-4" />
			</button>
		</nav>
	{/if}
</div>

<style>
	.choice {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem 0.8rem;
		border: 1px solid color-mix(in oklab, var(--color-primary) 35%, transparent);
		border-radius: var(--radius-field);
		background: color-mix(in oklab, var(--color-primary) 6%, transparent);
		font-size: 1.05rem;
		transition: background-color 120ms;
	}
	.choice:hover {
		background: color-mix(in oklab, var(--color-primary) 14%, transparent);
	}
	.choice.chosen {
		border-color: var(--color-primary);
		box-shadow: inset 0 0 0 1px var(--color-primary);
		background: color-mix(in oklab, var(--color-primary) 18%, transparent);
	}
	.key {
		display: grid;
		place-items: center;
		width: 1.6rem;
		height: 1.6rem;
		border: 1px solid color-mix(in oklab, var(--color-primary) 45%, transparent);
		border-radius: 0.3rem;
		font-size: 0.75rem;
		font-family: inherit;
		background: var(--color-base-100);
	}
	.chosen .key {
		background: var(--color-primary);
		color: var(--color-primary-content);
	}
	.choice-other {
		padding: 0.6rem 0.8rem;
		border-bottom: 2px solid var(--color-base-300);
		background: transparent;
		font-size: 1.05rem;
		outline: none;
	}
	.choice-other:focus {
		border-color: var(--color-primary);
	}
	.scale-box {
		width: 3rem;
		height: 3rem;
		border: 1px solid color-mix(in oklab, var(--color-primary) 35%, transparent);
		border-radius: var(--radius-field);
		background: color-mix(in oklab, var(--color-primary) 6%, transparent);
		font-size: 1.1rem;
	}
	.scale-box:hover {
		background: color-mix(in oklab, var(--color-primary) 14%, transparent);
	}
	.scale-box.chosen {
		background: var(--color-primary);
		color: var(--color-primary-content);
	}
</style>
