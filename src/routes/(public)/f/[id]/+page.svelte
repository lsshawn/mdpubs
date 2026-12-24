<script lang="ts">
	import FormRunner from '#lib/form/FormRunner.svelte';

	let { data } = $props();
	let blocked = $derived(
		data.form.config.closed
			? 'This form is closed. It is not taking answers any more.'
			: data.inviteInvalid
				? 'This invite link is not valid. Ask the person who sent it for a new one.'
				: data.blockedByInvite
					? 'This form is by invite only. Open it from the link you were sent.'
					: null
	);
</script>

<svelte:head>
	<title>{data.form.title}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#if data.manager}
	<a
		href="/notes/{data.id}/responses"
		class="btn btn-ghost btn-xs fixed top-3 right-3 z-20"
		data-sveltekit-reload>Responses</a
	>
{/if}

<FormRunner
	id={data.id}
	form={data.form}
	email={data.email}
	emailFixed={data.emailFixed}
	invite={data.invite}
	hidden={data.hidden}
	editing={data.editing}
	initial={data.initial}
	{blocked}
/>
