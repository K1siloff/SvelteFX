declare global {
	interface Window {
		/** Injected by CitizenFX into every NUI frame. Absent in a regular browser. */
		GetParentResourceName?: () => string;
	}
}

/** `true` when the page runs inside a FiveM NUI frame, `false` in a regular browser (dev server, tests). */
export function isNui(): boolean {
	return typeof window !== 'undefined' && typeof window.GetParentResourceName === 'function';
}

/**
 * Name of the resource that owns the NUI page, as used in callback URLs
 * (`https://<resource>/<callback>`). Outside FiveM, `fallback` is returned.
 */
export function getResourceName(fallback = 'sveltefx-dev'): string {
	return isNui() ? window.GetParentResourceName!() : fallback;
}
