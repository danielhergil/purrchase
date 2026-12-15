// Panel primitives, styled after docs/codex/designs. Every text is rendered as text: never HTML.
import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { AlertTriangle, Ban, Check, CheckCircle2, Clock, Info, Infinity as InfinityIcon, Pause, RefreshCw, Undo2, X, XCircle, type LucideIcon } from "lucide-react";
import { StoreLogo } from "./logos.tsx";
import { setQuery } from "./nav.ts";
import { locale, t } from "./i18n.ts";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Button({ variant = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "soft" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold transition disabled:opacity-50",
        variant === "primary" && "bg-gradient-to-b from-orange to-orange-dark text-white shadow-[0_6px_16px_rgb(240_112_32/0.25)] hover:brightness-105",
        variant === "ghost" && "border border-line bg-surface text-ink hover:bg-peach/40",
        variant === "soft" && "border border-orange/60 bg-surface text-orange-text hover:bg-peach/50",
        variant === "danger" && "border border-bad/25 bg-bad-bg/60 text-bad hover:bg-bad-bg",
        className,
      )}
    />
  );
}

/** Two-step button for actions that can cut access or break an integration: first click explains, second runs.
 *  No window.confirm: native dialogs block automation and look like phishing prompts. Never a submit button. */
export function ConfirmButton({ children, warning, onConfirm, className }: { children: ReactNode; warning: string; onConfirm: () => void; className?: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button type="button" variant="danger" className={className} onClick={() => setAsking(true)}>{children}</Button>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 rounded-xl bg-bad-bg px-2.5 py-1.5 text-sm text-bad">
      {warning}
      <Button type="button" variant="danger" onClick={() => { onConfirm(); setAsking(false); }}>{t("Sí, seguir")}</Button>
      <Button type="button" variant="ghost" onClick={() => setAsking(false)}>{t("Cancelar")}</Button>
    </span>
  );
}

export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => (
  <input {...p} className={cx("w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted/70 focus:border-orange", className)} />
);

/** Labelled filter select, like the mock: "Tienda | Todas las tiendas ⌄". */
export function Select({ icon: I, label, className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { icon?: LucideIcon; label?: string }) {
  return (
    <label className={cx("flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-sm shadow-card", className)}>
      {I && <I className="h-4 w-4 text-ink" />}
      {label && <span className="font-bold">{label}</span>}
      <select {...p} className="min-w-0 flex-1 cursor-pointer bg-transparent py-0.5 text-muted outline-none">{children}</select>
    </label>
  );
}

type Tone = "orange" | "pink" | "red" | "green" | "amber" | "violet" | "blue";
const TONES: Record<Tone, { tile: string; line: string }> = {
  orange: { tile: "bg-peach text-orange", line: "#f07020" },
  pink: { tile: "bg-rose-soft text-rose-ink", line: "#f07a9a" },
  red: { tile: "bg-bad-bg text-bad", line: "#ef5b6b" },
  green: { tile: "bg-ok-bg text-ok", line: "#3fb158" },
  amber: { tile: "bg-warn-bg text-amber-ink", line: "#f2a33a" },
  violet: { tile: "bg-violet-soft text-violet-ink", line: "#a78bfa" },
  blue: { tile: "bg-info-bg text-indigo", line: "#6b77e0" },
};

export const IconTile = ({ icon: I, tone = "orange", className }: { icon: LucideIcon; tone?: Tone; className?: string }) => (
  <span className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-2xl", TONES[tone].tile, className)}><I className="h-5 w-5" strokeWidth={2.2} /></span>
);

export const Card = ({ icon, title, subtitle, children, className, action, tone }: {
  icon?: LucideIcon; title?: ReactNode; subtitle?: ReactNode; children: ReactNode; className?: string; action?: ReactNode; tone?: Tone;
}) => (
  <section className={cx("rounded-3xl border border-line bg-surface p-5 shadow-card", className)}>
    {(title || action) && (
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {icon && <IconTile icon={icon} tone={tone} className="h-9 w-9 rounded-xl !bg-transparent" />}
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold leading-tight">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
          </div>
        </div>
        {action}
      </div>
    )}
    {children}
  </section>
);

/** Tiny area sparkline (SVG attributes only: nothing for the CSP to block). */
export function Spark({ values, tone = "orange" }: { values: number[]; tone?: Tone }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), w = 110, h = 40;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 4 - ((v - min) / (max - min || 1)) * (h - 8)]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const c = TONES[tone].line;
  const id = `sp-${tone}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-20 shrink-0 2xl:w-24" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c} stopOpacity=".28" /><stop offset="1" stopColor={c} stopOpacity="0" /></linearGradient></defs>
      <polygon points={`0,${h} ${line} ${w},${h}`} fill={`url(#${id})`} />
      <polyline points={line} fill="none" stroke={c} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** "↑ +4,9 % vs. hace 30 días". good: whether up is good news. Nothing at all when there is no earlier point. */
export function Delta({ now, before, good = "up", unit = "%", vs = "vs. hace 30 días" }: { now: number; before?: number | null; good?: "up" | "down"; unit?: "%" | "pp"; vs?: string }) {
  if (before == null || (unit === "%" && before === 0)) return null;
  const d = unit === "%" ? ((now - before) / before) * 100 : (now - before) * 100;
  const up = d >= 0;
  const fine = d === 0 || up === (good === "up");
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
      <span className={cx("whitespace-nowrap rounded-md px-1.5 py-0.5 font-bold", fine ? "bg-ok-bg text-ok" : "bg-bad-bg text-bad")}>
        {up ? "↑" : "↓"} {up ? "+" : ""}{d.toLocaleString(locale, { maximumFractionDigits: 1 })} {unit}
      </span>
      <span className="whitespace-nowrap">{t(vs)}</span>
    </span>
  );
}

export const Kpi = ({ icon, tone = "orange", label, info, value, hint, spark, valueTone }: {
  icon: LucideIcon; tone?: Tone; label: ReactNode; info?: string; value: ReactNode; hint?: ReactNode; spark?: number[]; valueTone?: "warn" | "bad";
}) => (
  <section className="flex items-center gap-4 rounded-3xl border border-line bg-surface p-4 shadow-card">
    <IconTile icon={icon} tone={tone} className="h-12 w-12" />
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1 text-sm font-bold">{label}{info && <span title={info}><Info className="h-3.5 w-3.5 text-muted" /></span>}</div>
      <div className={cx("truncate text-[1.75rem] font-black leading-tight tracking-tight", valueTone === "warn" && "text-orange-text", valueTone === "bad" && "text-bad")}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
    {spark && <Spark values={spark} tone={tone} />}
  </section>
);

// Status chips: icon + label, never colour alone.
const STATUS: Record<string, [string, string, LucideIcon]> = {
  active: [t("Activa"), "bg-ok-bg text-ok", Check],
  delivered: [t("Entregado"), "bg-ok-bg text-ok", Check],
  imported: [t("Importada"), "bg-ok-bg text-ok", Check],
  grace: [t("En gracia"), "bg-warn-bg text-warn", Clock],
  pending_renewal: [t("Pendiente de renovación"), "bg-warn-bg text-warn", Clock],
  pending: [t("Pendiente"), "bg-warn-bg text-warn", Clock],
  cancelled: [t("Cancelada"), "bg-bad-bg text-bad", X],
  expired: [t("Caducada"), "bg-soft text-muted", Ban],
  paused: [t("Pausada"), "bg-soft text-muted", Pause],
  replaced: [t("Sustituida"), "bg-soft text-muted", RefreshCw],
  revoked: [t("Reembolsada"), "bg-bad-bg text-bad", Undo2],
  failed: [t("Fallido"), "bg-bad-bg text-bad", XCircle],
  lifetime: [t("Vitalicia"), "bg-violet-soft text-violet-ink", InfinityIcon],
};
export const Badge = ({ value, label }: { value: string; label?: string }) => {
  const [l, c, I] = STATUS[value] ?? [value, "bg-soft text-muted", Info];
  return <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold", c)}><I className="h-3.5 w-3.5" strokeWidth={2.6} />{label ?? l}</span>;
};
export const Chip = ({ children, className }: { children: ReactNode; className?: string }) =>
  <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold", className ?? "bg-peach text-orange-text")}>{children}</span>;

export const storeName = (s: string) => (s === "app_store" ? "App Store" : s === "google_play" ? "Google Play" : s);
export const Store = ({ store, className }: { store: string; className?: string }) => (
  <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap", className)}><StoreLogo store={store} className="h-4 w-4" />{storeName(store)}</span>
);

export const Err = ({ error }: { error: unknown }) =>
  error ? <Notice tone="bad">{error instanceof Error ? error.message : String(error)}</Notice> : null;

export function Notice({ tone = "info", title, children, onClose, action }: { tone?: "info" | "bad" | "ok" | "warn"; title?: ReactNode; children?: ReactNode; onClose?: () => void; action?: ReactNode }) {
  const [I, c] = ({ info: [Info, "bg-info-bg text-indigo"], bad: [XCircle, "bg-bad-bg text-bad"], ok: [CheckCircle2, "bg-ok-bg text-ok"], warn: [AlertTriangle, "bg-warn-bg text-warn"] } as const)[tone];
  return (
    <div className={cx("flex items-start gap-3 rounded-2xl px-4 py-3 text-sm", c)}>
      <I className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <div className="font-extrabold">{title}</div>}
        {children && <div className={cx(!!title && "text-ink/75")}>{children}</div>}
      </div>
      {action}
      {onClose && <button type="button" aria-label={t("Cerrar")} onClick={onClose}><X className="h-4 w-4" /></button>}
    </div>
  );
}

/** Production is the default view: a fresh app with only test purchases would look empty. Point at them. */
export function SandboxNotice({ rows, env }: { rows: { env: string }[]; env: string }) {
  const n = rows.filter((r) => r.env === "Sandbox").length;
  if (env !== "Production" || !n || rows.some((r) => r.env === "Production")) return null;
  return (
    <Notice title={t("Solo hay compras de prueba")} action={<Button variant="soft" onClick={() => setQuery({ env: "Sandbox" })}>{t("Ver pruebas")}</Button>}>
      {n === 1 ? t("Hay 1 compra en el entorno de pruebas (sandbox) y ninguna en producción.") : t("Hay {n} compras en el entorno de pruebas (sandbox) y ninguna en producción.", { n })}
    </Notice>
  );
}

/** Loads on mount and when deps change; reload() refetches. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, set] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true }));
    fn().then((data) => live && set({ data, loading: false }), (error) => live && set({ error, loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

/** "Modo serio" (Ajustes) hides every cat. */
export const serious = () => localStorage.getItem("panel.serious") === "1";

export type Pose = "hero-sentado" | "cara-sorpresa" | "programando" | "cara-gafas" | "cara-guino" | "durmiendo" | "cafe";

// Orange is the mascot (brand slots: login, sidebar, header peek). The three friends appear in the secondary spots.
export const CATS = { naranja: t("Naranja (mascota)"), maine: "Maine Coon", calico: t("Calicó"), ruso: t("Azul ruso") } as const;
export type CatId = keyof typeof CATS;
const ROLL: CatId[] = ["naranja", "naranja", "maine", "calico", "ruso"]; // orange 40%, each friend 20%
export const catPref = () => (localStorage.getItem("panel.cat") ?? "random") as CatId | "random";
/** One cat per screen: rolled again when the route path changes (filters in the query do not), never while rendering the same path. */
let rolled = { path: "", id: "naranja" as CatId };
const guest = (): CatId => {
  const pref = catPref();
  if (pref !== "random") return pref;
  const path = location.hash.split("?")[0];
  if (rolled.path !== path) rolled = { path, id: ROLL[Math.floor(Math.random() * ROLL.length)] };
  return rolled.id;
};
// Peeking cat height per breed (their heads are bigger in frame than the orange one).
const PEEK_H: Record<CatId, string> = { naranja: "h-28", maine: "h-36", calico: "h-28", ruso: "h-28" };
const catSrc = (id: CatId, pose: Pose) => id === "naranja" ? `/panel/${pose}.png` : `/panel/gatos/${id}/${pose === "cafe" ? "celebrando" : pose}.png`;

export const CatImg = ({ pose, className, brand }: { pose: Pose; className?: string; brand?: boolean }) =>
  serious() ? null : <img src={catSrc(brand ? "naranja" : guest(), pose)} alt="" className={cx("cat", className)} />;

/** Empty state: the cat and a line of text (text only in modo serio). */
export const Cat = ({ pose, text }: { pose: Pose; text: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted">
    <CatImg pose={pose} className="h-24" />
    {text}
  </div>
);

export const Burst = ({ className = "h-6 w-6 shrink-0" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true"><g stroke="#f07020" strokeWidth="2.6" strokeLinecap="round"><path d="M6 3l2 5" /><path d="M14 6l-4 4" /><path d="M18 13h-6" /></g></svg>
);

/** Title with the orange burst, subtitle, and the cat peeking over a cloud on the right. */
export const PageHeader = ({ title, subtitle, back }: { title: ReactNode; subtitle: ReactNode; back?: ReactNode }) => {
  const id = guest();
  return (
  <header className="relative flex min-h-28 items-end pb-1">
    <div className="relative z-10 min-w-0">
      {back}
      <h1 className="flex items-start gap-1 text-[2rem] font-black leading-tight tracking-tight">
        <span className="min-w-0 break-all">{title}</span><Burst />
      </h1>
      <p className="text-muted">{subtitle}</p>
    </div>
    {!serious() && (
      <div className="pointer-events-none absolute bottom-0 right-0 hidden h-40 w-[36rem] overflow-hidden xl:block" aria-hidden="true">
        <img src="/panel/nube.svg" alt="" className="cloud absolute bottom-0 right-0 w-full" />
        <img src={id === "naranja" ? "/panel/asomado.png" : `/panel/gatos/${id}/asomado.png`} alt="" className={cx("cat absolute bottom-0 right-44", PEEK_H[id])} />
        <Burst className="absolute bottom-24 right-[21rem] h-8 w-8" />
      </div>
    )}
  </header>
  );
};

export const Json = ({ value }: { value: unknown }) => {
  const lines = JSON.stringify(value, null, 2).split("\n");
  return (
    <pre className="max-h-80 overflow-auto rounded-2xl border border-line bg-inset p-3 font-mono text-xs leading-5">
      {lines.map((l, i) => <div key={i} className="flex gap-3"><span className="w-5 shrink-0 select-none text-right text-muted/60">{i + 1}</span><span className="whitespace-pre text-code">{l}</span></div>)}
    </pre>
  );
};
