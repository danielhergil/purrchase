import { useMemo, useState } from "react";
import {
  Activity, AlertTriangle, ArrowLeft, ArrowRight, Ban, CalendarDays, ChevronDown, ChevronsUpDown, Clock, Copy, Crown, ExternalLink, Filter, Flag, GitBranch,
  Layers, MinusCircle, MoreVertical, Package, Plus, Receipt, RefreshCw, Repeat, Search, Store as StoreIcon, Undo2, User, UserX, Users, X,
  type LucideIcon,
} from "lucide-react";
import { api, fmtDate, seg } from "../api.ts";
import { locale, t } from "../i18n.ts";
import { envOf, setQuery, useRoute } from "../nav.ts";
import { Badge, Button, Card, Cat, Chip, cx, Delta, Err, IconTile, Json, Kpi, Notice, PageHeader, SandboxNotice, Store, useLoad } from "../ui.tsx";
import { DAY, priceLabel, STATUS_ES, type Row } from "../viz.ts";

const nf = (n: number) => n.toLocaleString(locale);
const dateOnly = (v: number | string) => new Date(v).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
const rel = (at: number, now: number) => {
  const d = Math.round((at - now) / DAY);
  return d >= 0 ? (d === 1 ? t("1 día") : t("{n} días", { n: d })) : d === -1 ? t("hace 1 día") : t("hace {n} días", { n: -d });
};
const PER_PAGE = 25;
type Key = "user" | "product" | "store" | "status" | "until" | "price";

export function Customers() {
  const { query } = useRoute();
  const env = envOf(query);
  const f = { status: query.get("status") ?? "", store: query.get("store") ?? "", product: query.get("product") ?? "" };
  const subs = useLoad(() => api("GET", "/v1/metrics/subscriptions"));
  const daily = useLoad(() => api("GET", "/v1/metrics/daily?days=40"));
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<[Key, 1 | -1]>(["until", -1]);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(0);
  const all: Row[] = subs.data?.rows ?? [];
  const now: number = subs.data?.now ?? Date.now();
  const inEnv = useMemo(() => all.filter((r) => r.env === env), [all, env]);
  const products = [...new Set(inEnv.map((r) => r.product))].sort();
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const l = inEnv.filter((r) => (!f.status || r.status === f.status) && (!f.store || r.store === f.store) && (!f.product || r.product === f.product)
      && (!term || (r.user ?? "").toLowerCase().includes(term) || r.id.toLowerCase().includes(term)));
    const [k, dir] = sort;
    const v = (r: Row): string | number => (k === "until" ? r.until ?? Infinity : k === "price" ? r.price ?? -1 : (r[k] ?? "") as string);
    return l.sort((a, b) => (v(a) < v(b) ? -dir : v(a) > v(b) ? dir : 0));
  }, [inEnv, q, f.status, f.store, f.product, sort]);
  const shown = rows.slice(page * PER_PAGE, (page + 1 + more) * PER_PAGE);
  const go = (p: Record<string, string | undefined>) => { setPage(0); setMore(0); setQuery(p); };
  const active = inEnv.filter((r) => r.active).length;
  const noUser = inEnv.filter((r) => !r.user).length;
  const days: any[] = daily.data?.days ?? [];
  // Snapshots describe Production (production_total, no_user, production_by_store): trends only on that view.
  const whole = env === "Production";
  const back = whole ? days.find((d) => d.day === new Date(now - 30 * DAY).toISOString().slice(0, 10)) : undefined;
  const sum = (o: Record<string, number> = {}) => Object.values(o).reduce((a, b) => a + b, 0);
  const clear = () => { setQ(""); go({ status: undefined, store: undefined, product: undefined }); };
  const Th = ({ k, children }: { k: Key; children: string }) => (
    <th className="px-3 py-3 text-left font-extrabold">
      <button className="inline-flex items-center gap-1" onClick={() => setSort([k, sort[0] === k ? (-sort[1] as 1 | -1) : 1])}>
        {children}<ChevronsUpDown className={cx("h-3.5 w-3.5", sort[0] === k ? "text-orange" : "text-muted")} />
      </button>
    </th>
  );
  return (
    <>
      <PageHeader title={t("Clientes")} subtitle={t("Busca suscripciones e identifica al cliente asociado.")} />
      <SandboxNotice rows={all} env={env} />
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
        <Kpi icon={Layers} label={t("Total suscripciones")} value={nf(inEnv.length)} info={t("Compras en el entorno elegido, con o sin acceso.")}
          spark={whole ? days.map((d) => d.production_total).filter((x) => x !== undefined) : undefined}
          hint={back?.production_total !== undefined && <Delta now={inEnv.length} before={back.production_total} />} />
        <Kpi icon={Users} tone="pink" label={t("Con acceso")} value={nf(active)} info={t("Compras que ahora mismo dan acceso.")}
          spark={whole ? days.map((d) => sum(d.production_by_store)) : undefined} hint={back && <Delta now={active} before={sum(back.production_by_store)} />} />
        <Kpi icon={UserX} tone="red" label={t("Sin usuario")} value={nf(noUser)} info={t("Compras que la app aún no ha asociado a un ID de cliente.")}
          spark={whole ? days.map((d) => d.no_user).filter((x) => x !== undefined) : undefined}
          hint={back?.no_user !== undefined && <Delta now={noUser} before={back.no_user} good="down" />} />
        <section className="flex items-center gap-4 rounded-3xl border border-line bg-surface p-4 shadow-card">
          <IconTile icon={CalendarDays} className="h-12 w-12" />
          <div className="flex-1"><div className="text-sm font-bold">{t("Última actualización")}</div><div className="text-xl font-black">{subs.data ? fmtDate(new Date(now).toISOString()) : "…"}</div></div>
          <button onClick={() => { subs.reload(); daily.reload(); }} aria-label={t("Actualizar")} className="grid h-9 w-9 place-items-center rounded-full bg-ok-bg text-ok">
            <RefreshCw className={cx("h-4 w-4", subs.loading && "animate-spin")} />
          </button>
        </section>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-64 flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); setMore(0); }} placeholder={t("Buscar ID de cliente o de compra")} aria-label={t("Buscar")}
            className="w-full rounded-full border border-line bg-surface py-2.5 pl-10 pr-4 text-sm shadow-card outline-none focus:border-orange" />
        </label>
        <Button variant="ghost" className="rounded-full shadow-card" onClick={clear}><Layers className="h-4 w-4" />{t("Ver todos")}</Button>
        <span className="rounded-full bg-peach/60 px-4 py-2 text-sm font-bold">{t("{n} resultados", { n: nf(rows.length) })}</span>
        <span className="mx-1 h-6 w-px bg-line" />
        <Pill icon={Filter} label={t("Estado")} value={f.status} onChange={(v) => go({ status: v })} options={Object.entries(STATUS_ES)} all={t("Todos")} />
        <Pill label={t("Tienda")} value={f.store} onChange={(v) => go({ store: v })} options={[["app_store", "App Store"], ["google_play", "Google Play"]]} all={t("Todas")} />
        <Pill label={t("Producto")} value={f.product} onChange={(v) => go({ product: v })} options={products.map((p) => [p, p])} all={t("Todos")} />
        <Button variant="ghost" className="rounded-full shadow-card" disabled={!(f.status || f.store || f.product || q)} onClick={clear}><X className="h-4 w-4" />{t("Quitar filtros")}</Button>
      </div>
      <Err error={subs.error} />
      {subs.data?.truncated && <Notice tone="warn">{t("Hay más de 5000 compras: la lista muestra las 5000 más recientes. Para un cliente concreto usa Ctrl+K con su ID exacto.")}</Notice>}
      <section className="overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
        {subs.data && rows.length === 0 ? (
          <Cat pose="durmiendo" text={q.trim() ? <>{t("Ningún resultado.")} <a className="font-bold text-orange-text underline" href={`#/clientes/${seg(q.trim())}`}>{t("Abrir la ficha de «{id}»", { id: q.trim() })}</a></> : t("Aún no hay suscripciones.")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line"><tr><th className="w-12" /><Th k="user">{t("ID cliente")}</Th><Th k="product">{t("Producto")}</Th><Th k="store">{t("Tienda")}</Th><Th k="status">{t("Estado")}</Th><Th k="until">{t("Caducidad")}</Th><Th k="price">{t("Precio")}</Th><th className="w-10" /></tr></thead>
              <tbody className="divide-y divide-line">
                {shown.map((r) => (
                  <tr key={`${r.store}:${r.id}`} className={cx("hover:bg-peach/20", r.user && "cursor-pointer")} onClick={() => { if (r.user) location.hash = `#/clientes/${seg(r.user)}`; }}>
                    <td className="pl-4"><span className="grid h-7 w-7 place-items-center rounded-full bg-peach text-orange"><User className="h-3.5 w-3.5" /></span></td>
                    <td className="max-w-64 px-3 py-2.5">
                      {r.user ? <b className="block truncate">{r.user}</b>
                        : <span className="flex items-center gap-2"><b className="truncate font-mono text-xs">{r.id}</b><Chip className="bg-soft text-muted"><User className="h-3 w-3" />{t("sin usuario")}</Chip></span>}
                    </td>
                    <td className="px-3"><span className="flex items-center gap-2"><Package className="h-4 w-4 shrink-0 text-orange" /><span className="truncate">{r.product}</span></span></td>
                    <td className="px-3"><Store store={r.store} /></td>
                    <td className="px-3"><Badge value={r.until === null && r.active ? "lifetime" : r.status} /></td>
                    <td className="whitespace-nowrap px-3">{r.until === null ? t("Vitalicia") : <>{dateOnly(r.until)} <span className="text-muted">({rel(r.until, now)})</span></>}</td>
                    <td className="whitespace-nowrap px-3">{priceLabel(r)}</td>
                    <td className="pr-3" onClick={(e) => e.stopPropagation()}><RowMenu r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > PER_PAGE && (
          <div className="flex flex-wrap items-center justify-center gap-4 border-t border-line p-5">
            <Button disabled={(page + 1 + more) * PER_PAGE >= rows.length} onClick={() => setMore(more + 1)} className="px-10 py-2.5"><RefreshCw className="h-4 w-4" />{t("Cargar más")}</Button>
            <span className="h-6 w-px bg-line" />
            <button disabled={page === 0} onClick={() => { setPage(Math.max(0, page - 1)); setMore(0); }} className="flex items-center gap-2 text-sm text-muted disabled:opacity-40">
              <ArrowLeft className="h-4 w-4" />{t("Anterior")}
            </button>
            <button disabled={(page + 1 + more) * PER_PAGE >= rows.length} onClick={() => { setPage(page + 1 + more); setMore(0); }} className="flex items-center gap-2 text-sm text-muted disabled:opacity-40">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-soft"><ArrowRight className="h-4 w-4 text-ink" /></span>{t("Siguiente página ({n} por página)", { n: PER_PAGE })}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

function Pill({ icon: I, label, value, onChange, options, all }: { icon?: LucideIcon; label: string; value: string; onChange: (v?: string) => void; options: string[][]; all: string }) {
  return (
    <label className={cx("flex items-center gap-1.5 rounded-full border bg-surface px-3.5 py-2 text-sm shadow-card", value ? "border-orange" : "border-line")}>
      {I && <I className="h-4 w-4" />}<b>{label}:</b>
      <select value={value} onChange={(e) => onChange(e.target.value || undefined)} className="cursor-pointer bg-transparent outline-none">
        <option value="">{all}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function RowMenu({ r }: { r: Row }) {
  const copy = (v: string) => navigator.clipboard?.writeText(v);
  return (
    <details className="relative">
      <summary className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-full hover:bg-peach/50" aria-label={t("Más acciones")}><MoreVertical className="h-4 w-4" /></summary>
      <div className="absolute right-0 z-20 mt-1 w-52 rounded-2xl border border-line bg-surface p-1.5 text-sm shadow-xl">
        {r.user && <a href={`#/clientes/${seg(r.user)}`} className="block rounded-xl px-3 py-2 hover:bg-peach/40">{t("Ver ficha")}</a>}
        {r.user && <button onClick={() => copy(r.user!)} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-peach/40">{t("Copiar ID de cliente")}</button>}
        <button onClick={() => copy(r.id)} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-peach/40">{t("Copiar ID de compra")}</button>
      </div>
    </details>
  );
}

// ---- Ficha de cliente

// Lifecycle step: label, icon, tone. Unknown types show the raw value.
const STEP: Record<string, [string, LucideIcon, string]> = {
  INITIAL_PURCHASE: [t("Alta"), Plus, "bg-ok-bg text-ok"], RENEWAL: [t("Renovación"), RefreshCw, "bg-ok-bg text-ok"],
  PRODUCT_CHANGE: [t("Cambio de plan"), Repeat, "bg-violet-soft text-violet-ink"], BILLING_ISSUE: [t("Cobro fallido"), X, "bg-bad-bg text-bad"],
  CANCELLATION: [t("Cancelación"), MinusCircle, "bg-tint-2 text-orange-text"], UNCANCELLATION: [t("Reactivación"), Activity, "bg-ok-bg text-ok"],
  SUBSCRIPTION_PAUSED: [t("Pausa"), Clock, "bg-soft text-muted"], EXPIRATION: [t("Fin del acceso"), Flag, "bg-soft text-muted"],
  REFUND: [t("Reembolso"), Undo2, "bg-info-bg text-indigo"], REFUND_REVERSED: [t("Reembolso anulado"), RefreshCw, "bg-ok-bg text-ok"],
};

export function Customer({ id }: { id: string }) {
  const c = useLoad(() => api("GET", `/v1/customers/${seg(id)}`), [id]);
  const h = useLoad(() => api("GET", `/v1/customers/${seg(id)}/history`), [id]);
  const ents = Object.entries((c.data?.entitlements ?? {}) as Record<string, any>);
  const subs = Object.entries((c.data?.subscriptions ?? {}) as Record<string, any>);
  const history: any[] = h.data?.history ?? [];
  const stores = [...new Set(subs.map(([, s]) => s.store as string))];
  const anyActive = ents.some(([, e]) => e.active);
  const issue = subs.find(([, s]) => s.billing_issue)?.[1];
  const started = (tx: string) => history.find((e) => e.purchase === tx && e.type === "INITIAL_PURCHASE")?.at;
  return (
    <>
      <PageHeader title={`${t("Cliente")}: ${id}`} subtitle={t("Ficha completa del cliente: accesos, línea de vida y compras.")}
        back={<a href="#/clientes" className="mb-2 inline-flex items-center gap-2 rounded-full bg-inset px-3.5 py-1.5 text-sm font-bold"><ArrowLeft className="h-4 w-4" />{t("Volver a clientes")}</a>} />
      <Err error={c.error} />
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
        <section className="flex min-w-0 items-center gap-4 rounded-3xl border border-line bg-surface p-4 shadow-card">
          <IconTile icon={User} className="h-12 w-12" />
          <div className="min-w-0 flex-1"><div className="text-sm font-bold">{t("ID cliente")}</div><div className="truncate text-xl font-black" title={id}>{id}</div></div>
          <button aria-label={t("Copiar ID")} onClick={() => navigator.clipboard?.writeText(id)} className="text-muted"><Copy className="h-4 w-4" /></button>
        </section>
        <Kpi icon={Layers} label={t("Accesos")} value={ents.length} info={t("Accesos (entitlements) que tiene o ha tenido el cliente.")} />
        <section className="flex items-center gap-4 rounded-3xl border border-line bg-surface p-4 shadow-card">
          <IconTile icon={Activity} tone="green" className="h-12 w-12" />
          <div><div className="mb-1 text-sm font-bold">{t("Estado principal")}</div>{c.data && <Badge value={anyActive ? "active" : "expired"} label={anyActive ? t("Con acceso") : t("Sin acceso")} />}</div>
        </section>
        <section className="flex items-center gap-4 rounded-3xl border border-line bg-surface p-4 shadow-card">
          <IconTile icon={StoreIcon} className="h-12 w-12" />
          <div><div className="mb-1 text-sm font-bold">{t("Tiendas")}</div><div className="flex flex-wrap gap-2">{stores.map((s) => <span key={s} className="rounded-xl border border-line px-2.5 py-1 text-sm"><Store store={s} /></span>)}</div></div>
        </section>
      </div>
      {issue && (
        <div className="flex flex-wrap items-center gap-4 rounded-3xl border border-orange/30 bg-tint px-5 py-4">
          <AlertTriangle className="h-8 w-8 shrink-0 text-orange" />
          <div className="min-w-0 flex-1">
            <p><b>{t("Problema de facturación:")}</b> {t("la tienda no ha podido cobrar la renovación.")}</p>
            <p className="text-sm text-muted">
              {issue.billing_issue.access_until
                ? <>{t("El acceso se mantiene mientras la tienda reintenta el cobro.")} <b className="text-bad">{t("Acceso hasta el {date}.", { date: dateOnly(issue.billing_issue.access_until) })}</b></>
                : t("La tienda no da periodo de gracia: el acceso no está garantizado.")}
            </p>
          </div>
          <a href="#/cobros" className="inline-flex items-center gap-2 rounded-xl border border-orange bg-surface px-3.5 py-2 text-sm font-bold text-orange-text"><ExternalLink className="h-4 w-4" />{t("Ver cobros fallidos")}</a>
        </div>
      )}
      {c.data && !ents.length && !subs.length && <Card><Cat pose="durmiendo" text={t("Ninguna compra con este ID de cliente.")} /></Card>}
      <div className="grid gap-4 xl:grid-cols-[1fr_1.1fr_1.15fr]">
        <Card icon={Layers} title={t("Accesos")} subtitle={t("Accesos del cliente, su estado y vigencia.")}>
          {ents.length === 0 ? <p className="text-sm text-muted">{t("Sin accesos.")}</p> : (
            <div className="flex flex-col gap-3">
              {ents.map(([name, e]) => {
                const s = subs.find(([, x]) => x.product_id === e.product_id && x.store === e.store)?.[1];
                return (
                  <div key={name} className="rounded-2xl border border-line p-3.5">
                    <div className="flex items-start gap-3">
                      <IconTile icon={Crown} tone={e.active ? "green" : "pink"} className="h-10 w-10 rounded-xl" />
                      <b className="min-w-0 flex-1 break-all text-base">{name}</b>
                      <Badge value={e.active ? "active" : "expired"} label={e.active ? t("Activo") : t("Caducado")} />
                    </div>
                    {e.renewal_margin && <p className="mt-2 rounded-lg bg-warn-bg px-2.5 py-1 text-xs text-warn">{t("Activo solo por el margen de renovación: la tienda aún no ha confirmado el cobro.")}</p>}
                    {e.active && s?.status === "grace" && <p className="mt-2 rounded-lg bg-warn-bg px-2.5 py-1 text-xs text-warn">{t("Activo solo por el periodo de gracia de la tienda.")}</p>}
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
                      <dt className="flex items-center gap-2 text-muted"><CalendarDays className="h-4 w-4" />{t("Fecha fin")}</dt><dd className="text-right font-semibold">{e.expires_at ? dateOnly(e.expires_at) : t("Vitalicia")}</dd>
                      <dt className="flex items-center gap-2 text-muted"><Package className="h-4 w-4" />{t("Producto")}</dt><dd className="truncate text-right font-semibold">{e.product_id}</dd>
                      <dt className="flex items-center gap-2 text-muted"><StoreIcon className="h-4 w-4" />{t("Tienda")}</dt><dd className="text-right font-semibold"><Store store={e.store} /></dd>
                    </dl>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
        <Card icon={GitBranch} title={t("Línea de vida")} subtitle={t("Lo que ha pasado con sus compras, en orden.")}><Timeline items={history} /></Card>
        <Card icon={Receipt} title={t("Compras")} subtitle={t("Una tarjeta por compra, con su estado y el detalle completo.")}>
          <div className="flex flex-col gap-3">
            {subs.map(([tx, s]) => <Purchase key={tx} tx={tx} s={s} started={started(tx)} />)}
            {!subs.length && <p className="text-sm text-muted">{t("Sin compras.")}</p>}
          </div>
        </Card>
      </div>
    </>
  );
}

function Purchase({ tx, s, started }: { tx: string; s: any; started?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border border-line p-3.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <b className="block truncate font-mono text-sm" title={tx}>{tx}</b>
          <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
            {started && <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{fmtDate(started)}</span>}
            <Store store={s.store} /><span>· {s.product_id}</span>
          </span>
        </div>
        <Badge value={s.status} />
        <button aria-label={open ? t("Ocultar detalle") : t("Ver detalle")} onClick={() => setOpen(!open)}><ChevronDown className={cx("h-5 w-5 transition", open && "rotate-180")} /></button>
      </div>
      {open && (
        <div className="relative mt-2">
          <button aria-label={t("Copiar JSON")} onClick={() => navigator.clipboard?.writeText(JSON.stringify(s, null, 2))} className="absolute right-2 top-2 rounded-lg bg-surface p-1 text-muted"><Copy className="h-4 w-4" /></button>
          <Json value={s} />
        </div>
      )}
    </div>
  );
}

function Timeline({ items }: { items: { type: string; at: string; store: string; product_id: string; purchase: string; source: string }[] }) {
  if (!items.length) return <p className="text-sm text-muted">{t("Sin historia todavía: se registra desde que llegan avisos de la tienda.")}</p>;
  return (
    <ol className="relative">
      <span className="absolute bottom-4 left-4 top-4 w-px bg-line" aria-hidden="true" />
      {items.map((e, i) => {
        const [label, I, tone] = STEP[e.type] ?? [e.type, Ban, "bg-soft text-muted"];
        return (
          <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
            <span className={cx("relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full ring-4 ring-surface", tone)}><I className="h-4 w-4" strokeWidth={2.6} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-2"><b className="flex-1">{label}</b><Chip className={tone}>{label}</Chip></div>
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{fmtDate(e.at)}</span>|<Store store={e.store} /><span>· {e.product_id}</span>
              </div>
              {(e.source === "reconcile" || e.source === "sweep") && <Chip className="mt-1 bg-info-bg text-indigo"><Search className="h-3 w-3" />{t("Detectado por revisión")}</Chip>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
