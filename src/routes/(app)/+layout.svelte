<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		Blocks,
		Building2,
		ChevronsUpDown,
		FileText,
		KeyRound,
		LogOut,
		Menu,
		Search,
		Settings,
		Trash2,
		Users,
		UserPlus,
		Kanban,
		Pin,
		History
	} from 'lucide-svelte';
	import { afterNavigate } from '$app/navigation';
	import { browser } from '$app/env';
	import { navigating, page } from '$app/state';
	import Logo from '#lib/components/Logo.svelte';
	import CompanySwitcher from '#lib/components/CompanySwitcher.svelte';
	import FeedbackWidget from '#lib/components/FeedbackWidget.svelte';
	import CommandPalette from '#lib/components/CommandPalette.svelte';
	import { activeOrgFor, withOrg as orgHref } from '#lib/workspace.js';
	import type { LayoutData } from './$types';

	let { data, children }: { data: LayoutData; children: Snippet } = $props();

	// Local to this shell: the root layout owns its own copy for the floating
	// (desktop) widget, and the two are never shown at the same breakpoint.
	let feedbackMessage = $state('');
	let feedbackEmail = $state(data.user?.email ?? '');
	let feedbackName = $state('');

	/**
	 * The active workspace: `?org=<slug>`, or the company in an /orgs/<id> path.
	 * The list only holds companies the user belongs to, so an unknown slug falls
	 * back to Personal instead of erroring.
	 */
	let activeOrg = $derived(activeOrgFor(page.url, data.orgs));

	/** Keep the workspace across sidebar navigation. */
	function withOrg(path: string): string {
		return orgHref(path, activeOrg);
	}

	type NavItem = {
		label: string;
		href: string;
		/** `?view=` this item stands for; Notes and Trash share the /notes path. */
		view?: string;
		icon: typeof FileText;
		match: string;
		exact?: boolean;
	};

	let workspaceNav = $derived<NavItem[]>([
		{ label: 'Notes', href: withOrg('/notes'), icon: FileText, match: '/notes' },
		{
			label: 'Trash',
			href: withOrg('/notes?view=trash'),
			icon: Trash2,
			match: '/notes',
			view: 'trash'
		},
		{ label: 'Guests', href: withOrg('/account/guests'), icon: UserPlus, match: '/account/guests' }
	]);

	/** Only in a company workspace. Every link carries `?org=` so the switcher stays put. */
	const noteHref = (n: { id: string; kind?: string }) =>
		n.kind === 'board' ? `/notes/${n.id}/board` : `/notes/${n.id}/edit`;
	const shortcut = (n: { id: string; title: string; kind?: string }, icon: typeof FileText) => ({
		label: n.title || 'Untitled',
		href: noteHref(n),
		icon,
		match: noteHref(n),
		exact: true
	});
	// Pins follow the person across workspaces; boards belong to the one shown.
	let pinnedNav = $derived<NavItem[]>(
		data.pinned.map((n) => shortcut(n, n.kind === 'board' ? Kanban : Pin))
	);
	let boardNav = $derived<NavItem[]>(
		data.boards
			.filter(
				(b) =>
					(b.orgId ?? null) === (activeOrg?.id ?? null) && !data.pinned.some((p) => p.id === b.id)
			)
			.map((b) => shortcut({ ...b, kind: 'board' }, Kanban))
	);
	let recentNav = $derived<NavItem[]>(
		data.recent
			.filter(
				(n) =>
					!data.pinned.some((p) => p.id === n.id) && !boardNav.some((b) => b.href === noteHref(n))
			)
			.map((n) => shortcut(n, n.kind === 'board' ? Kanban : History))
	);

	let companyNav = $derived<NavItem[]>(
		activeOrg
			? [
					{
						label: 'Members',
						href: withOrg(`/orgs/${activeOrg.id}/members`),
						icon: Users,
						match: `/orgs/${activeOrg.id}/members`
					},
					{
						label: 'Blocks',
						href: withOrg(`/orgs/${activeOrg.id}/blocks`),
						icon: Blocks,
						match: `/orgs/${activeOrg.id}/blocks`
					},
					{
						label: 'Settings',
						href: withOrg(`/orgs/${activeOrg.id}`),
						icon: Settings,
						// Exact, so it isn't lit on the nested /members and /blocks pages.
						match: `/orgs/${activeOrg.id}`,
						exact: true
					}
				]
			: []
	);

	let accountNav = $derived<NavItem[]>([
		{ label: 'Companies', href: withOrg('/orgs'), icon: Building2, match: '/orgs', exact: true },
		{ label: 'API keys', href: withOrg('/account'), icon: KeyRound, match: '/account', exact: true }
	]);

	function isActive(item: NavItem): boolean {
		const path = item.exact
			? page.url.pathname === item.match
			: page.url.pathname.startsWith(item.match);
		// ?view= only means trash on the notes list itself, not on a form's responses.
		const view = page.url.pathname === '/notes' ? page.url.searchParams.get('view') : null;
		return path && (view ?? undefined) === item.view;
	}

	/** The page's name in the top bar, after the workspace. */
	let section = $derived.by(() => {
		const all = [...workspaceNav, ...companyNav, ...accountNav];
		const hit = all.find((i) => i.exact && isActive(i)) ?? all.find((i) => isActive(i));
		if (/^\/notes\/[^/]+/.test(page.url.pathname)) return 'Note';
		return hit?.label ?? '';
	});

	/**
	 * True while a navigation changes the active workspace. Scoped this narrowly
	 * on purpose: other navigations keep their own loading states, and a skeleton
	 * on every link click would be a downgrade.
	 */
	let switchingWorkspace = $derived.by(() => {
		const to = navigating.to?.url;
		if (!to) return false;
		return activeOrgFor(to, data.orgs)?.id !== activeOrg?.id;
	});

	let palette = $state<ReturnType<typeof CommandPalette>>();
	// The server can't know the OS, so it renders "Ctrl"; the browser swaps in ⌘ on a Mac.
	let isMac = $derived(browser && /Mac|iP(hone|ad)/.test(navigator.platform));

	// Mobile drawer; the sidebar is always visible from `lg` up.
	let drawerOpen = $state(false);
	afterNavigate(() => (drawerOpen = false));

	let userMenu = $state<HTMLElement>();
	let displayName = $derived(data.user?.name || data.user?.username || data.user?.email || '');
	let userInitials = $derived(
		displayName
			.split(/[\s@.]+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((w: string) => w[0]!.toUpperCase())
			.join('')
	);

	/**
	 * /api/auth/logout is a JSON endpoint (not a form action), so POST via fetch and
	 * navigate ourselves: a plain form submit would render the JSON response.
	 */
	async function signOut() {
		await fetch('/api/auth/logout', { method: 'POST' });
		// Full document navigation so all cached load data for the dead session goes.
		window.location.href = '/login';
	}
</script>

{#snippet navGroup(label: string, items: NavItem[])}
	<div class="px-2 py-2">
		<div class="px-2 pb-1 text-xs font-medium text-base-content/50">{label}</div>
		<ul class="flex flex-col gap-0.5">
			{#each items as item (item.href)}
				{@const active = isActive(item)}
				<li>
					<a
						href={item.href}
						aria-current={active ? 'page' : undefined}
						class="flex h-8 items-center gap-2 rounded-md px-2 text-sm transition-colors {active
							? 'bg-base-300/70 font-medium text-base-content'
							: 'text-base-content/75 hover:bg-base-300/50 hover:text-base-content'}"
					>
						<item.icon class="h-4 w-4 flex-shrink-0" />
						<span class="truncate">{item.label}</span>
					</a>
				</li>
			{/each}
		</ul>
	</div>
{/snippet}

<CommandPalette bind:this={palette} orgs={data.orgs} active={activeOrg} />

<div class="drawer bg-base-200 lg:drawer-open">
	<input id="dashboard-drawer" type="checkbox" class="drawer-toggle" bind:checked={drawerOpen} />

	<!--
		The page sits in an inset card on the sidebar's background, the same frame
		as the shadcn "inset" sidebar. Below `lg` the card goes edge to edge.
	-->
	<div class="drawer-content flex min-h-screen flex-col lg:py-2 lg:pr-2">
		<div
			class="flex flex-1 flex-col bg-base-100 lg:rounded-xl lg:border lg:border-base-300 lg:shadow-sm"
		>
			<header
				class="sticky top-0 z-10 flex h-12 flex-shrink-0 items-center gap-2 border-b border-base-300 bg-base-100/95 px-3 backdrop-blur lg:static lg:rounded-t-xl lg:px-4"
			>
				<label
					for="dashboard-drawer"
					class="btn btn-ghost btn-sm btn-square lg:hidden"
					aria-label="Open menu"
				>
					<Menu class="h-4 w-4" />
				</label>
				<div class="h-4 w-px bg-base-300 lg:hidden"></div>
				<nav aria-label="Breadcrumb" class="min-w-0">
					<ol class="flex items-center gap-1.5 text-sm">
						<li class="truncate text-base-content/60">{activeOrg ? activeOrg.name : 'Personal'}</li>
						{#if section}
							<li class="text-base-content/30" aria-hidden="true">/</li>
							<li class="truncate font-medium" aria-current="page">{section}</li>
						{/if}
					</ol>
				</nav>
				<!--
					Feedback lives in the top bar on phones rather than as a floating
					button, which sat over the note list. The root layout shows the
					floating one from `md` up, so the two never appear at once.
				-->
				<div class="ml-auto md:hidden">
					<FeedbackWidget
						bind:message={feedbackMessage}
						bind:email={feedbackEmail}
						bind:name={feedbackName}
						variant="navbar"
					/>
				</div>
			</header>

			<main class="flex-1 p-4 md:p-6">
				{#if switchingWorkspace}
					<!-- Switching companies refetches every scoped load. A skeleton stops
					     anyone reading the old company's rows as the new one's. -->
					<div class="mx-auto max-w-6xl" aria-busy="true" aria-live="polite">
						<span class="sr-only">Loading workspace…</span>
						<div class="skeleton h-7 w-56"></div>
						<div class="skeleton mt-2 h-4 w-80"></div>
						<div class="skeleton mt-6 h-9 w-full max-w-sm"></div>
						<div class="mt-4 space-y-2">
							{#each Array(8), i (i)}
								<div class="skeleton h-11 w-full"></div>
							{/each}
						</div>
					</div>
				{:else}
					{@render children()}
				{/if}
			</main>
		</div>
	</div>

	<div class="drawer-side z-20">
		<label for="dashboard-drawer" aria-label="Close menu" class="drawer-overlay"></label>

		<aside class="flex h-full w-64 flex-col bg-base-200" aria-label="Sidebar">
			<div class="px-4 pt-4 pb-2">
				<a href={withOrg('/notes')} aria-label="mdpubs home">
					<Logo class="h-7 w-auto" />
				</a>
			</div>

			<div class="px-2 pb-1">
				<CompanySwitcher orgs={data.orgs} active={activeOrg} />
			</div>

			<div class="px-2 pt-1">
				<button
					type="button"
					class="flex h-8 w-full items-center gap-2 rounded-md border border-base-300 bg-base-100 px-2 text-sm text-base-content/60 transition-colors hover:text-base-content"
					onclick={() => {
						drawerOpen = false;
						palette?.open();
					}}
				>
					<Search class="h-4 w-4" />
					<span class="flex-1 text-left">Search</span>
					<kbd class="kbd kbd-xs">{isMac ? '⌘' : 'Ctrl'} K</kbd>
				</button>
			</div>

			<nav class="flex-1 overflow-y-auto" aria-label="Main">
				{@render navGroup('Workspace', workspaceNav)}
				{#if pinnedNav.length}{@render navGroup('Pinned', pinnedNav)}{/if}
				{#if boardNav.length}{@render navGroup('Boards', boardNav)}{/if}
				{#if recentNav.length}{@render navGroup('Recent', recentNav)}{/if}
				{#if companyNav.length}
					{@render navGroup('Company', companyNav)}
				{/if}
				{@render navGroup('Account', accountNav)}
			</nav>

			<!-- Who is signed in, with the account menu opening upward. -->
			<div class="p-2">
				<button
					type="button"
					class="flex w-full items-center gap-2 rounded-md p-2 text-left transition-colors hover:bg-base-300/60"
					popovertarget="user-menu"
					style="anchor-name: --user-menu"
					aria-label="Account menu"
				>
					<span
						class="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-base-300 text-xs font-semibold"
						aria-hidden="true">{userInitials}</span
					>
					<span class="flex min-w-0 flex-1 flex-col leading-tight">
						<span class="truncate text-sm font-medium">{displayName}</span>
						<span class="truncate text-xs text-base-content/60">
							{data.user?.plan ?? 'free'} plan
						</span>
					</span>
					<ChevronsUpDown class="h-4 w-4 flex-shrink-0 text-base-content/50" />
				</button>
				<ul
					bind:this={userMenu}
					id="user-menu"
					popover
					class="dropdown dropdown-top menu w-60 rounded-box border border-base-300 bg-base-100 p-1.5 shadow-lg"
					style="position-anchor: --user-menu"
				>
					<li class="menu-title truncate px-2 py-1 text-xs font-normal">{data.user?.email}</li>
					<li>
						<a href={withOrg('/account')} class="gap-2" onclick={() => userMenu?.hidePopover()}>
							<KeyRound class="h-4 w-4" /> API keys
						</a>
					</li>
					<li>
						<a href={withOrg('/orgs')} class="gap-2" onclick={() => userMenu?.hidePopover()}>
							<Building2 class="h-4 w-4" /> Companies
						</a>
					</li>
					<li class="mt-1 border-t border-base-300 pt-1">
						<button type="button" class="gap-2" onclick={signOut}>
							<LogOut class="h-4 w-4" /> Sign out
						</button>
					</li>
				</ul>
			</div>
		</aside>
	</div>
</div>
