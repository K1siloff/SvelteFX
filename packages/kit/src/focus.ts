const FOCUSABLE = [
	'a[href]',
	'button:not([disabled])',
	'input:not([disabled]):not([type="hidden"])',
	'select:not([disabled])',
	'textarea:not([disabled])',
	'[tabindex]:not([tabindex="-1"])',
	'[contenteditable="true"]'
].join(',');

/** Elements inside `root` that Tab can reach, in document order. */
export function focusableElements(root: ParentNode): HTMLElement[] {
	return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
		(element) => !element.hidden && !element.closest('[inert]')
	);
}

/**
 * Svelte action (`use:focusTrap`) or plain function: keeps Tab and Shift+Tab inside `node`, moves
 * the focus into it, and gives the focus back to the previous element when removed.
 */
export function focusTrap(node: HTMLElement, options: { initial?: HTMLElement | null } = {}) {
	const previous = document.activeElement as HTMLElement | null;

	const on_keydown = (event: KeyboardEvent) => {
		if (event.key !== 'Tab') return;
		const items = focusableElements(node);
		if (items.length === 0) {
			event.preventDefault();
			node.focus();
			return;
		}
		const first = items[0];
		const last = items[items.length - 1];
		const active = document.activeElement;
		if (event.shiftKey && (active === first || !node.contains(active))) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && (active === last || !node.contains(active))) {
			event.preventDefault();
			first.focus();
		}
	};

	node.addEventListener('keydown', on_keydown);
	const target = options.initial ?? focusableElements(node)[0] ?? node;
	if (target === node && !node.hasAttribute('tabindex')) node.tabIndex = -1;
	target.focus();

	return {
		destroy() {
			node.removeEventListener('keydown', on_keydown);
			if (previous?.isConnected) previous.focus();
		}
	};
}
