// Shared by the three apps so they render exactly the same thing.

/** HUD fields; Lua sends each one as its own message (`hud:<field>`), as most FiveM HUDs do. */
export const FIELDS = ['health', 'armour', 'speed', 'fuel', 'rpm', 'gear', 'ammo', 'street'];

/** Rows rendered by the panel that the open/close scenario mounts and unmounts. */
export const PANEL_ROWS = Array.from({ length: 100 }, (_, i) => `Option ${i + 1}`);
