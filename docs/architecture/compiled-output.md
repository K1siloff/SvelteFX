# What a compiled component looks like

This is the real output of the SvelteFX compiler (identical to upstream at the current base) for a small component, with `generate: 'client'` and `dev: false`. It shows what runs in the NUI page, and therefore where runtime costs come from.

## Source

```svelte
<script>
	let count = $state(0);
	let double = $derived(count * 2);
	let { label = 'Clicks' } = $props();
</script>

<button onclick={() => count++}>{label}: {count} ({double})</button>
{#if count > 3}<p>High</p>{/if}
```

## Output

```js
import 'svelte/internal/init-operations';
import 'svelte/internal/disclose-version';
import * as $ from 'svelte/internal/client';

var root = $.from_html(`<p>High</p>`);
var root_1 = $.from_html(`<button> </button> <!>`, 1);

export default function Counter($$anchor, $$props) {
	let count = $.state(0);
	let double = $.derived(() => $.get(count) * 2);
	let label = $.prop($$props, 'label', 3, 'Clicks');
	var fragment = root_1();
	var button = $.first_child(fragment);
	var text = $.only_child(button);
	var node = $.sibling(button, 2);

	{
		var consequent = ($$anchor) => {
			var p = root();

			$.append($$anchor, p);
		};

		$.if(node, ($$render) => {
			if ($.get(count) > 3) $$render(consequent);
		});
	}

	$.template_effect(() =>
		$.set_text(text, `${label() ?? ''}: ${$.get(count) ?? ''} (${$.get(double) ?? ''})`)
	);
	$.delegated('click', button, () => $.update(count));
	$.append($$anchor, fragment);
}

$.delegate(['click']);
```

## How to read it

| Part                                                | Meaning                                                                                                                                             | Cost at run time                                                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `$.from_html(...)` at module level                  | The static HTML of each block, parsed once into a `<template>` and cloned for every instance. `<!>` marks where a block (here `{#if}`) is inserted. | One clone per instance; no per-element creation calls.                                                  |
| `$.state(0)`                                        | A **source**: a reactive value with a version.                                                                                                      | One small object.                                                                                       |
| `$.derived(() => …)`                                | A **derived**: recomputed lazily when a dependency changed and something reads it.                                                                  | Recomputed only when read after a change.                                                               |
| `$.prop($$props, 'label', 3, 'Clicks')`             | Accessor for a prop with a fallback; flags (`3`) tell the runtime how the prop may be used.                                                         | A getter call per read.                                                                                 |
| `$.first_child`, `$.only_child`, `$.sibling`        | Walk the cloned fragment once to find the nodes that will change.                                                                                   | Done once per instance.                                                                                 |
| `$.template_effect(() => $.set_text(…))`            | An **effect** that reads `label`, `count` and `double` and writes one text node. Dependencies are recorded on each run.                             | Re-runs only when one of those values changes; `set_text` skips the DOM write if the text is unchanged. |
| `$.if(node, …)`                                     | A block that mounts or destroys its branch when the condition changes.                                                                              | Branch created on demand.                                                                               |
| `$.delegated('click', …)` + `$.delegate(['click'])` | Event delegation: one listener per event type on the root, not one per element.                                                                     | One listener for all buttons.                                                                           |

## Consequences for FiveM pages

- **Fine-grained updates**: when Lua changes one value, only the effects that read it run. The cost of an update depends on what changed, not on the size of the page.
- **Writing the same value is cheap, writing a new object is not**: assigning a freshly parsed Lua payload to `$state` replaces every nested value, so every effect reading any of them runs. This is why `@sveltefx/fivem-bridge` provides `sync`, which writes only the values that differ (see the `inventory-replace` benchmark).
- **Many messages per frame**: every write schedules a flush of the effects that depend on it. Bridge stores apply at most one update per frame, so a HUD receiving several messages per field and frame renders once (see the `hud-burst` benchmark).

To see the output of your own component: `node -e "import('svelte/compiler').then(({compile}) => console.log(compile(require('fs').readFileSync('App.svelte','utf8'), {generate:'client'}).js.code))"` from a project using SvelteFX, or the "JS output" tab of the official Svelte playground for the upstream equivalent.
