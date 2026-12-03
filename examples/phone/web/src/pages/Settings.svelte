<script lang="ts">
	import Icon from '../Icon.svelte';
	import { settings, WALLPAPERS } from '../phone.js';

	const history = settings.history;
	const names = Object.keys(WALLPAPERS) as Array<keyof typeof WALLPAPERS>;
	const MOTIONS = { system: 'System', full: 'On', reduced: 'Reduced', none: 'Off' } as const;
</script>

<section class="page">
	<h1>Settings</h1>

	<fieldset>
		<legend>Wallpaper</legend>
		<div class="wallpapers">
			{#each names as name (name)}
				<label style:background={WALLPAPERS[name]} class:selected={$settings.wallpaper === name}>
					<input
						type="radio"
						name="wallpaper"
						value={name}
						checked={$settings.wallpaper === name}
						onchange={() => settings.patch({ wallpaper: name }, 'wallpaper')}
					/>
					<span>{name}</span>
				</label>
			{/each}
		</div>
	</fieldset>

	<label class="row">
		<input
			type="checkbox"
			checked={$settings.clock24}
			onchange={(e) => settings.patch({ clock24: e.currentTarget.checked }, 'clock')}
		/>
		24-hour clock
	</label>

	<label class="row">
		Animations
		<select
			value={$settings.motion}
			onchange={(e) =>
				settings.patch({ motion: e.currentTarget.value as keyof typeof MOTIONS }, 'animations')}
		>
			{#each Object.entries(MOTIONS) as [value, label] (value)}
				<option {value}>{label}</option>
			{/each}
		</select>
	</label>

	<div class="row">
		<button type="button" disabled={$history.past === 0} onclick={() => settings.undo()}
			><Icon name="undo" size={14} /> Undo</button
		>
		<button type="button" disabled={$history.future === 0} onclick={() => settings.redo()}
			><Icon name="redo" size={14} /> Redo</button
		>
	</div>
	<p class="hint">Saved in the resource KVP: still there after a cache wipe.</p>
</section>

<style>
	.page {
		height: 100%;
		overflow: auto;
		padding: 0 16px;
	}

	h1 {
		margin: 12px 0;
		font-size: 22px;
	}

	fieldset {
		margin: 0 0 14px;
		padding: 0;
		border: 0;
	}

	legend {
		margin-bottom: 8px;
		color: #d4d4d8;
	}

	.wallpapers {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}

	.wallpapers label {
		display: grid;
		align-items: end;
		height: 90px;
		padding: 6px;
		border: 2px solid transparent;
		border-radius: 12px;
		cursor: pointer;
		font-size: 12px;
		text-transform: capitalize;
	}

	.wallpapers label.selected {
		border-color: #fff;
	}

	.wallpapers label:focus-within {
		outline: 2px solid #93c5fd;
	}

	.wallpapers input {
		position: absolute;
		opacity: 0;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 10px 0;
	}

	.row select {
		margin-left: auto;
		padding: 6px 10px;
		border: 0;
		border-radius: 10px;
		background: rgb(255 255 255 / 0.14);
		color: inherit;
	}

	.row select option {
		color: #111;
	}

	.row button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border: 0;
		border-radius: 10px;
		background: rgb(255 255 255 / 0.14);
	}

	.row button:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.hint {
		color: #a1a1aa;
		font-size: 12px;
	}
</style>
