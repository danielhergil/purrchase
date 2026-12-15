import { useEffect, useMemo, useRef, useState } from "react";
import { api, isAll, seg } from "./api.ts";
import { t } from "./i18n.ts";

/** Ctrl/⌘+K: jump to a screen or a customer. Users come from the compact metrics list, loaded once on first open. */
export function CommandPalette({ nav }: { nav: string[][] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [users, setUsers] = useState<string[]>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
      if (e.key === "Escape") setOpen(false);
    };
    const show = () => setOpen(true);
    addEventListener("keydown", on);
    addEventListener("open-palette", show);
    return () => { removeEventListener("keydown", on); removeEventListener("open-palette", show); };
  }, []);
  useEffect(() => {
    if (!open) return;
    setQ(""); setSel(0); input.current?.focus();
    if (isAll()) setUsers([]); // customers are per app: "Todas" only jumps to screens
    else if (!users) api("GET", "/v1/metrics/subscriptions").then((r) => setUsers([...new Set<string>(r.rows.map((x: any) => x.user).filter(Boolean))]), () => setUsers([]));
  }, [open]);
  const items = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pages = nav.filter(([, l]) => l.toLowerCase().includes(term)).map(([slug, l]) => ({ label: l, hint: t("Pantalla"), go: `#/${slug}` }));
    const found = term ? (users ?? []).filter((u) => u.toLowerCase().includes(term)).slice(0, 8).map((u) => ({ label: u, hint: t("Cliente"), go: `#/clientes/${seg(u)}` })) : [];
    const exact = term && !isAll() && !found.some((f) => f.label === q.trim()) ? [{ label: q.trim(), hint: t("Abrir cliente con este ID"), go: `#/clientes/${seg(q.trim())}` }] : [];
    return [...pages, ...found, ...exact];
  }, [q, users, nav]);
  if (!open) return null;
  const go = (i: number) => { if (items[i]) { location.hash = items[i].go; setOpen(false); } };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-scrim/40 pt-24" onClick={() => setOpen(false)}>
      <div className="w-full max-w-lg overflow-hidden rounded-lg border border-line bg-surface shadow-xl" onClick={(e) => e.stopPropagation()}>
        <input ref={input} value={q} placeholder={isAll() ? t("Ir a una pantalla (elige una app para buscar clientes)…") : t("Ir a una pantalla o buscar un cliente…")} aria-label={t("Buscar")}
          className="w-full border-b border-line px-4 py-3 text-sm outline-none"
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            if (e.key === "Enter") go(sel);
          }} />
        <ul className="max-h-80 overflow-auto py-1 text-sm" role="listbox">
          {items.map((it, i) => (
            <li key={it.hint + it.label} role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={() => go(i)}
              className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-2 ${i === sel ? "bg-bg" : ""}`}>
              <span className="truncate">{it.label}</span><span className="shrink-0 text-xs text-muted">{it.hint}</span>
            </li>
          ))}
          {!items.length && <li className="px-4 py-2 text-muted">{t("Nada coincide.")}</li>}
        </ul>
      </div>
    </div>
  );
}
