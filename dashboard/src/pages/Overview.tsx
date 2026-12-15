import { useMemo, useState } from "react";
import {
  Activity as ActivityIcon, AlertTriangle, BarChart3, CalendarDays, ChevronLeft, ChevronRight, Coins, Database, Gift, Layers, RefreshCw, Store as StoreIcon,
  User, Users, Webhook, X,
} from "lucide-react";
import { api, fmtDate, seg } from "../api.ts";
import { locale, t } from "../i18n.ts";
import { Chart } from "../chart.tsx";
import { StoreLogo } from "../logos.tsx";
import { envOf, setQuery, useRoute } from "../nav.ts";
import { Badge, Button, Card, Cat, Chip, cx, Delta, Err, Kpi, Notice, PageHeader, SandboxNotice, Select, storeName, useLoad } from "../ui.tsx";
import {
  ACTIVITY, applyFilters, atRisk, byStoreCurrency, cohorts, DAY, estimatedActive, fmtAmount, INK, mrr, SEQ, severity, STATUS_ES, STORE_COLOR, STORE_SHADES,
  upcoming, type Filters, type Row,
} from "../viz.ts";

const axis = { axisLine: { lineStyle: { color: INK.axis } }, axisTick: { show: false }, axisLabel: { color: INK.secondary }, splitLine: { lineStyle: { color: INK.grid } } };
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const nf = (n: number) => n.toLocaleString(locale);
const groupBy = <T,>(l: T[], k: (x: T) => string) => {
  const out: Record<string, T[]> = {};
  for (const x of l) (out[k(x)] ??= []).push(x);
  return out;
};

export function Overview() {
  const { query } = useRoute();
  const f: Filters = { store: query.get("store") ?? undefined, product: query.get("product") ?? undefined, status: query.get("status") ?? undefined, env: envOf(query) };
  const subs = useLoad(() => api("GET", "/v1/metrics/subscriptions"));
  const overview = useLoad(() => api("GET", "/v1/metrics/overview"));
  const daily = useLoad(() => api("GET", "/v1/metrics/daily?days=90"));
  const [actDays, setActDays] = useState(30);
  const activity = useLoad(() => api("GET", `/v1/metrics/activity?days=${actDays}&environment=${seg(f.env)}`), [f.env, actDays]);
  const app = useLoad(() => api("GET", "/v1/app"));

  const all: Row[] = subs.data?.rows ?? [];
  const now: number = subs.data?.now ?? Date.now();
  const rows = useMemo(() => applyFilters(all, f), [all, f.store, f.product, f.status, f.env]);
  const products = useMemo(() => [...new Set(all.filter((r) => !f.store || r.store === f.store).map((r) => r.product))].sort(), [all, f.store]);
  const set = (p: Partial<Filters>) => setQuery(p as Record<string, string | undefined>);

  return (
    <>
      <PageHeader title={t("Resumen")} subtitle={t("Una vista completa del estado de tus suscripciones, ingresos y salud del negocio.")} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <Select icon={CalendarDays} label={t("Tienda")} value={f.store ?? ""} onChange={(e) => set({ store: e.target.value || undefined, product: undefined })}>
          <option value="">{t("Todas las tiendas")}</option><option value="app_store">App Store</option><option value="google_play">Google Play</option>
        </Select>
        <Select icon={Layers} label={t("Producto")} value={f.product ?? ""} onChange={(e) => set({ product: e.target.value || undefined })}>
          <option value="">{t("Todos los productos")}</option>{products.map((p) => <option key={p} value={p}>{p}</option>)}
        </Select>
        <Select icon={ActivityIcon} label={t("Estado")} value={f.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })}>
          <option value="">{t("Todos los estados")}</option>{Object.entries(STATUS_ES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Select icon={Database} label={t("Entorno")} value={f.env} onChange={(e) => setQuery({ env: e.target.value === "Production" ? undefined : e.target.value })}>
          <option value="Production">{t("Producción")}</option><option value="Sandbox">{t("Pruebas (sandbox)")}</option>
        </Select>
        <Button variant="ghost" className="shadow-card" disabled={!(f.store || f.product || f.status)} onClick={() => set({ store: undefined, product: undefined, status: undefined })}>
          <X className="h-4 w-4" />{t("Quitar filtros")}
        </Button>
      </div>
      <Err error={subs.error ?? overview.error} />
      <SandboxNotice rows={all} env={f.env} />
      {subs.data?.truncated && <Notice tone="warn">{t("Hay más de 5000 compras: la historia y la retención no incluyen las más antiguas ya caducadas.")}</Notice>}
      {subs.data && (all.length === 0 ? <Card><Cat pose="durmiendo" text={t("Aún no ha llegado ninguna compra.")} /></Card> : <>
        <Kpis rows={rows} now={now} f={f} daily={daily.data?.days ?? []} />
        <div className="grid gap-4 xl:grid-cols-[1.15fr_1fr_1.25fr]">
          <Card icon={Users} title={t("Suscripciones con acceso")} subtitle={t("Evolución en los últimos 90 días.")}><ActiveLine rows={rows} now={now} daily={daily.data?.days ?? []} f={f} /></Card>
          <Card icon={Layers} title={t("Mapa de la base")} subtitle={t("Por tienda y producto. Pulsa para filtrar.")}><BaseMap rows={applyFilters(all, { env: f.env, status: f.status })} onPick={set} /></Card>
          <Card icon={BarChart3} title={t("Actividad diaria")} subtitle={t("Altas, renovaciones, cobros fallidos, bajas y reembolsos.")}
            action={<select aria-label={t("Periodo")} value={actDays} onChange={(e) => setActDays(Number(e.target.value))} className="rounded-xl border border-line bg-surface px-2 py-1 text-sm">
              <option value={30}>{t("Últimos 30 días")}</option><option value={90}>{t("Últimos 90 días")}</option></select>}>
            <Activity data={activity.data} f={f} days={actDays} />
          </Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-[1fr_1.1fr_1.25fr_1fr]">
          <Card icon={CalendarDays} title={t("Renovaciones previstas")} subtitle={t("Renovaciones automáticas por semana, según la fecha de fin.")}><Renewals rows={rows} now={now} /></Card>
          <Card icon={AlertTriangle} title={t("Clientes en riesgo")} subtitle={t("A punto de perder el acceso.")}><Risk rows={rows} now={now} /></Card>
          <Card icon={BarChart3} title={t("Retención estimada")} subtitle={t("Parte de cada mes de alta que sigue con acceso.")}><Cohorts rows={rows} now={now} /></Card>
          <Reconcile app={app} webhooksFailed={overview.data?.webhooks_failed ?? 0} onDone={() => { subs.reload(); overview.reload(); app.reload(); }} />
        </div>
      </>)}
    </>
  );
}

function Kpis({ rows, now, f, daily }: { rows: Row[]; now: number; f: Filters; daily: any[] }) {
  const m = mrr(rows);
  const cur = byStoreCurrency(m.byStore);
  const active = rows.filter((r) => r.active);
  const trials = active.filter((r) => r.offer === "free_trial").length;
  const risk = atRisk(rows, now).length;
  // Daily snapshots describe the whole app in Production: trends only when nothing narrows the view.
  const whole = f.env === "Production" && !f.store && !f.product && !f.status;
  const series = (pick: (d: any) => number | undefined) => (whole ? daily.map(pick).filter((v): v is number => typeof v === "number") : undefined);
  const back = whole ? daily.find((d) => d.day === dayKey(now - 30 * DAY)) : undefined;
  const sum = (o: Record<string, number> = {}) => Object.values(o).reduce((a, b) => a + b, 0);
  const [ms, mc] = cur[0] ?? [];
  const mrrOf = (d: any) => (ms ? d?.mrr?.[ms]?.[mc] : undefined);
  const extra = cur.slice(1).map(([s, c, v]) => `${storeName(s)}: ${fmtAmount(v, c)}`).join(" · ");
  return (
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      <Kpi icon={Coins} label={ms ? `${t("MRR estimado")} · ${storeName(ms)}` : t("MRR estimado")} value={ms ? fmtAmount(cur[0][2], mc) : "—"} spark={series(mrrOf)}
        info={t("Ingresos mensuales recurrentes: compras pagadas, al día y renovables, en producción, pasadas a mes. Precio de tienda, antes de comisión. Nunca se suman tiendas ni monedas.")}
        hint={<>{back && <Delta now={cur[0]?.[2] ?? 0} before={mrrOf(back)} />}{extra && <span className="block truncate" title={extra}>{extra}</span>}{m.noPeriod > 0 && <span className="block">{t("{n} sin periodo conocido", { n: m.noPeriod })}</span>}</>} />
      <Kpi icon={Users} tone="pink" label={t("Suscripciones con acceso")} value={nf(active.length)} spark={series((d) => sum(d.production_by_store))}
        info={t("Compras que ahora mismo dan acceso, en el entorno elegido.")}
        hint={back ? <Delta now={active.length} before={sum(back.production_by_store)} /> : Object.entries(groupBy(active, (r) => r.store)).map(([s, l]) => `${storeName(s)}: ${l.length}`).join(" · ")} />
      <Kpi icon={AlertTriangle} tone="red" label={t("Suscripciones en riesgo")} value={nf(risk)} spark={series((d) => d.at_risk)} valueTone={risk ? "bad" : undefined}
        info={t("Cobro fallido, renovación sin confirmar o cancelada que caduca en 7 días.")}
        hint={back?.at_risk !== undefined ? <Delta now={risk} before={back.at_risk} good="down" /> : t("Cobro fallido o cancelada que caduca en 7 días")} />
      <Kpi icon={Gift} tone="amber" label={t("Pruebas gratuitas con acceso")} value={nf(trials)} spark={series((d) => d.trials)}
        info={t("En periodo de prueba: sin ingresos hasta que paguen.")}
        hint={back?.trials !== undefined ? <Delta now={trials} before={back.trials} /> : t("Sin ingresos hasta que paguen")} />
    </div>
  );
}

function ActiveLine({ rows, now, daily, f }: { rows: Row[]; now: number; daily: any[]; f: Filters }) {
  const option = useMemo(() => {
    const est = estimatedActive(rows, now, 90);
    // Real snapshots only describe whole stores in Production: shown when no finer filter applies.
    const realOk = f.env === "Production" && !f.product && !f.status;
    const sum = (o: Record<string, number> = {}) => Object.values(o).reduce((a, b) => a + b, 0);
    const real = new Map(realOk ? daily.map((d) => [d.day, f.store ? (d.production_by_store?.[f.store] ?? 0) : sum(d.production_by_store)]) : []);
    // Real where the snapshot exists, estimated before it (dashed, labelled).
    const firstReal = est.findIndex(([d]) => real.has(d));
    const realData = est.map(([d]) => real.get(d) ?? null);
    const estData = est.map(([, n], i) => (firstReal === -1 || i <= firstReal ? (i === firstReal ? realData[i] : n) : null));
    const last = realData[realData.length - 1] ?? est[est.length - 1][1];
    const c = STORE_COLOR.app_store;
    const EST = t("Estimado");
    const area = { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: "rgba(240,112,32,.22)" }, { offset: 1, color: "rgba(240,112,32,0)" }] } };
    return {
      grid: { left: 44, right: 48, top: 26, bottom: 26 },
      legend: { top: 0, right: 0, itemWidth: 16, textStyle: { color: INK.secondary } },
      tooltip: { trigger: "axis", formatter: (ps: any[]) => { const p = ps.find((x) => x.value !== null && x.value !== undefined); return p ? `${nf(p.value)}\n${dayLabel(p.name)}${p.seriesName === EST ? ` · ${t("estimado")}` : ""}` : ""; } },
      xAxis: { type: "category", data: est.map(([d]) => d), boundaryGap: false, ...axis, axisLabel: { color: INK.secondary, formatter: dayLabel }, splitLine: { show: false } },
      yAxis: { type: "value", minInterval: 1, scale: true, ...axis, axisLabel: { color: INK.secondary, formatter: nf } },
      series: [
        { name: EST, type: "line", data: estData, showSymbol: false, lineStyle: { width: 2, type: "dashed", color: c }, itemStyle: { color: c }, areaStyle: area },
        ...(real.size ? [{
          name: t("Real (foto diaria)"), type: "line", data: realData, showSymbol: false, lineStyle: { width: 2.5, color: c }, itemStyle: { color: c }, areaStyle: area,
          endLabel: { show: true, formatter: () => nf(last), color: INK.primary, fontWeight: 800, backgroundColor: INK.surface, borderColor: INK.grid, borderWidth: 1, padding: [4, 8], borderRadius: 8 },
        }] : []),
      ],
    };
  }, [rows, now, daily, f.env, f.store, f.product, f.status]);
  return (
    <>
      <Chart label={t("Suscripciones con acceso por día")} height={250} option={option} />
      <p className="mt-1 text-xs text-muted">{t("Real: la foto diaria desde que existe la app. Estimado (discontinuo): compras empezadas y sin terminar cada día; no ve huecos de renovación.")}</p>
    </>
  );
}

function BaseMap({ rows, onPick }: { rows: Row[]; onPick: (p: Partial<Filters>) => void }) {
  const { option, legend, total } = useMemo(() => {
    const total = rows.length;
    const pct = (n: number) => `${((n / (total || 1)) * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;
    const legend: { name: string; color: string; pct: string; f: Partial<Filters>; child?: boolean }[] = [];
    const tree = Object.entries(groupBy(rows, (r) => r.store)).sort((a, b) => b[1].length - a[1].length).map(([store, a]) => {
      legend.push({ name: storeName(store), color: STORE_COLOR[store], pct: pct(a.length), f: { store, product: undefined } });
      return {
        name: storeName(store), value: a.length, f: { store, product: undefined }, itemStyle: { color: STORE_COLOR[store] },
        children: Object.entries(groupBy(a, (r) => r.product)).sort((x, y) => y[1].length - x[1].length).map(([product, b], i) => {
          const color = STORE_SHADES[store]?.[Math.min(i, 3)] ?? STORE_COLOR[store];
          legend.push({ name: product, color, pct: pct(b.length), f: { store, product }, child: true });
          return { name: product, value: b.length, f: { store, product }, itemStyle: { color } };
        }),
      };
    });
    return {
      total, legend,
      option: {
        tooltip: { formatter: (p: any) => `${p.treePathInfo.slice(1).map((n: any) => n.name).join(" › ")}: ${nf(p.value)} (${pct(p.value)})` },
        series: [{
          type: "sunburst", data: tree, radius: ["42%", "98%"], sort: undefined, nodeClick: false,
          itemStyle: { borderColor: INK.surface, borderWidth: 2 }, label: { show: false },
          levels: [{}, { r0: "42%", r: "66%" }, { r0: "68%", r: "98%" }],
        }],
      },
    };
  }, [rows]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
      <div className="relative">
        <Chart label={t("Compras por tienda y producto")} height={230} option={option} onClick={(p) => p.data?.f && onPick(p.data.f)} />
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-center"><div><b className="block text-2xl font-black">{nf(total)}</b><span className="text-xs text-muted">{t("compras")}</span></div></div>
      </div>
      <ul className="flex max-h-60 flex-col gap-1 overflow-auto text-sm">
        {legend.map((l) => (
          <li key={`${l.f.store}:${l.name}:${l.child ?? ""}`}>
            <button onClick={() => onPick(l.f)} className={cx("flex w-full items-center gap-2 rounded-lg px-1 text-left hover:bg-peach/40", l.child ? "pl-5" : "font-extrabold")}>
              <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 shrink-0" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={l.color} /></svg>
              <span className="min-w-0 truncate">{l.name}</span><span className="ml-auto shrink-0 text-muted">({l.pct})</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Activity({ data, f, days }: { data?: any; f: Filters; days: number }) {
  const { option, totals } = useMemo(() => {
    const rows = (data?.rows ?? []).filter((r: any) => (!f.store || r.store === f.store) && (!f.product || r.product === f.product));
    const ds: string[] = [];
    for (let t = Date.now() - (days - 1) * DAY; t <= Date.now(); t += DAY) ds.push(dayKey(t));
    const totals: [string, string, number][] = [];
    const series = ACTIVITY.map(([name, color, types]) => {
      const by: Record<string, number> = {};
      for (const r of rows) if (types.includes(r.type)) by[r.day] = (by[r.day] ?? 0) + r.n;
      totals.push([name, color, Object.values(by).reduce((a, b) => a + b, 0)]);
      return { name, type: "bar", stack: "a", data: ds.map((d) => by[d] ?? 0), itemStyle: { color, borderColor: INK.surface, borderWidth: 1 }, barMaxWidth: 12, emphasis: { focus: "series" } };
    });
    return {
      totals: totals.filter(([, , v]) => v > 0),
      option: {
        grid: { left: 36, right: 8, top: 10, bottom: 26 },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        xAxis: { type: "category", data: ds, ...axis, axisLabel: { color: INK.secondary, formatter: dayLabel }, splitLine: { show: false } },
        yAxis: { type: "value", minInterval: 1, ...axis },
        series,
      },
    };
  }, [data, f.store, f.product, days]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_10.5rem] gap-3">
      <div>
        <Chart label={t("Altas, renovaciones, cobros fallidos, bajas, caducidades y reembolsos por día")} height={240} option={option} />
        <p className="text-xs text-muted">{t("Historia desde {date}. El filtro de estado no se aplica aquí.", { date: fmtDate(data?.since) })}</p>
      </div>
      <ul className="flex flex-col justify-center gap-2.5 text-sm">
        {totals.map(([n, c, v]) => (
          <li key={n} className="flex items-center gap-2">
            <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 shrink-0" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={c} /></svg>
            <span className="min-w-0 truncate">{n}</span><b className="ml-auto">{nf(v)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

const monday = (t: number) => { const d = new Date(dayKey(t)); return d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY; };
const short = (t: number) => new Date(t).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });

function Renewals({ rows, now }: { rows: Row[]; now: number }) {
  const [page, setPage] = useState(0);
  const [pick, setPick] = useState<number>();
  const start = monday(now) + page * 56 * DAY;
  const list = useMemo(() => upcoming(rows, now, 400), [rows, now]);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const a = start + i * 7 * DAY;
    const l = list.filter((r) => r.until! >= a && r.until! < a + 7 * DAY);
    const by: Record<string, Record<string, number>> = {};
    for (const r of l) if (r.price !== null && r.currency) (by[r.store] ??= {})[r.currency] = (by[r.store][r.currency] ?? 0) + r.price / 1000;
    return { a, l, money: byStoreCurrency(by).map(([s, c, v]) => `${storeName(s)} ${fmtAmount(v, c)}`).join(" · ") };
  });
  const max = Math.max(1, ...weeks.map((w) => w.l.length));
  const sel = weeks.find((w) => w.a === pick);
  return (
    <>
      <div className="mb-3 flex items-center justify-between rounded-2xl border border-line px-2 py-1.5">
        <button aria-label={t("Semanas anteriores")} disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded-lg p-1 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button>
        <span className="text-sm font-extrabold">{short(start)} – {short(start + 55 * DAY)} <span className="font-semibold text-muted">{t("(8 semanas)")}</span></span>
        <button aria-label={t("Semanas siguientes")} disabled={page === 5} onClick={() => setPage(page + 1)} className="rounded-lg p-1 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {weeks.map((w) => (
          <button key={w.a} onClick={() => setPick(pick === w.a ? undefined : w.a)} title={w.money || t("Sin importe conocido")}
            className={cx("rounded-2xl border px-1 py-2.5 text-center", pick === w.a ? "border-orange" : "border-transparent",
              w.l.length / max > 0.66 ? "bg-peach-2" : w.l.length ? "bg-peach" : "bg-inset")}>
            <span className="block text-xs font-bold leading-tight">{short(w.a)}<br />– {short(w.a + 6 * DAY)}</span>
            <b className="mt-1.5 block text-lg font-black">{w.l.length}</b>
            <span className="block text-[0.7rem] text-muted">{t("renovaciones")}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">{t("Pasa por encima de una semana para ver el importe por tienda y moneda; pulsa para ver quién.")}</p>
      {sel && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="mb-2 text-sm font-extrabold">{short(sel.a)} – {short(sel.a + 6 * DAY)} · {sel.money || t("sin importe conocido")}</div>
          {sel.l.length ? <CustomerList rows={sel.l.slice(0, 20)} now={now} more={sel.l.length - 20} /> : <p className="text-sm text-muted">{t("Ninguna renovación esa semana.")}</p>}
        </div>
      )}
    </>
  );
}

function Risk({ rows, now }: { rows: Row[]; now: number }) {
  const list = atRisk(rows, now);
  if (!list.length) return <Cat pose="cafe" text={t("Nadie está a punto de perder el acceso.")} />;
  return <CustomerList rows={list.slice(0, 6)} now={now} risk more={list.length - 6} />;
}

const left = (ms: number) => {
  const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / 3_600_000);
  return d ? (d === 1 ? t("1 día") : t("{n} días", { n: d })) : h ? `${h} h` : `${Math.max(1, Math.floor(ms / 60_000))} min`;
};
const SEV: Record<string, string> = { [t("Crítico")]: "bg-bad-bg text-bad", [t("Alto")]: "bg-tint-2 text-orange-text", [t("Medio")]: "bg-warn-bg text-warn" };

function CustomerList({ rows, now, risk, more = 0 }: { rows: Row[]; now: number; risk?: boolean; more?: number }) {
  return (
    <ul className="flex flex-col divide-y divide-line text-sm">
      {rows.map((r) => {
        const sev = severity(r.until! - now);
        const body = (
          <>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-peach text-orange"><User className="h-4 w-4" /></span>
            <span className="min-w-0 flex-1">
              <b className="block truncate">{r.user ?? t("Sin ID de cliente")}</b>
              <span className="block truncate text-xs text-muted">{r.product} · {storeName(r.store)}</span>
            </span>
            {risk ? <>
              <span className={cx("shrink-0 font-bold", sev === t("Crítico") ? "text-bad" : "text-orange-text")}>{left(r.until! - now)}</span>
              <span title={t("Crítico: 2 días o menos · Alto: 4 días o menos · Medio: 7 días o menos")}><Chip className={SEV[sev]}><AlertTriangle className="h-3.5 w-3.5" />{sev}</Chip></span>
            </> : <Badge value={r.status} />}
            {r.user && <ChevronRight className="h-4 w-4 shrink-0 text-muted" />}
          </>
        );
        return (
          <li key={`${r.store}:${r.id}`}>
            {r.user ? <a href={`#/clientes/${seg(r.user)}`} className="flex items-center gap-3 rounded-xl py-2 hover:bg-peach/30">{body}</a>
              : <div className="flex items-center gap-3 py-2">{body}</div>}
          </li>
        );
      })}
      {more > 0 && <li className="pt-2 text-xs text-muted">{t("y {n} más", { n: more })}</li>}
    </ul>
  );
}

function Cohorts({ rows, now }: { rows: Row[]; now: number }) {
  const { option, empty, n } = useMemo(() => {
    const c = cohorts(rows, now, 6);
    const ages = Array.from({ length: 6 }, (_, k) => t("Mes {n}", { n: k }));
    const lo = Math.min(100, ...c.cells.map((x) => x[2]));
    const mid = (lo + 100) / 2;
    return {
      empty: !c.cells.length, n: c.months.length,
      option: {
        grid: { left: 64, right: 56, top: 22, bottom: 4 },
        tooltip: { formatter: (p: any) => `${c.months[p.data.value[1]]} · ${ages[p.data.value[0]]}: ${t("{pct} % sigue con acceso (de {n})", { pct: p.data.value[2], n: c.sizes[p.data.value[1]] })}` },
        xAxis: { type: "category", data: ages, position: "top", ...axis, axisLine: { show: false }, splitLine: { show: false } },
        yAxis: { type: "category", data: c.months, inverse: true, ...axis, axisLine: { show: false }, splitLine: { show: false } },
        // colour = % (dimension 2), never cohort size
        visualMap: { min: lo, max: 100, dimension: 2, orient: "vertical", right: 0, top: "middle", itemWidth: 10, itemHeight: 110, calculable: false,
          text: ["100 %", `${lo} %`], textStyle: { color: INK.secondary, fontSize: 10 }, inRange: { color: [SEQ[1], SEQ[3], SEQ[5]] } },
        series: [{
          type: "heatmap", itemStyle: { borderColor: INK.surface, borderWidth: 2, borderRadius: 4 },
          data: c.cells.map((x) => ({ value: x, label: { color: x[2] >= mid ? INK.onHigh : INK.primary } })),
          label: { show: true, formatter: (p: any) => `${p.data.value[2]} %`, fontSize: 11, fontWeight: 800 },
        }],
      },
    };
  }, [rows, now]);
  if (empty) return <p className="text-sm text-muted">{t("Hace falta la fecha de inicio de las compras: llega con los avisos nuevos y con el importador.")}</p>;
  return (
    <>
      <Chart label={t("Porcentaje de cada mes de alta que sigue con acceso")} height={36 + 30 * n} option={option} />
      <p className="mt-1 text-xs text-muted">{t("Estimada con el inicio y el final de cada compra: no ve pausas intermedias.")}</p>
    </>
  );
}

function Reconcile({ app, webhooksFailed, onDone }: { app: { data?: any; error?: unknown }; webhooksFailed: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try { await api("POST", "/v1/reconcile"); onDone(); } catch (e) { setError(e); }
    setBusy(false);
  };
  const state = new Map((app.data?.reconcile ?? []).map((r: any) => [r.store, r]));
  const a = app.data?.app;
  const stores = [a?.apple_bundle_id && "app_store", a?.google_package_name && "google_play"].filter(Boolean) as string[];
  return (
    <Card icon={StoreIcon} title={t("Revisión con las tiendas")} subtitle={t("Compara tus datos con los de cada tienda.")}>
      <Err error={app.error ?? error} />
      <div className="flex flex-col gap-2">
        {stores.map((s) => {
          const r: any = state.get(s);
          return (
            <a key={s} href="#/ajustes" className="flex items-center gap-3 rounded-2xl border border-line px-3 py-2.5 hover:bg-peach/30">
              <StoreLogo store={s} className="h-7 w-7" />
              <span className="min-w-0 flex-1">
                <b className="block">{s === "app_store" ? "Apple App Store" : "Google Play"}</b>
                {r?.last_error ? <span className="block truncate text-xs font-semibold text-bad" title={r.last_error}>{t("Error:")} {r.last_error}</span>
                  : r?.last_run_at ? <span className="text-xs font-semibold text-ok">● {t("Todo correcto")} · {fmtDate(new Date(r.last_run_at).toISOString())}</span>
                  : <span className="text-xs text-muted">{t("Sin revisar todavía")}</span>}
              </span>
              <ChevronRight className="h-4 w-4 text-muted" />
            </a>
          );
        })}
        {!stores.length && <p className="text-sm text-muted">{t("Añade el bundle o el paquete en Ajustes.")}</p>}
      </div>
      <Button className="mt-3 w-full py-2.5" disabled={busy} onClick={run}><RefreshCw className={cx("h-4 w-4", busy && "animate-spin")} />{busy ? t("Revisando…") : t("Revisar ahora")}</Button>
      {webhooksFailed > 0 && (
        <a href="#/eventos?tab=webhooks&state=failed" className="mt-3 flex items-center gap-2 rounded-xl bg-bad-bg px-3 py-2 text-sm font-bold text-bad">
          <Webhook className="h-4 w-4" />{t("Webhooks fallidos:")} {webhooksFailed}<span className="ml-auto font-semibold">{t("Ver detalles →")}</span>
        </a>
      )}
    </Card>
  );
}
