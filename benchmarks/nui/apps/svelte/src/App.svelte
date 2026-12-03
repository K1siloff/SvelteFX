<!--
	Official Svelte with the message listener found in most FiveM Svelte boilerplates:
	one `message` listener, every message written straight into `$state`.
-->
<script>
	import { onMount } from 'svelte';
	import { FIELDS, PANEL_ROWS } from '../../../shared/spec.js';

	let hud = $state(Object.fromEntries(FIELDS.map((field) => [field, 0])));
	let items = $state([]);
	let visible = $state(false);

	onMount(() => {
		const listener = (event) => {
			const { action, data } = event.data ?? {};
			if (typeof action !== 'string') return;
			if (action.startsWith('hud:')) hud[action.slice(4)] = data;
			else if (action === 'inventory:set') items = data;
			else if (action === 'inventory:slot') items[data.slot].count = data.count;
			else if (action === 'panel:visible') visible = data;
		};
		window.addEventListener('message', listener);
		return () => window.removeEventListener('message', listener);
	});
</script>

<div id="hud">
	{#each FIELDS as field}<span data-k={field}>{hud[field]}</span>{/each}
</div>

<ul id="inv">
	{#each items as item (item.slot)}<li><span>{item.name}</span><b>{item.count}</b></li>{/each}
</ul>

{#if visible}
	<div id="panel">
		<ul>
			{#each PANEL_ROWS as row}<li>{row}</li>{/each}
		</ul>
	</div>
{/if}
