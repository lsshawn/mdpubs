<script lang="ts">
	import { Check, ChevronsUpDown, Plus } from 'lucide-svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { withOrg, workspaceUrl, type WorkspaceOrg } from '#lib/workspace.js';

	let {
		orgs,
		active = null
	}: {
		orgs: WorkspaceOrg[];
		/** null = the "Personal" workspace. */
		active?: WorkspaceOrg | null;
	} = $props();

	let menu = $state<HTMLElement>();

	/**
	 * The workspace the user just clicked, shown in the trigger while the
	 * navigation is in flight. Switching refetches every scoped load, so without
	 * this the sidebar keeps showing the old company until the server answers and
	 * the click feels dropped.
	 */
	let pending = $state<{ org: WorkspaceOrg | null } | null>(null);
	let shown = $derived(pending ? pending.org : active);

	function initials(name: string) {
		return name
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((w) => w[0]!.toUpperCase())
			.join('');
	}

	/**
	 * The workspace is a URL, not client-only state, so a reload or a shared link
	 * lands in the same workspace. workspaceUrl decides where a switch lands:
	 * company pages follow the new company, a single note goes back to the list.
	 */
	async function select(org: WorkspaceOrg | null) {
		menu?.hidePopover();
		if ((org?.id ?? null) === (active?.id ?? null)) return;
		pending = { org };
		try {
			await goto(workspaceUrl(page.url, org), { refreshAll: true });
		} finally {
			pending = null;
		}
	}
</script>

{#snippet avatar(org: WorkspaceOrg | null, size: string)}
	<span
		class="grid {size} flex-shrink-0 place-items-center rounded-md text-xs font-semibold {org
			? 'bg-primary text-primary-content'
			: 'bg-base-content text-base-100'}"
		aria-hidden="true"
	>
		{org ? initials(org.name) : 'P'}
	</span>
{/snippet}

<button
	type="button"
	class="flex w-full items-center gap-2 rounded-md p-2 text-left transition-colors hover:bg-base-300/60 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
	popovertarget="workspace-menu"
	style="anchor-name: --workspace-menu"
	aria-label="Switch workspace"
	data-testid="workspace-switcher"
>
	{@render avatar(shown, 'h-8 w-8')}
	<span class="flex min-w-0 flex-1 flex-col leading-tight">
		<span class="truncate text-sm font-semibold">{shown ? shown.name : 'Personal'}</span>
		<span class="truncate text-xs text-base-content/60">
			{#if pending}Switching…{:else}{shown ? `Company · ${shown.role}` : 'Your own notes'}{/if}
		</span>
	</span>
	{#if pending}
		<span class="loading loading-spinner loading-xs text-base-content/50"></span>
	{:else}
		<ChevronsUpDown class="h-4 w-4 flex-shrink-0 text-base-content/50" />
	{/if}
</button>

<ul
	bind:this={menu}
	id="workspace-menu"
	popover
	class="dropdown menu w-64 rounded-box border border-base-300 bg-base-100 p-1.5 shadow-lg"
	style="position-anchor: --workspace-menu"
	aria-label="Workspaces"
>
	<li class="menu-title px-2 py-1 text-xs">Workspaces</li>
	<li>
		<button type="button" class="gap-2" onclick={() => select(null)}>
			{@render avatar(null, 'h-6 w-6')}
			<span class="flex-1 truncate">Personal</span>
			{#if !active}<Check class="h-4 w-4 text-primary" />{/if}
		</button>
	</li>
	{#each orgs as org (org.id)}
		<li>
			<button type="button" class="gap-2" onclick={() => select(org)}>
				{@render avatar(org, 'h-6 w-6')}
				<span class="flex-1 truncate">{org.name}</span>
				{#if active?.id === org.id}<Check class="h-4 w-4 text-primary" />{/if}
			</button>
		</li>
	{/each}
	<li class="mt-1 border-t border-base-300 pt-1">
		<!-- Creating a company lives here: the switcher is where you are when you
		     notice the company you want doesn't exist yet. -->
		<a href={withOrg('/orgs', active)} class="gap-2" onclick={() => menu?.hidePopover()}>
			<span class="grid h-6 w-6 place-items-center rounded-md border border-base-300">
				<Plus class="h-3.5 w-3.5" />
			</span>
			Add or manage companies
		</a>
	</li>
</ul>
