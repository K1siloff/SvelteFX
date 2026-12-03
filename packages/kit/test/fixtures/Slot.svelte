<script lang="ts">
	let { params }: { params: Record<string, string> } = $props();
</script>

<section data-page="slot">slot {JSON.stringify(params)}</section>
