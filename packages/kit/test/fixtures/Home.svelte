<script lang="ts">
	let { params }: { params: Record<string, string> } = $props();
</script>

<section data-page="home">home {JSON.stringify(params)}</section>
