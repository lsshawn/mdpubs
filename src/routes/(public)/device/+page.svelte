<script lang="ts">
	import { page } from '$app/state';
	import ToolConsent from '#lib/components/ToolConsent.svelte';

	let { data, form } = $props();
</script>

<svelte:head>
	<title>Connect the mdpubs CLI</title>
</svelte:head>

{#if data.done}
	<div class="mx-auto max-w-md px-6 py-16">
		<div class="border border-base-content/15 p-8">
			<h1 class="text-xl font-semibold tracking-tight">
				{data.done === 'allowed' ? 'Connected' : 'Cancelled'}
			</h1>
			<p class="mt-2 text-sm text-base-content/70">
				{data.done === 'allowed'
					? 'Go back to Claude Code or Codex. It finishes setup on its own.'
					: 'Nothing was connected. You can close this tab.'}
			</p>
		</div>
	</div>
{:else if !data.found}
	<div class="mx-auto max-w-md px-6 py-16">
		<div class="border border-base-content/15 p-8">
			<h1 class="text-xl font-semibold tracking-tight">This link has expired</h1>
			<p class="mt-2 text-sm text-base-content/70">
				Ask Claude Code or Codex to run <code class="font-mono">mdpubs login</code> again for a fresh
				link.
			</p>
		</div>
	</div>
{:else}
	<ToolConsent
		title="Connect Claude Code or Codex?"
		paid={data.paid}
		email={data.email}
		monthlyLink={data.monthlyLink}
		yearlyLink={data.yearlyLink}
		fields={data.mustType ? { typed: '1' } : { code: data.code ?? '' }}
		formId="device-login"
		query={page.url.search.slice(1)}
	>
		{#if data.mustType}
			<div class="mt-6 border border-error p-4 text-sm" role="alert">
				<p class="font-semibold">
					This login was started {data.place ? `in ${data.place}, ` : ''}on a different network from
					yours.
				</p>
				<p class="mt-1">
					That's normal if you ran <code class="font-mono">mdpubs login</code> on a server, or opened
					the link on your phone. If someone sent you this link, click Cancel: Allow would give them your
					account.
				</p>
			</div>
			{#if data.paid}
				<label class="mt-6 block text-sm text-base-content/70" for="device-code"
					>Type the code your own terminal shows:</label
				>
				<input
					id="device-code"
					name="code"
					form="device-login"
					autocomplete="off"
					autocapitalize="characters"
					spellcheck="false"
					maxlength="12"
					class="mt-2 w-full border border-base-content/30 bg-transparent px-3 py-2 font-mono text-2xl tracking-widest uppercase"
				/>
			{/if}
		{:else}
			<p class="mt-6 text-sm text-base-content/70">Check this code matches your terminal:</p>
			<p class="mt-2 font-mono text-2xl tracking-widest">{data.code}</p>
			{#if data.place}
				<p class="mt-2 text-sm text-base-content/70">Started in {data.place}, on your network.</p>
			{/if}
		{/if}
		{#if form?.error}
			<p class="mt-3 text-sm text-error">{form.error}</p>
		{/if}
	</ToolConsent>
{/if}
