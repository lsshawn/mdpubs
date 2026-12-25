<script lang="ts">
	/** Companies asking this person to join, above every dashboard page until answered. */
	import { invalidateAll } from '$app/navigation';

	type Invite = { id: string; role: string; orgName: string; invitedBy: string | null };
	let { invites }: { invites: Invite[] } = $props();

	let busy = $state<string | null>(null);
	let failed = $state<string | null>(null);

	async function answer(inviteId: string, accept: boolean) {
		busy = inviteId;
		failed = null;
		try {
			const res = await fetch('/api/invites', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ inviteId, accept })
			});
			if (!res.ok) failed = (await res.json()).message ?? 'That did not work. Try again.';
			await invalidateAll();
		} catch {
			failed = 'Network error. Try again.';
		} finally {
			busy = null;
		}
	}
</script>

{#each invites as i (i.id)}
	<section
		class="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-base-300 bg-base-100 p-4"
		aria-label="Invite from {i.orgName}"
	>
		<p class="min-w-[14rem] flex-1 text-sm">
			{i.invitedBy ?? 'Someone'} invited you to join
			<span class="font-semibold">{i.orgName}</span> as {i.role === 'admin'
				? 'an admin'
				: 'a member'}.
		</p>
		<div class="flex gap-2">
			<button class="btn btn-ghost btn-sm" disabled={!!busy} onclick={() => answer(i.id, false)}
				>Decline</button
			>
			<button class="btn btn-primary btn-sm" disabled={!!busy} onclick={() => answer(i.id, true)}
				>Accept</button
			>
		</div>
	</section>
{/each}
{#if failed}<p class="mb-4 text-sm text-error" role="alert">{failed}</p>{/if}
