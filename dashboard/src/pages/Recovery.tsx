// Money screen. The cat is allowed here since the design mocks (docs/codex/designs, 6): only in the sidebar and header.
import { useMemo } from "react";
import { AlertTriangle, BarChart3, CalendarDays, CheckCircle2, Coins, Layers, Percent, PieChart, XCircle } from "lucide-react";
import { api } from "../api.ts";
import { locale, t } from "../i18n.ts";
import { Chart } from "../chart.tsx";
import { setQuery, useRoute } from "../nav.ts";
import { Card, Chip, cx, Delta, Err, Kpi, PageHeader, Store, useLoad } from "../ui.tsx";
import { DAY, fmtAmount, INK } from "../viz.ts";

const OUT = { recovered: "#2e9e46", lost: "#ef5b6b", open: "#f2a33a" }; // status colours, each always with its label
const short = (v: number) => new Date(v).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
const pct = (n: number, d: number) => `${((n / (d || 1)) * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;

export function Recovery() {
  const { query } = useRoute();
  const days = [30, 90, 365].includes(Number(query.get("days"))) ? Number(query.get("days")) : 30;
  const m = useLoad(() => api("GET", `/v1/metrics/billing?days=${days}`), [days]);
  const d = m.data;
  const vs = t("vs. {n} d antes", { n: days });
  // Cumulative per day: the sparklines and the evolution chart end at the period totals.
  const cum = useMemo(() => {
    const out: { day: string; started: number; recovered: number; lost: number }[] = [];
    const by = new Map<string, any>((d?.daily ?? []).map((x: any) => [x.day, x]));
    let s = 0, r = 0, l = 0;
    for (let at = Date.now() - days * DAY; at <= Date.now() + DAY / 2; at += DAY) {
      const k = new Date(at).toISOString().slice(0, 10), x = by.get(k);
      s += x?.started ?? 0; r += x?.recovered ?? 0; l += x?.lost ?? 0;
      out.push({ day: k, started: s, recovered: r, lost: l });
    }
    return out;
  }, [d, days]);
  return (
    <>
      <PageHeader title={t("Cobros fallidos")} subtitle={t("Renovaciones que la tienda no pudo cobrar y qué pasó después: recuperadas, perdidas o aún abiertas.")} />
      <div className="flex flex-wrap items-center gap-3">
        <CalendarDays className="h-5 w-5" /><b>{t("Periodo:")}</b>
        <div className="flex overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          {[30, 90, 365].map((n) => (
            <button key={n} onClick={() => setQuery({ days: n === 30 ? undefined : String(n) })}
              className={cx("px-8 py-2 text-sm font-semibold", days === n && "rounded-2xl border border-orange bg-tint text-orange-text")}>{t("{n} días", { n })}</button>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-2 rounded-2xl border border-line bg-surface px-4 py-2 text-sm shadow-card"><CalendarDays className="h-4 w-4" />{short(Date.now() - days * DAY)} – {short(Date.now())}</span>
      </div>
      <Err error={m.error} />
      {d && (
        <>
          <div className="grid gap-4 md:grid-cols-3 2xl:grid-cols-5">
            <Kpi icon={AlertTriangle} label={t("Cobros fallidos")} value={d.started} info={t("Renovaciones que fallaron en el periodo.")} spark={cum.map((x) => x.started)}
              hint={<Delta now={d.started} before={d.previous?.started} good="down" vs={vs} />} />
            <Kpi icon={CheckCircle2} tone="green" label={t("Recuperados")} value={d.recovered} info={t("La tienda acabó cobrando.")} spark={cum.map((x) => x.recovered)}
              hint={<Delta now={d.recovered} before={d.previous?.recovered} vs={vs} />} />
            <Kpi icon={XCircle} tone="red" label={t("Perdidos")} value={d.lost} info={t("La suscripción terminó sin cobrar.")} spark={cum.map((x) => x.lost)}
              hint={<Delta now={d.lost} before={d.previous?.lost} good="down" vs={vs} />} />
            <Kpi icon={Layers} tone="amber" label={t("Abiertos")} value={d.open} info={t("La tienda aún está reintentando.")} hint={t("Aún sin resultado")} />
            <Kpi icon={Percent} tone="violet" label={t("Tasa de recuperación")} value={d.recovery_rate === null ? "—" : pct(d.recovered, d.recovered + d.lost)}
              info={t("Recuperados entre recuperados y perdidos (los abiertos no cuentan).")}
              hint={d.recovery_rate !== null && d.previous?.recovery_rate != null ? <Delta now={d.recovery_rate} before={d.previous.recovery_rate} unit="pp" vs={vs} /> : undefined} />
          </div>
          <Card icon={PieChart} title={t("Resultado de recuperación")} subtitle={t("Qué pasó con los cobros fallidos del periodo.")}>
            {d.started === 0 ? <p className="text-sm text-muted">{t("Ningún cobro fallido en este periodo.")}</p> : (
              <div className="grid items-center gap-6 lg:grid-cols-[1fr_16rem]">
                <div className="flex h-16 w-full gap-0.5 overflow-hidden rounded-full">
                  {([[t("recuperados"), d.recovered, OUT.recovered], [t("perdidos"), d.lost, OUT.lost], [t("abiertos"), d.open, OUT.open]] as const)
                    .filter(([, n]) => n > 0).map(([l, n, c]) => (
                      <div key={l} className="flex min-w-14 flex-col items-center justify-center text-white" style={{ width: `${(n / d.started) * 100}%`, background: c }} title={`${n} ${l}`}>
                        <b className="text-lg leading-tight">{pct(n, d.started)}</b><span className="text-xs">({n} {l})</span>
                      </div>
                    ))}
                </div>
                <ul className="flex flex-col gap-2 text-sm">
                  {([[t("Recuperados"), d.recovered, OUT.recovered], [t("Perdidos"), d.lost, OUT.lost], [t("Abiertos"), d.open, OUT.open]] as const).map(([l, n, c]) => (
                    <li key={l} className="flex items-center gap-2"><svg viewBox="0 0 10 10" className="h-3 w-3" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={c} /></svg>
                      <span className="flex-1">{l}</span><span>{pct(n, d.started)} ({n})</span></li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card icon={Coins} title={t("Dinero")} subtitle={t("Importes recuperados y perdidos por tienda y moneda en el periodo.")}>
              <Money amounts={d.amounts ?? {}} />
            </Card>
            <Card icon={BarChart3} title={t("Evolución de cobros fallidos")} subtitle={t("Acumulado de los últimos {n} días.", { n: days })}>
              <Evolution cum={cum} />
            </Card>
          </div>
        </>
      )}
    </>
  );
}

function Money({ amounts }: { amounts: Record<string, Record<string, { recovered: number; lost: number }>> }) {
  const rows = Object.entries(amounts).flatMap(([store, by]) => Object.entries(by).map(([cur, v]) => ({ store, cur, ...v })));
  if (!rows.length) return <p className="text-sm text-muted">{t("Sin importes todavía.")}</p>;
  return (
    <>
      <table className="w-full text-sm">
        <thead className="bg-inset text-left"><tr><th className="rounded-l-xl px-3 py-2.5 font-extrabold">{t("Tienda")}</th><th className="px-3 font-extrabold">{t("Moneda")}</th><th className="px-3 text-right font-extrabold">{t("Recuperado")}</th><th className="px-3 text-right font-extrabold">{t("Perdido")}</th><th className="rounded-r-xl px-3 text-right font-extrabold" title={t("Recuperado entre recuperado y perdido")}>%</th></tr></thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => {
            const share = r.recovered / (r.recovered + r.lost || 1);
            return (
              <tr key={r.store + r.cur}>
                <td className="px-3 py-3 font-bold"><Store store={r.store} /></td>
                <td className="px-3"><Chip className="bg-soft text-ink">{r.cur}</Chip></td>
                <td className="px-3 text-right">{fmtAmount(r.recovered, r.cur)}</td>
                <td className="px-3 text-right">{fmtAmount(r.lost, r.cur)}</td>
                <td className="px-3 text-right"><Chip className={share >= 0.5 ? "bg-ok-bg text-ok" : "bg-bad-bg text-bad"}>{pct(r.recovered, r.recovered + r.lost)}</Chip></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted">{t("Precio de renovación bruto, antes de la comisión de la tienda. Google lo da sin impuestos; Apple no lo indica. Por eso no se suman tiendas ni monedas.")}</p>
    </>
  );
}

function Evolution({ cum }: { cum: { day: string; started: number; recovered: number; lost: number }[] }) {
  const option = useMemo(() => {
    const last = cum[cum.length - 1];
    const line = (name: string, key: "started" | "recovered" | "lost", color: string, label: string) => ({
      name, type: "line", data: cum.map((x) => x[key]), showSymbol: false, labelLayout: { moveOverlap: "shiftY" }, lineStyle: { width: 2.5, color }, itemStyle: { color },
      areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${color}33` }, { offset: 1, color: `${color}00` }] } },
      endLabel: { show: true, formatter: () => `${last[key]} ${label}`, color: INK.primary, fontWeight: 700, backgroundColor: INK.surface, borderColor: color, borderWidth: 1, borderRadius: 8, padding: [4, 8] },
    });
    return {
      grid: { left: 36, right: 130, top: 36, bottom: 26 },
      legend: { top: 0, left: 0, icon: "circle", itemWidth: 10, textStyle: { color: INK.secondary } },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: cum.map((x) => x.day), boundaryGap: false, axisLine: { lineStyle: { color: INK.axis } }, axisTick: { show: false },
        axisLabel: { color: INK.secondary, formatter: (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" }) } },
      yAxis: { type: "value", minInterval: 1, axisLabel: { color: INK.secondary }, splitLine: { lineStyle: { color: INK.grid } } },
      series: [line(t("Cobros fallidos"), "started", "#f07020", t("fallidos")), line(t("Recuperados"), "recovered", OUT.recovered, t("recuperados")), line(t("Perdidos"), "lost", "#d13a72", t("perdidos"))],
    };
  }, [cum]);
  return <Chart label={t("Cobros fallidos, recuperados y perdidos acumulados por día")} height={280} option={option} />;
}
