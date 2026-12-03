// React 19 with the `useNuiEvent` hook of the common FiveM React boilerplate.
// Optimised the usual way: state colocated per HUD field, rows memoised and keyed.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FIELDS, PANEL_ROWS } from '../../../shared/spec.js';

const noop = () => {};

function useNuiEvent(action, handler) {
	const saved = useRef(noop);

	useEffect(() => {
		saved.current = handler;
	}, [handler]);

	useEffect(() => {
		const listener = (event) => {
			const { action: name, data } = event.data ?? {};
			if (saved.current && name === action) saved.current(data);
		};
		window.addEventListener('message', listener);
		return () => window.removeEventListener('message', listener);
	}, [action]);
}

function HudField({ field }) {
	const [value, setValue] = useState(0);
	useNuiEvent(`hud:${field}`, setValue);
	return <span data-k={field}>{value}</span>;
}

const Row = memo(
	function Row({ item }) {
		return (
			<li>
				<span>{item.name}</span>
				<b>{item.count}</b>
			</li>
		);
	},
	// Rows are rebuilt from JSON on every message: compare values, not object identity.
	(previous, next) =>
		previous.item.name === next.item.name && previous.item.count === next.item.count
);

function Inventory() {
	const [items, setItems] = useState([]);
	useNuiEvent('inventory:set', setItems);
	const patch = useCallback(({ slot, count }) => {
		setItems((previous) => {
			const next = previous.slice();
			next[slot] = { ...previous[slot], count };
			return next;
		});
	}, []);
	useNuiEvent('inventory:slot', patch);

	return (
		<ul id="inv">
			{items.map((item) => (
				<Row key={item.slot} item={item} />
			))}
		</ul>
	);
}

function Panel() {
	const [visible, setVisible] = useState(false);
	useNuiEvent('panel:visible', setVisible);
	if (!visible) return null;
	return (
		<div id="panel">
			<ul>
				{PANEL_ROWS.map((row) => (
					<li key={row}>{row}</li>
				))}
			</ul>
		</div>
	);
}

function App() {
	useLayoutEffect(() => {
		window.__mounted = performance.now();
	}, []);

	return (
		<>
			<div id="hud">
				{FIELDS.map((field) => (
					<HudField key={field} field={field} />
				))}
			</div>
			<Inventory />
			<Panel />
		</>
	);
}

createRoot(document.getElementById('app')).render(<App />);
