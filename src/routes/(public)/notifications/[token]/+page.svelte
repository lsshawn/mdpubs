<script lang="ts">
	import { enhance } from '$app/forms';

	let { data, form } = $props();
</script>

<svelte:head>
	<title>Comment emails · mdpubs</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="mx-auto max-w-md px-4 py-16">
	<h1 class="text-2xl font-bold">Comment emails</h1>
	<p class="mt-1 text-sm text-base-content/60">For {data.email}</p>

	{#if data.thread}
		<div class="mt-8 rounded-box border border-base-content/10 p-4">
			<p class="text-sm text-base-content/60">Thread on</p>
			<p class="font-medium">{data.thread.title}</p>
			<form method="POST" action="?/thread" use:enhance class="mt-3">
				<input type="hidden" name="id" value={data.thread.id} />
				{#if data.thread.muted}
					<p class="mb-2 text-sm">You won't get emails about this thread.</p>
					<input type="hidden" name="muted" value="0" />
					<button class="btn btn-outline btn-sm">Email me again</button>
				{:else}
					<input type="hidden" name="muted" value="1" />
					<button class="btn btn-sm btn-neutral">Stop emails for this thread</button>
				{/if}
			</form>
			<p class="mt-2 text-xs text-base-content/50">
				An @mention still reaches you. Commenting in the thread turns its emails back on.
			</p>
		</div>
	{/if}

	<form method="POST" action="?/level" use:enhance class="mt-8">
		<fieldset class="space-y-2">
			<legend class="mb-2 font-medium">Email me about</legend>
			{#each data.levels as l (l.value)}
				<label class="flex cursor-pointer items-center gap-3">
					<input
						type="radio"
						class="radio radio-sm"
						name="level"
						value={l.value}
						checked={data.askOff ? l.value === 'off' : data.level === l.value}
					/>
					<span>{l.label}</span>
				</label>
			{/each}
		</fieldset>
		<button class="btn btn-primary btn-sm mt-4">Save</button>
		{#if form?.saved}<span class="ml-2 text-sm text-success">Saved</span>{/if}
	</form>
	<p class="mt-6 text-xs text-base-content/50">
		Replies wait until a thread goes quiet for 10 minutes, then come as one email. The daily summary
		goes out at 10:00 UTC.
	</p>
</div>
