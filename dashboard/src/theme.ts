// Light / dark / follow the system. public/theme.js applies the class before first paint; this module only reads and changes it.
// Charts and cats read `dark` once at load, so a change reloads the page (same as modo serio).
export type Theme = "system" | "light" | "dark";
export const theme = (): Theme => (localStorage.getItem("panel.theme") as Theme) || "system";
export const dark = document.documentElement.classList.contains("dark");
export const setTheme = (t: Theme) => { localStorage.setItem("panel.theme", t); location.reload(); };
// The OS flips while the panel is open and we follow it: reload so charts redraw.
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (theme() === "system") location.reload(); });
