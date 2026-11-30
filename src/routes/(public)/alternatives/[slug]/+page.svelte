<script lang="ts">
	import ArticlePage from '#lib/components/ArticlePage.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<ArticlePage {data} />
