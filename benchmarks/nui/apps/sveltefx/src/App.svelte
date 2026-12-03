<!--
	SvelteFX: same markup, messages go through @sveltefx/fivem-bridge.
	HUD fields and the panel use bridge stores (applied at most once per frame).
	A full inventory is diffed against the previous one (bridge.sync, owned) so only changed
	values are written to `$state`; slot patches go through the same sync, and payloads and
	patches are applied once per frame, in order.
-->
<script>
	import { createBridge } from '@sveltefx/fivem-bridge';
	import { onDestroy } from 'svelte';
	import { fromStore } from 'svelte/store';
	import { FIELDS, PANEL_ROWS } from '../../../shared/spec.js';

	const bridge = createBridge();
	const hud = FIELDS.map((field) => ({ field, value: fromStore(bridge.store(`hud:${field}`, 0)) }));
	const visible = bridge.store('panel:visible', false);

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
	{#each hud as h}<span data-k={h.field}>{h.value.current}</span>{/each}
</div>

<ul id="inv">
	{#each items as item (item.slot)}<li><span>{item.name}</span><b>{item.count}</b></li>{/each}
</ul>

{#if $visible}
	<div id="panel">
		<ul>
			{#each PANEL_ROWS as row}<li>{row}</li>{/each}
		</ul>
	</div>
{/if}
