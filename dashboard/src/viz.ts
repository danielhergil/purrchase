// Chart data from GET /v1/metrics/subscriptions. Status/active come from the server; this only groups and counts.

export type Row = {
  id: string; user: string | null; store: string; product: string; status: string; active: boolean; until: number | null;
  ended: number | null; started: number | null; auto_renew: number | null; price: number | null; currency: string | null;
  period: string | null; offer: string | null; env: string;
};
export type Filters = { store?: string; product?: string; status?: string; env: string };

// Palette from the design mocks (docs/codex/designs): Apple = orange family, Google = pink family, warm activity tones.
// Fixed per entity: a filter never repaints the survivors.
import { dark } from "./theme.ts";
import { locale, t } from "./i18n.ts";
const pick = <T,>(l: T, d: T) => (dark ? d : l);
export const STORE_COLOR: Record<string, string> = pick({ app_store: "#f07020", google_play: "#d13a72" }, { app_store: "#f07020", google_play: "#e0558c" }); // validated pairs (dataviz validate_palette.js, light and dark)
// Steps of each store's hue for its products (outer ring), in product order: lighter on light, dimmer on dark (toward the surface).
export const STORE_SHADES: Record<string, string[]> = pick(
  { app_store: ["#f58a45", "#f9ae7c", "#fbcda9", "#fde3cf"], google_play: ["#dc5f8c", "#e98bae", "#f3b9cf", "#f9dce7"] },
  { app_store: ["#d9631b", "#b0521a", "#8a4219", "#663418"], google_play: ["#c94a7c", "#a23f66", "#7c3350", "#5a2a3d"] });
export const SEQ = pick(["#fff1e8", "#fdd9c2", "#fbb98f", "#f8955c", "#f07020", "#d9560c"], ["#2a2230", "#4a2c26", "#7a3a1e", "#b4501c", "#f07020", "#ff9a5c"]); // orange, low → high; on dark it starts at the surface
export const INK = pick(
  { primary: "#17182b", secondary: "#5d6075", grid: "#f1ebe8", axis: "#e2d8d3", surface: "#ffffff", onHigh: "#ffffff" },
  { primary: "#f2eeee", secondary: "#a6a4b8", grid: "#2c2a3a", axis: "#3d3b50", surface: "#1e1d29", onHigh: "#1a0f08" });

export const DAY = 86_400_000;
export const MONTHS: Record<string, number> = { P1W: 12 / 52, P1M: 1, P2M: 2, P3M: 3, P6M: 6, P1Y: 12 };

export const applyFilters = (rows: Row[], f: Filters) =>
  rows.filter((r) => r.env === f.env && (!f.store || r.store === f.store) && (!f.product || r.product === f.product) && (!f.status || r.status === f.status));

/** Same rule as the server's computeMetrics (src/app.ts): paid, up to date, renewable, known period. Per store and currency. */
export function mrr(rows: Row[]) {
  const out: Record<string, Record<string, number>> = {};
  let noPeriod = 0;
  for (const r of rows) {
    if (!r.active || r.status === "grace" || r.status === "pending_renewal" || r.offer === "free_trial" || r.env !== "Production"
      || r.auto_renew === null || r.price === null || !r.currency) continue;
    const m = r.period ? MONTHS[r.period] : undefined;
    if (!m) { noPeriod++; continue; }
    const s = (out[r.store] ??= {});
    s[r.currency] = (s[r.currency] ?? 0) + r.price / m / 1000;
  }
  return { byStore: out, noPeriod };
}

/** [store, currency, amount], largest first. Never summed across stores (Google's price excludes tax, Apple's doesn't say) or currencies. */
export const byStoreCurrency = (by: Record<string, Record<string, number>>) =>
  Object.entries(by).flatMap(([s, cur]) => Object.entries(cur).map(([c, v]) => [s, c, v] as [string, string, number])).sort((a, b) => b[2] - a[2]);

const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const end = (r: Row) => r.ended ?? r.until ?? Infinity;

/** Estimated active subscriptions per day: started on or before the day and not yet ended. Renewal gaps are invisible. */
export function estimatedActive(rows: Row[], now: number, days: number) {
  const out: [string, number][] = [];
  const known = rows.filter((r) => r.started !== null);
  for (let t = now - days * DAY; t <= now; t += DAY) out.push([dayKey(t), known.filter((r) => r.started! <= t && end(r) > t).length]);
  return out;
}

/** Retention by start month: share of each cohort still with access k months later (estimated from start and end). */
export function cohorts(rows: Row[], now: number, max = 12) {
  const groups = new Map<string, Row[]>();
  for (const r of rows) if (r.started !== null) {
    const k = dayKey(r.started).slice(0, 7);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const months = [...groups.keys()].sort().slice(-max);
  const cells: [number, number, number, number][] = []; // [age, cohort index, %, n]
  months.forEach((m, i) => {
    const g = groups.get(m)!;
    for (let k = 0; k < max; k++) {
      const probe = (r: Row) => r.started! + k * 30.44 * DAY;
      if (g.every((r) => probe(r) > now)) break; // cohort not that old yet
      const alive = g.filter((r) => end(r) > probe(r)).length;
      cells.push([k, i, Math.round((alive / g.length) * 100), g.length]);
    }
  });
  const label = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale, { month: "short", year: "numeric", timeZone: "UTC" });
  return { months: months.map(label), sizes: months.map((m) => groups.get(m)!.length), cells };
}

/** Renewals in the next `days`: auto-renewing, with access, expiring in the window. */
export function upcoming(rows: Row[], now: number, days: number) {
  return rows.filter((r) => r.active && r.auto_renew === 1 && r.until !== null && r.until > now && r.until <= now + days * DAY);
}

/** Customers about to lose access: failed charge, unpaid margin, or cancelled and expiring within 7 days. */
export function atRisk(rows: Row[], now: number) {
  return rows
    .filter((r) => r.active && r.until !== null && (r.status === "grace" || r.status === "pending_renewal" || (r.status === "cancelled" && r.until - now < 7 * DAY)))
    .sort((a, b) => a.until! - b.until!);
}

/** Risk level by time left (thresholds shown in the chip's tooltip). */
export const SEVERITY = [[2, t("Crítico")], [4, t("Alto")], [7, t("Medio")]] as const;
export const severity = (msLeft: number) => SEVERITY.find(([d]) => msLeft <= d * DAY)?.[1] ?? t("Medio");

/** "4,99 € / mes", "49,99 € (único)". */
export const priceLabel = (r: { price: number | null; currency: string | null; period: string | null; until?: number | null; auto_renew?: number | null }) => {
  if (r.price === null || !r.currency) return "—";
  const a = fmtAmount(r.price / 1000, r.currency);
  if (r.until === null) return `${a} (${t("único")})`;
  const per: Record<string, string> = { P1W: t("semana"), P1M: t("mes"), P2M: t("2 meses"), P3M: t("trimestre"), P6M: t("semestre"), P1Y: t("año") };
  return r.period ? `${a} / ${per[r.period]}` : a;
};

export const fmtAmount = (v: number, currency: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: v >= 1000 ? 0 : 2 }).format(v);

export const STATUS_ES: Record<string, string> = {
  active: t("Activa"), grace: t("En gracia"), pending_renewal: t("Pendiente de renovación"), cancelled: t("Cancelada"), expired: t("Caducada"),
  paused: t("Pausada"), replaced: t("Sustituida"), revoked: t("Reembolsada"),
};

// Lifecycle types grouped for the activity chart (fixed slot each).
export const ACTIVITY: [string, string, string[]][] = [
  [t("Altas"), "#f07020", ["INITIAL_PURCHASE"]],
  [t("Renovaciones"), pick("#3f8fd0", "#4a9fe0"), ["RENEWAL", "UNCANCELLATION", "REFUND_REVERSED"]],
  [t("Cobros fallidos"), pick("#d9a300", "#c99400"), ["BILLING_ISSUE"]],
  [t("Bajas"), pick("#d13a72", "#e0558c"), ["CANCELLATION", "SUBSCRIPTION_PAUSED"]],
  [t("Caducidades"), pick("#7c5cd6", "#9477ec"), ["EXPIRATION"]],
  [t("Reembolsos"), pick("#2e9e6e", "#34b07c"), ["REFUND"]],
  [t("Cambios de plan"), pick("#9b2d63", "#c0488c"), ["PRODUCT_CHANGE"]],
];
export const TYPE_ES: Record<string, string> = Object.fromEntries(ACTIVITY.flatMap(([label, , types]) => types.map((t) => [t, label])));
