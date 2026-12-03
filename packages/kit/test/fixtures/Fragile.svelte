<script lang="ts">
	let { screen }: { screen: { broken: boolean } } = $props();
	// throws while rendering, like a page reading data that is not there
	const balance = $derived.by(() => {
		if (screen.broken) throw new Error('balance is undefined');
		return 100;
	});
</script>

<p data-ok>Balance: {balance}</p>
