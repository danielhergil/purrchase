// Panel language: Spanish and English. The Spanish text is the key (t("Resumen")), so the source reads as before and a missing
// English entry falls back to Spanish. Picked once at load (stored choice, else the browser's); changing it reloads the page.
// test/panel-i18n.test.ts checks that every t("…") in src/ has an English entry.
import { EN } from "./en.ts";

export type Lang = "es" | "en";
const stored = localStorage.getItem("panel.lang");
export const lang: Lang = stored === "es" || stored === "en" ? stored : navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
/** For Intl formatting (dates, money, numbers). */
export const locale = lang === "es" ? "es-ES" : "en-US";
export const setLang = (l: Lang) => { localStorage.setItem("panel.lang", l); location.reload(); };
document.documentElement.lang = lang;

/** Translates a Spanish source string; `{name}` placeholders are filled from `vars`. */
export const t = (es: string, vars?: Record<string, string | number>) => {
  const s = lang === "en" ? EN[es] ?? es : es;
  return vars ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? "")) : s;
};
