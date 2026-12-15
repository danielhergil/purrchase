import { useState } from "react";
import {
  AlertTriangle, ArrowUpDown, Calendar, Check, CheckCircle2, ChevronRight, Clock, Copy, CreditCard, FileText, Gift, Layers, MinusCircle, Network,
  RefreshCw, Repeat, Settings as SettingsIcon, Store as StoreIcon, Undo2, UserMinus, UserPlus, X, type LucideIcon,
} from "lucide-react";
import { api, seg } from "../api.ts";
import { locale, t } from "../i18n.ts";
import { setQuery, useRoute } from "../nav.ts";
import { Badge, Button, Card, Cat, CatImg, Chip, cx, Err, Json, PageHeader, Store, useLoad } from "../ui.tsx";

type StoreEvent = { id: string; store: string; type: string; received_at: string; processed: number; source: string };
type Hook = { id: string; type: string; created_at: number; attempts: number; last_error: string | null; status: string };

// Store notification types in Spanish. Apple: notificationType; Google: SUBSCRIPTION_<notificationType number>. Unknown → raw value.
const T: Record<string, [string, LucideIcon, string]> = {
  SUBSCRIBED: [t("Suscripción creada"), UserPlus, "bg-rose-soft text-rose-ink"], SUBSCRIPTION_4: [t("Suscripción creada"), UserPlus, "bg-rose-soft text-rose-ink"],
  DID_RENEW: [t("Renovación"), RefreshCw, "bg-violet-soft text-violet-ink"], SUBSCRIPTION_2: [t("Renovación"), RefreshCw, "bg-violet-soft text-violet-ink"],
  SUBSCRIPTION_1: [t("Cobro recuperado"), CheckCircle2, "bg-ok-bg text-ok"],
  DID_FAIL_TO_RENEW: [t("Cobro fallido"), AlertTriangle, "bg-bad-bg text-bad"], SUBSCRIPTION_6: [t("Cobro fallido (gracia)"), AlertTriangle, "bg-bad-bg text-bad"],
  SUBSCRIPTION_5: [t("En espera"), Clock, "bg-warn-bg text-warn"], GRACE_PERIOD_EXPIRED: [t("Fin de la gracia"), Clock, "bg-warn-bg text-warn"],
  DID_CHANGE_RENEWAL_STATUS: [t("Cambio de renovación"), UserMinus, "bg-soft text-ink"], SUBSCRIPTION_3: [t("Baja de suscripción"), UserMinus, "bg-soft text-ink"],
  SUBSCRIPTION_7: [t("Reactivación"), RefreshCw, "bg-ok-bg text-ok"],
  EXPIRED: [t("Caducada"), MinusCircle, "bg-soft text-muted"], SUBSCRIPTION_13: [t("Caducada"), MinusCircle, "bg-soft text-muted"],
  ONE_TIME_PRODUCT: [t("Pago único"), Gift, "bg-peach text-orange-text"],
  REFUND: [t("Reembolso"), CreditCard, "bg-info-bg text-indigo"], VOIDED_PURCHASE: [t("Reembolso"), CreditCard, "bg-info-bg text-indigo"],
  REFUND_REVERSED: [t("Reembolso anulado"), Undo2, "bg-ok-bg text-ok"], SUBSCRIPTION_12: [t("Revocada"), Undo2, "bg-bad-bg text-bad"],
  DID_CHANGE_RENEWAL_PREF: [t("Cambio de plan"), Repeat, "bg-violet-soft text-violet-ink"], OFFER_REDEEMED: [t("Oferta canjeada"), Gift, "bg-tint-2 text-orange-text"],
  SUBSCRIPTION_10: [t("Pausada"), Clock, "bg-soft text-muted"], ONE_TIME_CHARGE: [t("Compra única"), Gift, "bg-tint-2 text-orange-text"],
  TEST: [t("Prueba"), Check, "bg-soft text-muted"],
};
const Type = ({ type }: { type: string }) => {
  const [l, I, c] = T[type] ?? [type, Layers, "bg-soft text-muted"];
  return <Chip className={c}><I className="h-3.5 w-3.5" />{l}</Chip>;
};
const Applied = ({ ok }: { ok: boolean }) => ok ? <Chip className="bg-ok-bg text-ok"><Check className="h-3.5 w-3.5" />{t("Sí")}</Chip> : <Chip className="bg-bad-bg text-bad"><X className="h-3.5 w-3.5" />{t("No")}</Chip>;
const SOURCE: Record<string, string> = { push: t("Tienda"), reconcile: t("Revisión"), import: t("Importación") };
const date = (v: string | number) => new Date(v).toLocaleString(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function Events() {
  const { query } = useRoute();
  const tab = query.get("tab") === "webhooks" ? "webhooks" : "store";
  const Tab = ({ id, icon: I, children }: { id: string; icon: LucideIcon; children: string }) => (
    <button onClick={() => setQuery({ tab: id === "store" ? undefined : id })}
      className={cx("flex items-center gap-2 rounded-2xl border px-5 py-2.5 font-bold shadow-card", tab === id ? "border-orange bg-tint text-orange-text" : "border-line bg-surface")}>
      <I className="h-5 w-5" />{children}
    </button>
  );
  return (
    <>
      <PageHeader title={t("Eventos")} subtitle={t("Consulta los avisos de las tiendas y los envíos de webhooks a tu servidor.")} />
      <div className="flex gap-3"><Tab id="store" icon={StoreIcon}>{t("Avisos de las tiendas")}</Tab><Tab id="webhooks" icon={Network}>{t("Webhooks enviados")}</Tab></div>
      {tab === "store" ? <StoreEvents /> : <Hooks state={query.get("state") ?? ""} />}
    </>
  );
}

function StoreEvents() {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<StoreEvent[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [asc, setAsc] = useState(false);
  const [open, setOpen] = useState<any>();
  const [error, setError] = useState<unknown>();
  const q = (c?: number | null) => `/v1/events?limit=50${days ? `&days=${days}` : ""}${c ? `&cursor=${c}` : ""}`;
  const first = useLoad(async () => {
    const r = await api("GET", q());
    setRows(r.events);
    setCursor(r.next_cursor);
    return true;
  }, [days]);
  const more = async () => {
    const r = await api("GET", q(cursor));
    setRows((p) => [...p, ...r.events]);
    setCursor(r.next_cursor);
  };
  const show = async (e: StoreEvent) => {
    try { setOpen(await api("GET", `/v1/events/${seg(e.id)}`)); } catch (x) { setError(x); }
  };
  const list = asc ? [...rows].reverse() : rows;
  return (
    <div className={cx("grid gap-4", open && "xl:grid-cols-[1.45fr_1fr]")}>
      <Card icon={StoreIcon} title={t("Avisos de las tiendas")} subtitle={t("Notificaciones que mandan Apple y Google: altas, renovaciones, cobros, bajas…")}
        action={<label className="flex items-center gap-2 rounded-xl border border-line px-3 py-1.5 text-sm shadow-card"><Calendar className="h-4 w-4" />
          <select aria-label={t("Periodo")} value={days} onChange={(e) => setDays(Number(e.target.value))} className="cursor-pointer bg-transparent outline-none">
            <option value={7}>{t("Últimos 7 días")}</option><option value={30}>{t("Últimos 30 días")}</option><option value={90}>{t("Últimos 90 días")}</option><option value={0}>{t("Todos")}</option>
          </select></label>}>
        <Err error={first.error ?? error} />
        {first.data && rows.length === 0 ? <Cat pose="durmiendo" text={t("No ha llegado ningún aviso en este periodo.")} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left"><tr>
                <th className="px-3 py-2.5 font-extrabold"><button onClick={() => setAsc(!asc)} className="inline-flex items-center gap-1">{t("Fecha")}<ArrowUpDown className="h-3.5 w-3.5" /></button></th>
                <th className="px-3 font-extrabold">{t("Tienda")}</th><th className="px-3 font-extrabold">{t("Tipo")}</th><th className="px-3 font-extrabold">{t("Origen")}</th><th className="px-3 font-extrabold">{t("Aplicado")}</th><th />
              </tr></thead>
              <tbody className="divide-y divide-line">
                {list.map((e) => (
                  <tr key={e.id} onClick={() => show(e)} className={cx("cursor-pointer hover:bg-peach/20", open?.id === e.id && "bg-tint outline outline-1 outline-orange/60")}>
                    <td className="whitespace-nowrap px-3 py-2.5">{date(e.received_at)}</td>
                    <td className="px-3 font-bold"><Store store={e.store} /></td>
                    <td className="px-3"><Type type={e.type} /></td>
                    <td className="px-3"><span className="flex items-center gap-1.5"><StoreIcon className="h-4 w-4" />{SOURCE[e.source] ?? e.source}</span></td>
                    <td className="px-3"><Applied ok={!!e.processed} /></td>
                    <td className="pr-3"><ChevronRight className="h-4 w-4" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cursor && <div className="mt-3 text-center"><Button variant="ghost" onClick={more}>{t("Cargar más")}</Button></div>}
      </Card>
      {open && (
        <Card icon={FileText} title={t("Detalle del aviso")} action={<button aria-label={t("Cerrar")} onClick={() => setOpen(undefined)} className="rounded-lg p-1 hover:bg-peach/40"><X className="h-4 w-4" /></button>}>
          <div className="flex items-center gap-3 text-sm">
            <b className="shrink-0">{t("Evento ID")}</b>
            <code className="min-w-0 flex-1 truncate rounded-xl border border-line bg-inset px-3 py-1.5 font-mono text-xs" title={open.id}>{open.id}</code>
            <button aria-label={t("Copiar ID")} onClick={() => navigator.clipboard?.writeText(open.id)}><Copy className="h-4 w-4 text-muted" /></button>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl border border-line p-2"><span className="text-muted">{t("Fecha")}</span><b className="block">{date(open.received_at)}</b></div>
            <div className="rounded-xl border border-line p-2"><span className="text-muted">{t("Tienda")}</span><b className="block"><Store store={open.store} /></b></div>
            <div className="rounded-xl border border-line p-2"><span className="text-muted">{t("Tipo")}</span><div><Type type={open.type} /></div></div>
          </div>
          <div className="mt-3 flex items-center justify-between"><b className="text-sm">{"{ }"} {t("Contenido (JSON)")}</b>
            <button aria-label={t("Copiar JSON")} onClick={() => navigator.clipboard?.writeText(JSON.stringify(open.payload, null, 2))}><Copy className="h-4 w-4 text-muted" /></button></div>
          <div className="mt-1"><Json value={open.payload} /></div>
          <p className="mt-2 text-xs text-muted">{open.type} · {open.processed ? t("Aplicado a la suscripción.") : t("Aún sin aplicar: se reintenta en la siguiente revisión.")}</p>
          <div className="mt-3 text-right"><Button variant="ghost" onClick={() => setOpen(undefined)}>{t("Cerrar")}</Button></div>
        </Card>
      )}
    </div>
  );
}

function Hooks({ state }: { state: string }) {
  const h = useLoad(() => api("GET", `/v1/webhook/events${state ? `?status=${state}` : ""}`), [state]);
  const [error, setError] = useState<unknown>();
  const redeliver = async (id: string) => {
    setError(undefined);
    try { await api("POST", `/v1/webhook/events/${seg(id)}/redeliver`); h.reload(); } catch (e) { setError(e); }
  };
  const F: [string, string, LucideIcon][] = [["", t("Todos"), Layers], ["pending", t("Pendientes"), Clock], ["failed", t("Fallidos"), AlertTriangle], ["delivered", t("Entregados"), Check]];
  const events: Hook[] = h.data?.events ?? [];
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_20rem]">
      <Card icon={Network} title={t("Webhooks enviados")} subtitle={t("Avisos que se mandan a tu servidor (los 100 más recientes).")}
        action={<div className="flex flex-wrap gap-2">{F.map(([v, l, I]) => (
          <button key={v} onClick={() => setQuery({ state: v || undefined })} className={cx("flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm font-bold", state === v ? "border-orange bg-tint text-orange-text" : "border-line bg-surface")}>
            <I className="h-4 w-4" />{l}</button>))}</div>}>
        <Err error={h.error ?? error} />
        {h.data && !events.length ? <p className="py-8 text-center text-sm text-muted">{state ? t("Ningún envío con este estado.") : t("Ningún envío todavía.")}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left"><tr><th className="px-3 py-2.5 font-extrabold">{t("Fecha")}</th><th className="px-3 font-extrabold">{t("Tipo")}</th><th className="px-3 font-extrabold">{t("Estado")}</th><th className="px-3 font-extrabold">{t("Intentos")}</th><th className="px-3 font-extrabold">{t("Último error")}</th><th /></tr></thead>
              <tbody className="divide-y divide-line">
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap px-3 py-2.5">{date(e.created_at)}</td>
                    <td className="px-3"><Chip className="bg-violet-soft font-mono text-violet-ink">{e.type}</Chip></td>
                    <td className="px-3"><Badge value={e.status} /></td>
                    <td className="px-3 text-center">{e.attempts}</td>
                    <td className="max-w-64 truncate px-3" title={e.last_error ?? ""}>{e.last_error ?? "—"}</td>
                    <td className="px-3 text-right">{e.status !== "delivered" && <Button className="py-1.5" onClick={() => redeliver(e.id)}><RefreshCw className="h-4 w-4" />{t("Reenviar")}</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card className="flex flex-col items-center text-center">
        <CatImg pose="programando" className="h-36" />
        <h3 className="mt-2 text-lg font-extrabold">{t("¿No ves envíos de webhooks?")}</h3>
        <p className="text-sm text-muted">{t("Configura la URL de tu servidor en Ajustes para empezar a recibirlos. Se reintentan solos si tu servidor falla.")}</p>
        <a href="#/ajustes" className="mt-4 inline-flex items-center gap-2 rounded-xl border border-orange bg-surface px-4 py-2 text-sm font-bold text-orange-text"><SettingsIcon className="h-4 w-4" />{t("Ir a ajustes de webhooks")}</a>
      </Card>
    </div>
  );
}
