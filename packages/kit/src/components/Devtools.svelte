<!--
	In-page DevTools for NUI pages: Lua messages, NUI callbacks with their round-trip time, errors,
	and the states created with a `name` (value, undo/redo). Toggle with `toggleKey` (F2 by default).
	Needs a bridge created with `inspect: true` for the traffic tabs.

	Keep it out of production builds with a dynamic import:
	{#if import.meta.env.DEV}
		{#await import('@sveltefx/kit/Devtools.svelte') then { default: Devtools }}<Devtools {bridge} />{/await}
	{/if}

	Icons: Lucide (ISC license), inlined.
-->
<script lang="ts">
	import type { Bridge, InspectorEntry } from '@sveltefx/fivem-bridge';
	import { untrack } from 'svelte';
	import { devtoolsStates, type StateChange } from '../devtools.js';
	import {
		componentProfile,
		componentTree,
		installComponentDevtools,
		refreshComponentTree,
		resetProfile,
		setProfiling,
		type ComponentNode
	} from '../component-devtools.js';
	import { clearLeaks, isLeakDetectionInstalled, leakReports } from '../leaks.js';

	// Components created from now on are seen even if installComponentDevtools() was not called
	// before mount (call it there to also see the first ones).
	installComponentDevtools();

	interface Props {
		bridge?: Bridge<any>;
		open?: boolean;
		toggleKey?: string;
		/** Entries listed per tab, newest first. */
		limit?: number;
	}

	let { bridge, open = $bindable(false), toggleKey = 'F2', limit = 100 }: Props = $props();

	type Tab = 'messages' | 'calls' | 'states' | 'components' | 'profiler' | 'leaks';
	let tab = $state<Tab>('messages');
	let filter = $state('');
	let paused = $state(false);
	let entries = $state.raw<readonly InspectorEntry[]>([]);
	let cleared_before = $state(0);
	let values = $state.raw<Record<string, unknown>>({});
	let histories = $state.raw<Record<string, { past: number; future: number }>>({});
	let changes = $state.raw<Record<string, readonly StateChange[]>>({});
	const CHANGES_KEPT = 50;

	const MESSAGE_KINDS = new Set(['event', 'dropped', 'invalid']);
	/** One frame at 60 FPS: flushes longer than this risk a dropped frame. */
	const FRAME_MS = 1000 / 60;
	const TIMELINE_BARS = 120;

	$effect(() => {
		const inspector = bridge?.inspector;
		if (!inspector) return;
		return inspector.subscribe((list) => {
			if (!untrack(() => paused)) entries = list;
		});
	});

	const states = $derived([...$devtoolsStates.values()]);

	$effect(() => {
		// Plain copies, so the effect does not depend on the `$state` it writes.
		let current_values: Record<string, unknown> = {};
		let current_histories: Record<string, { past: number; future: number }> = {};
		// Kept when a state is added or removed later.
		let current_changes = untrack(() => changes);
		const record = (name: string, change: StateChange) => {
			const list = [...(current_changes[name] ?? []), change];
			current_changes = { ...current_changes, [name]: list.slice(-CHANGES_KEPT) };
			changes = current_changes;
		};
		const stops = states.flatMap((entry) => {
			if (!current_changes[entry.name]) {
				record(entry.name, { action: 'seen', value: entry.store.current, time: performance.now() });
			}
			return [
				entry.store.subscribe((value) => {
					current_values = { ...current_values, [entry.name]: value };
					values = current_values;
				}),
				entry.history?.subscribe((value) => {
					current_histories = { ...current_histories, [entry.name]: value };
					histories = current_histories;
				}) ?? (() => {}),
				entry.changes?.((change) => record(entry.name, change)) ?? (() => {})
			];
		});
		return () => stops.forEach((stop) => stop());
	});

	const visible = $derived.by(() => {
		const needle = filter.trim().toLowerCase();
		const result: InspectorEntry[] = [];
		for (let i = entries.length - 1; i >= 0 && result.length < limit; i--) {
			const entry = entries[i];
			if (entry.id <= cleared_before) break;
			if (tab !== 'messages' && tab !== 'calls') break;
			if (MESSAGE_KINDS.has(entry.kind) !== (tab === 'messages')) continue;
			if (needle && !entry.name.toLowerCase().includes(needle)) continue;
			result.push(entry);
		}
		return result;
	});

	const stats = $derived.by(() => {
		const recent = entries.filter((e) => e.id > cleared_before);
		const last = recent.at(-1)?.time ?? 0;
		const per_second = recent.filter((e) => e.kind === 'event' && last - e.time <= 1000).length;
		const durations = recent
			.filter((e) => e.kind === 'response' && e.duration !== undefined)
			.map((e) => e.duration as number);
		const average = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
		const problems = recent.filter((e) => e.kind === 'error' || e.kind === 'invalid').length;
		return { per_second, average, problems };
	});

	const is_devtools = (node: ComponentNode) =>
		node.name === 'Devtools' && (node.file ?? '').includes('Devtools.svelte');
	function filter_tree(nodes: readonly ComponentNode[], needle: string): ComponentNode[] {
		const result: ComponentNode[] = [];
		for (const node of nodes) {
			if (is_devtools(node)) continue;
			const children = filter_tree(node.children, needle);
			if (!needle || node.name.toLowerCase().includes(needle) || children.length > 0) {
				result.push({ ...node, children });
			}
		}
		return result;
	}
	// The panel's own updates are not the page's: leave them out of the profile.
	const profile_rows = $derived(
		$componentProfile.components
			.filter((row) => !(row.name === 'Devtools' && (row.file ?? '').includes('Devtools.svelte')))
			.slice(0, limit)
	);
	const visible_tree = $derived(filter_tree($componentTree, filter.trim().toLowerCase()));

	$effect(() => {
		if (open && tab === 'components') refreshComponentTree();
	});

	// read when the tab is shown: installLeakDetection() is called before mount()
	const leak_detection = $derived(tab === 'leaks' && isLeakDetectionInstalled());
	const TABS: Array<[Tab, string]> = [
		['messages', 'Messages'],
		['calls', 'Calls'],
		['states', 'States'],
		['components', 'Components'],
		['profiler', 'Profiler'],
		['leaks', 'Leaks']
	];

	function preview(value: unknown): string {
		let text: string;
		try {
			text = JSON.stringify(value) ?? String(value);
		} catch {
			text = String(value);
		}
		return text.length > 160 ? `${text.slice(0, 157)}...` : text;
	}

	function pretty(value: unknown): string {
		try {
			return JSON.stringify(value, null, 2) ?? String(value);
		} catch {
			return String(value);
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== toggleKey || event.defaultPrevented) return;
		event.preventDefault();
		open = !open;
	}
</script>

<svelte:window {onkeydown} />

{#snippet component_node(node: ComponentNode, depth: number)}
	<div class="component" style:padding-left="{0.6 + depth * 0.9}rem" title={node.file ?? ''}>
		<span class="tag">&lt;{node.name}&gt;</span>
		{#if node.file}<span class="file">{node.file.split('/').slice(-2).join('/')}</span>{/if}
	</div>
	{#each node.children as child (child.id)}{@render component_node(child, depth + 1)}{/each}
{/snippet}

{#if open}
	<section class="sfx-devtools" aria-label="SvelteFX DevTools">
		<header>
			<strong>SvelteFX DevTools</strong>
			<span class="stat" title="Lua messages during the last second">{stats.per_second} msg/s</span>
			<span class="stat" title="Average NUI callback round trip"
				>{stats.average.toFixed(1)} ms/call</span
			>
			<span class="stat" class:bad={stats.problems > 0} title="Errors and invalid payloads"
				>{stats.problems} errors</span
			>
			<span class="spacer"></span>
			<button
				type="button"
				aria-label={paused ? 'Resume' : 'Pause'}
				title={paused ? 'Resume' : 'Pause'}
				onclick={() => (paused = !paused)}
			>
				{#if paused}
					<svg viewBox="0 0 24 24"><polygon points="6 3 20 12 6 21 6 3" /></svg>
				{:else}
					<svg viewBox="0 0 24 24"
						><rect x="14" y="4" width="4" height="16" rx="1" /><rect
							x="6"
							y="4"
							width="4"
							height="16"
							rx="1"
						/></svg
					>
				{/if}
			</button>
			<button
				type="button"
				aria-label="Clear"
				title="Clear"
				onclick={() => (cleared_before = entries.at(-1)?.id ?? 0)}
			>
				<svg viewBox="0 0 24 24"
					><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path
						d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"
					/></svg
				>
			</button>
			<button
				type="button"
				aria-label="Close"
				title="Close ({toggleKey})"
				onclick={() => (open = false)}
			>
				<svg viewBox="0 0 24 24"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
			</button>
		</header>

		<div class="tabs" role="tablist">
			{#each TABS as [value, text] (value)}
				<button type="button" role="tab" aria-selected={tab === value} onclick={() => (tab = value)}
					>{text}{#if value === 'leaks' && $leakReports.length > 0}<span class="badge"
							>{$leakReports.length}</span
						>{/if}</button
				>
			{/each}
			{#if tab === 'messages' || tab === 'calls' || tab === 'components'}
				<input
					type="search"
					placeholder="Filter by name"
					aria-label="Filter by name"
					bind:value={filter}
				/>
			{/if}
		</div>

		<div class="body">
			{#if tab === 'components'}
				{#each visible_tree as node (node.id)}
					{@render component_node(node, 0)}
				{:else}
					<p class="empty">
						No component seen yet. Call <code>installComponentDevtools()</code> before
						<code>mount()</code>, in development.
					</p>
				{/each}
			{:else if tab === 'profiler'}
				<div class="profiler-bar">
					<button type="button" onclick={() => setProfiling(!$componentProfile.recording)}>
						{$componentProfile.recording ? 'Stop' : 'Record'}
					</button>
					<button type="button" onclick={resetProfile}>Reset</button>
					<span class="stat">{$componentProfile.flushes} flushes</span>
					<span class="stat">{$componentProfile.flushTime.toFixed(1)} ms total</span>
					<span class="stat">{$componentProfile.maxFlush.toFixed(2)} ms max</span>
				</div>
				{@const timeline = $componentProfile.timeline}
				{#if timeline.length > 0}
					{@const longest = Math.max(...timeline.map((f) => f.duration))}
					<!-- The scale follows the longest flush; the frame line shows once a flush gets near it. -->
					{@const top = Math.max(longest * 1.25, 1)}
					<figure class="timeline">
						<svg
							viewBox="0 0 {TIMELINE_BARS} 40"
							preserveAspectRatio="none"
							role="img"
							aria-label="Duration of the last {timeline.length} flushes"
						>
							{#each timeline as flush, i (flush.time + ':' + i)}
								{@const height = Math.max(1, (flush.duration / top) * 40)}
								<rect
									x={TIMELINE_BARS - timeline.length + i + 0.1}
									y={40 - height}
									width="0.8"
									{height}
									class:slow={flush.duration > FRAME_MS}
									><title>{flush.duration.toFixed(2)} ms</title></rect
								>
							{/each}
							{#if FRAME_MS <= top}
								<line
									x1="0"
									x2={TIMELINE_BARS}
									y1={40 - (FRAME_MS / top) * 40}
									y2={40 - (FRAME_MS / top) * 40}
								/>
							{/if}
						</svg>
						<figcaption>
							Last {timeline.length} flushes, scale 0–{top.toFixed(1)} ms. A 60 FPS frame lasts
							{FRAME_MS.toFixed(1)} ms{#if FRAME_MS <= top}&nbsp;(dashed line){/if}.
						</figcaption>
					</figure>
				{/if}
				<table>
					<thead>
						<tr
							><th>Component</th><th>Updates</th><th>Total ms</th><th>Avg ms</th><th>Max ms</th><th
								>Updated by</th
							></tr
						>
					</thead>
					<tbody>
						{#each profile_rows as row (row.name + row.file)}
							<tr title={row.file ?? ''}>
								<td class="name">{row.name}</td>
								<td>{row.updates}</td>
								<td>{row.time.toFixed(2)}</td>
								<td>{(row.time / row.updates).toFixed(3)}</td>
								<td>{row.max.toFixed(2)}</td>
								<td class="causes">
									{#each row.causes as cause (cause.label)}<span
											class="cause"
											title="last value: {cause.value}">{cause.label} ×{cause.count}</span
										>{/each}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
				{#if profile_rows.length === 0}
					<p class="empty">
						Press Record, use the page, then read which components update most and which values made
						them update.
					</p>
				{/if}
			{:else if tab === 'leaks'}
				{#if !leak_detection}
					<p class="empty">
						Call <code>installLeakDetection(&lbrace; bridges: [bridge] &rbrace;)</code> before
						<code>mount()</code>, in development, to list the listeners, timers and bridge
						subscriptions that outlive their component.
					</p>
				{:else}
					<div class="profiler-bar">
						<button type="button" onclick={clearLeaks}>Clear</button>
						<span class="stat">{$leakReports.length} found</span>
					</div>
					{#if $leakReports.length > 0}
						<table>
							<thead>
								<tr
									><th>Component</th><th class="causes">Left behind</th><th class="causes"
										>Created at</th
									><th>Times</th></tr
								>
							</thead>
							<tbody>
								{#each $leakReports as leak (leak.source + leak.detail + leak.problem)}
									<tr title={leak.file ?? ''}>
										<td class="name">{leak.component}</td>
										<td class="causes"
											><span class="cause">{leak.detail}</span>
											{leak.problem === 'still-active' ? 'still active' : 'ran after destroy'}</td
										>
										<td class="causes" title={leak.source}
											>{leak.source.split('/').slice(-2).join('/')}</td
										>
										<td>{leak.count}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					{:else}
						<p class="empty">
							No leak found. Open and close your menus: what a destroyed component leaves behind
							(listeners on window or document, intervals, timers, frames, bridge subscriptions)
							shows up here.
						</p>
					{/if}
				{/if}
			{:else if tab === 'states'}
				{#each states as entry (entry.name)}
					<details open>
						<summary>
							<span class="name">{entry.name}</span>
							{#if entry.undo && entry.redo}
								{@const history = histories[entry.name] ?? { past: 0, future: 0 }}
								<button
									type="button"
									aria-label="Undo"
									title="Undo"
									disabled={history.past === 0}
									onclick={() => entry.undo?.()}
								>
									<svg viewBox="0 0 24 24"
										><path d="M9 14 4 9l5-5" /><path
											d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"
										/></svg
									>
								</button>
								<button
									type="button"
									aria-label="Redo"
									title="Redo"
									disabled={history.future === 0}
									onclick={() => entry.redo?.()}
								>
									<svg viewBox="0 0 24 24"
										><path d="m15 14 5-5-5-5" /><path
											d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"
										/></svg
									>
								</button>
							{/if}
						</summary>
						<pre>{pretty(values[entry.name])}</pre>
						{#if (changes[entry.name]?.length ?? 0) > 1}
							<ol class="changes" aria-label="Changes of {entry.name}">
								{#each [...(changes[entry.name] ?? [])].reverse() as change, index (change.time + change.action + index)}
									<li title={preview(change.value)}>
										<span class="time">{(change.time / 1000).toFixed(2)}s</span>
										<span class="action">{change.action}</span>
										<span class="value">{preview(change.value)}</span>
										{#if entry.restore && index > 0}
											<button type="button" onclick={() => entry.restore?.(change.value)}>
												Restore
											</button>
										{/if}
									</li>
								{/each}
							</ol>
						{/if}
					</details>
				{:else}
					<p class="empty">
						No state registered. Create one with <code>createState(value, &#123; name &#125;)</code
						>.
					</p>
				{/each}
			{:else if !bridge?.inspector}
				<p class="empty">Create the bridge with <code>inspect: true</code> to see its traffic.</p>
			{:else}
				{#each visible as entry (entry.id)}
					<details class="entry {entry.kind}">
						<summary>
							<span class="time">{(entry.time / 1000).toFixed(3)}s</span>
							<span class="kind">{entry.kind}</span>
							<span class="name">{entry.name}</span>
							{#if entry.duration !== undefined}<span class="duration"
									>{entry.duration.toFixed(1)} ms</span
								>{/if}
							{#if entry.seq !== undefined}<span class="seq">#{entry.seq}</span>{/if}
							<span class="preview">{entry.error ?? preview(entry.payload)}</span>
						</summary>
						<pre>{entry.error ? `${entry.error}\n\n` : ''}{pretty(entry.payload)}</pre>
					</details>
				{:else}
					<p class="empty">Nothing yet.</p>
				{/each}
			{/if}
		</div>
	</section>
{/if}

<style>
	.sfx-devtools {
		position: fixed;
		right: 0.75rem;
		bottom: 0.75rem;
		width: min(44rem, calc(100vw - 1.5rem));
		height: min(26rem, calc(100vh - 1.5rem));
		display: flex;
		flex-direction: column;
		background: #0f1115f2;
		color: #d7dae0;
		font:
			12px/1.4 ui-monospace,
			SFMono-Regular,
			Consolas,
			monospace;
		border: 1px solid #2a2f3a;
		border-radius: 0.5rem;
		box-shadow: 0 1rem 2rem rgb(0 0 0 / 0.5);
		z-index: 2147483000;
	}

	header,
	.tabs {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.4rem 0.6rem;
		border-bottom: 1px solid #2a2f3a;
	}

	.tabs button {
		grid-auto-flow: column;
		align-items: center;
		white-space: nowrap;
	}

	.spacer {
		flex: 1;
	}

	.stat {
		padding: 0.05rem 0.4rem;
		border-radius: 0.25rem;
		background: #1c2029;
	}

	.stat.bad {
		background: #4c1d1d;
		color: #fca5a5;
	}

	button {
		display: inline-grid;
		place-items: center;
		padding: 0.15rem 0.35rem;
		border: 1px solid #2a2f3a;
		border-radius: 0.25rem;
		background: #1c2029;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.4;
		cursor: default;
	}

	button[aria-selected='true'] {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
	}

	input {
		margin-left: auto;
		padding: 0.15rem 0.4rem;
		border: 1px solid #2a2f3a;
		border-radius: 0.25rem;
		background: #0b0d11;
		color: inherit;
		font: inherit;
	}

	svg {
		width: 14px;
		height: 14px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.body {
		flex: 1;
		overflow: auto;
		padding: 0.25rem 0;
	}

	summary {
		display: flex;
		gap: 0.6rem;
		align-items: center;
		padding: 0.15rem 0.6rem;
		cursor: pointer;
		white-space: nowrap;
	}

	summary:hover {
		background: #1a1e27;
	}

	.time,
	.seq {
		color: #7b8394;
	}

	.kind {
		min-width: 4.5rem;
		color: #60a5fa;
	}

	.dropped .kind {
		color: #a1a1aa;
	}

	.invalid .kind,
	.error .kind {
		color: #f87171;
	}

	.response .kind {
		color: #4ade80;
	}

	.name {
		color: #f5f5f5;
	}

	.duration {
		color: #fbbf24;
	}

	.preview {
		overflow: hidden;
		text-overflow: ellipsis;
		color: #9ca3af;
	}

	pre {
		margin: 0.2rem 0.6rem 0.5rem 1.6rem;
		padding: 0.4rem;
		max-height: 14rem;
		overflow: auto;
		background: #0b0d11;
		border-radius: 0.25rem;
	}

	.component {
		display: flex;
		gap: 0.6rem;
		padding-top: 0.1rem;
		padding-bottom: 0.1rem;
		white-space: nowrap;
	}

	.tag {
		color: #c084fc;
	}

	.file {
		color: #7b8394;
	}

	.timeline {
		margin: 6px 10px;
	}

	.timeline svg {
		display: block;
		width: 100%;
		height: 48px;
		/* not an icon: no stroke from the icon style above */
		stroke: none;
		background: rgb(255 255 255 / 0.03);
	}

	.timeline figcaption {
		margin-top: 2px;
		color: #71717a;
		font-size: 11px;
	}

	.timeline rect {
		fill: #60a5fa;
	}

	.timeline rect.slow {
		fill: #f87171;
	}

	.timeline line {
		stroke: #fbbf24;
		stroke-width: 0.3;
		stroke-dasharray: 1 1;
		vector-effect: non-scaling-stroke;
	}

	.changes {
		margin: 4px 0 0;
		padding: 0 10px;
		list-style: none;
		max-height: 160px;
		overflow: auto;
	}

	.changes li {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 2px 0;
		border-top: 1px solid rgb(255 255 255 / 0.05);
	}

	.changes .time {
		color: #71717a;
		min-width: 56px;
	}

	.changes .action {
		color: #c084fc;
		min-width: 56px;
	}

	.changes .value {
		flex: 1;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.profiler-bar {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		padding: 0.3rem 0.6rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
	}

	th,
	td {
		padding: 0.15rem 0.6rem;
		text-align: right;
	}

	th:first-child,
	td:first-child {
		text-align: left;
	}

	th {
		color: #7b8394;
		font-weight: normal;
	}

	.empty {
		padding: 0.6rem;
		color: #7b8394;
	}

	.causes {
		text-align: left;
	}

	.badge {
		display: inline-block;
		margin-left: 0.35rem;
		line-height: 1.3;
		padding: 0 0.35rem;
		border-radius: 999px;
		background: #f87171;
		color: #111;
		font-size: 0.85em;
	}

	.cause {
		display: inline-block;
		margin: 0 4px 2px 0;
		padding: 0 5px;
		border-radius: 4px;
		background: rgb(255 255 255 / 0.08);
		font-family: ui-monospace, monospace;
		white-space: nowrap;
	}
</style>
