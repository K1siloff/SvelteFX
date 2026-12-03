<!--
	SvelteFX: same markup, messages go through @sveltefx/fivem-bridge.
	HUD fields and the panel are written into `$state` at most once per frame (`coalesce: 'frame'`).
	A full inventory is diffed against the previous one (bridge.sync, owned) so only changed
	values are written to `$state`; slot patches go through the same sync, and payloads and
	patches are applied once per frame, in order.
-->
<script>
	import { createBridge } from '@sveltefx/fivem-bridge';
	import { onDestroy } from 'svelte';
	import { FIELDS, PANEL_ROWS } from '../../../shared/spec.js';

	const bridge = createBridge();
	const frame = { coalesce: 'frame' };

	const hud = $state(Object.fromEntries(FIELDS.map((field) => [field, 0])));
	for (const field of FIELDS) bridge.on(`hud:${field}`, (value) => (hud[field] = value), frame);

	let visible = $state(false);
	bridge.on('panel:visible', (value) => (visible = value), frame);

	const items = $state([]);
	const inventory = bridge.sync('inventory:set', items, {
		key: 'slot',
		owned: true,
		coalesce: 'frame'
	});
	bridge.on('inventory:slot', (data) => inventory.patch([data.slot, 'count'], data.count));

	onDestroy(() => bridge.dispose());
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
