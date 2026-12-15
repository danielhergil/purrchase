// Hash routing (#/clientes/<id>?store=…&env=…): no server-side fallback needed on either runtime.
// The query part holds the filters, so a view can be bookmarked or shared.
import { useEffect, useState } from "react";

export const BRAND = "Purrchase"; // one constant: swap it here if the trademark check says so
// Seguridad / Soporte / Documentación: no public URLs yet; the links stay hidden until these are set.
export const LINKS: { security?: string; support?: string; docs?: string } = {};

export const parts = () => {
  const [path, q = ""] = location.hash.replace(/^#\/?/, "").split("?");
  return { path: path.split("/").map((p) => { try { return decodeURIComponent(p); } catch { return ""; } }), query: new URLSearchParams(q) };
};

/** Changes filters in place (no history entry) and tells listeners. Empty values are removed. */
export function setQuery(patch: Record<string, string | undefined>) {
  const { path, query } = parts();
  for (const [k, v] of Object.entries(patch)) v ? query.set(k, v) : query.delete(k);
  history.replaceState(null, "", `#/${path.map(encodeURIComponent).join("/")}${query.size ? `?${query}` : ""}`);
  dispatchEvent(new Event("querychange"));
}

/** Re-renders on navigation and on filter changes. */
export function useRoute() {
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => tick((n) => n + 1);
    addEventListener("hashchange", on);
    addEventListener("querychange", on);
    return () => { removeEventListener("hashchange", on); removeEventListener("querychange", on); };
  }, []);
  return parts();
}

/** Global environment filter (Producción by default: Sandbox would inflate every number). */
export const envOf = (q: URLSearchParams) => q.get("env") ?? "Production";
