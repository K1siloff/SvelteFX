<script lang="ts">
	let { params }: { params: Record<string, string> } = $props();
</script>

<section data-page="inventory">inventory {JSON.stringify(params)}</section>
