// "Todas las apps": totals across the apps this tab holds keys for, each with its breakdown by app, like RevenueCat's
// overview. Only Production-only fields are summed, and MRR only within one currency (no exchange rates).
// No sparklines or deltas: apps snapshot on different days, so summed series would show fake dips.
import { AlertTriangle, ChevronRight, Coins, Gift, LayoutGrid, Users } from "lucide-react";
import { api, apps, switchTo, type SavedApp } from "../api.ts";
import { locale, t } from "../i18n.ts";
import { Card, cx, Kpi, PageHeader, useLoad } from "../ui.tsx";
import { fmtAmount } from "../viz.ts";

type Metrics = { production_by_store: Record<string, number>; trials: number; at_risk: number; mrr: Record<string, Record<string, number>>; webhooks_failed: number };
type Result = { app: SavedApp; m?: Metrics; error?: string };

const nf = (n: number) => n.toLocaleString(locale);
const withAccess = (m: Metrics) => Object.values(m.production_by_store).reduce((a, b) => a + b, 0);
/** MRR per currency, summed over stores. */
const mrrOf = (m: Metrics) => {
  const out: Record<string, number> = {};
  for (const byCur of Object.values(m.mrr)) for (const [c, v] of Object.entries(byCur)) out[c] = Math.round(((out[c] ?? 0) + v) * 100) / 100;
  return out;
};
const money = (by: Record<string, number>) => Object.entries(by).sort((a, b) => b[1] - a[1]).map(([c, v]) => fmtAmount(v, c)).join(" · ") || "—";

/** Loads every app's overview; one failing app shows an error in its row, never blanks the page. */
export function useAllMetrics() {
  return useLoad(async () => {
    const list = apps();
    const res = await Promise.allSettled(list.map((a) => api<Metrics>("GET", "/v1/metrics/overview", undefined, a.sk)));
    return res.map((r, i): Result => (r.status === "fulfilled" ? { app: list[i], m: r.value } : { app: list[i], error: String(r.reason?.message ?? r.reason) }));
  });
}

/** Top apps for one figure, as small lines under its tile. */
const Breakdown = ({ rows, value }: { rows: Result[]; value: (m: Metrics) => number }) => {
  const l = rows.filter((r) => r.m).map((r) => [r.app.name, value(r.m!)] as const).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!l.length) return null;
  return (
    <ul className="mt-2 flex flex-col gap-0.5 px-4 text-xs text-muted">
      {l.slice(0, 3).map(([n, v]) => <li key={n} className="flex justify-between gap-2"><span className="truncate">{n}</span><b className="text-ink">{nf(v)}</b></li>)}
      {l.length > 3 && <li>{t("+{n} más", { n: l.length - 3 })}</li>}
    </ul>
  );
};

export function AllApps() {
  const all = useAllMetrics();
  const rows = all.data ?? [];
  const ok = rows.filter((r) => r.m);
  const sum = (f: (m: Metrics) => number) => ok.reduce((n, r) => n + f(r.m!), 0);
  const totalMrr: Record<string, number> = {};
  for (const r of ok) for (const [c, v] of Object.entries(mrrOf(r.m!))) totalMrr[c] = Math.round(((totalMrr[c] ?? 0) + v) * 100) / 100;

  return (
    <>
      <PageHeader title={t("Todas las apps")} subtitle={t("Totales de producción de las {n} apps de este panel. Pulsa una app para ver su detalle.", { n: rows.length || apps().length })} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div><Kpi icon={Users} tone="pink" label={t("Suscripciones con acceso")} value={all.loading ? "…" : nf(sum(withAccess))} /><Breakdown rows={rows} value={withAccess} /></div>
        <div><Kpi icon={Coins} label={t("MRR estimado")} info={t("Por moneda: no se convierten divisas.")} value={all.loading ? "…" : money(totalMrr)} />
          <ul className="mt-2 flex flex-col gap-0.5 px-4 text-xs text-muted">
            {ok.filter((r) => Object.keys(mrrOf(r.m!)).length).slice(0, 3).map((r) => <li key={r.app.id} className="flex justify-between gap-2"><span className="truncate">{r.app.name}</span><b className="text-ink">{money(mrrOf(r.m!))}</b></li>)}
          </ul>
        </div>
        <div><Kpi icon={AlertTriangle} tone="red" label={t("Suscripciones en riesgo")} value={all.loading ? "…" : nf(sum((m) => m.at_risk))} /><Breakdown rows={rows} value={(m) => m.at_risk} /></div>
        <div><Kpi icon={Gift} tone="amber" label={t("Pruebas gratuitas activas")} value={all.loading ? "…" : nf(sum((m) => m.trials))} /><Breakdown rows={rows} value={(m) => m.trials} /></div>
      </div>
      <Card icon={LayoutGrid} title={t("Apps")} subtitle={t("Producción. Pulsa una fila para entrar en esa app.")}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr><th className="py-2">App</th><th className="text-right">{t("Con acceso")}</th><th className="text-right">{t("MRR estimado")}</th><th className="text-right">{t("En riesgo")}</th><th className="text-right">{t("Pruebas")}</th><th className="text-right">{t("Webhooks fallidos")}</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.app.sk} onClick={() => r.app.id && switchTo(r.app.id, "#/")} className="cursor-pointer border-t border-line hover:bg-peach/30">
                <td className="py-3 font-bold">{r.app.name}</td>
                {r.m ? (
                  <>
                    <td className="text-right">{nf(withAccess(r.m))}</td>
                    <td className="text-right">{money(mrrOf(r.m))}</td>
                    <td className={cx("text-right", r.m.at_risk > 0 && "font-bold text-bad")}>{nf(r.m.at_risk)}</td>
                    <td className="text-right">{nf(r.m.trials)}</td>
                    <td className={cx("text-right", r.m.webhooks_failed > 0 && "font-bold text-bad")}>{nf(r.m.webhooks_failed)}</td>
                  </>
                ) : <td colSpan={5} className="text-right text-bad">{r.error ?? "…"}</td>}
                <td className="w-8 text-right"><ChevronRight className="ml-auto h-4 w-4 text-muted" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

/** Pages that work on one app: pick it (keeps the current page). */
export function PickApp() {
  return (
    <>
      <PageHeader title={t("Elige una app")} subtitle={t("Esta pantalla es por app. «Todas las apps» solo está en el Resumen.")} />
      <Card icon={LayoutGrid} title={t("Apps de este panel")}>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {apps().map((a) => (
            <button key={a.sk} onClick={() => switchTo(a.id)} className="flex items-center justify-between rounded-2xl border border-line px-4 py-3 text-left font-bold hover:bg-peach/40">
              {a.name}<ChevronRight className="h-4 w-4 text-muted" />
            </button>
          ))}
        </div>
      </Card>
    </>
  );
}
