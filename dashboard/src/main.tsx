import { StrictMode, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import {
  AlertTriangle, Bell, CalendarDays, ChevronDown, ExternalLink, FileText, Gift, HelpCircle, Home, KeyRound, Layers, Lock, LogIn, LogOut,
  Check, Globe, LayoutGrid, Plus, Search, Settings as SettingsIcon, ShieldCheck, Trash2, Users, Zap, type LucideIcon,
} from "lucide-react";
import { active, addApp, api, apps, getKey, isAll, logout, removeApp, switchTo, type SavedApp } from "./api.ts";
import { BRAND, envOf, LINKS, setQuery, useRoute } from "./nav.ts";
import { Burst, Button, CatImg, cx, Input, Notice, PageHeader, serious, useLoad } from "./ui.tsx";
import { Overview } from "./pages/Overview.tsx";
import { Customers, Customer } from "./pages/Customers.tsx";
import { Events } from "./pages/Events.tsx";
import { Recovery } from "./pages/Recovery.tsx";
import { Products } from "./pages/Products.tsx";
import { Settings } from "./pages/Settings.tsx";
import { AllApps, PickApp } from "./pages/AllApps.tsx";
import { CommandPalette } from "./palette.tsx";
import { lang, setLang, t } from "./i18n.ts";

const NAV: [string, string, LucideIcon][] = [["", t("Resumen"), Home], ["clientes", t("Clientes"), Users], ["eventos", t("Eventos"), CalendarDays],
  ["cobros", t("Cobros fallidos"), AlertTriangle], ["productos", t("Productos"), Layers], ["ajustes", t("Ajustes"), SettingsIcon]];
document.title = t("Panel de suscripciones");
// Pages whose rows carry the environment: the selector is live only there.
const ENV_PAGES = new Set(["", "clientes"]);

const Links = ({ className }: { className?: string }) => (
  <nav className={cx("flex items-center gap-6 text-sm font-semibold", className)}>
    {LINKS.security && <a href={LINKS.security} className="flex items-center gap-1.5"><ShieldCheck className="h-4 w-4" />{t("Seguridad")}</a>}
    {LINKS.support && <a href={LINKS.support} className="flex items-center gap-1.5"><HelpCircle className="h-4 w-4" />{t("Soporte")}</a>}
    {LINKS.docs && <a href={LINKS.docs} className="flex items-center gap-1.5"><FileText className="h-4 w-4" />{t("Documentación")}<ExternalLink className="h-3.5 w-3.5" /></a>}
  </nav>
);

function Login() {
  const [key, set] = useState("");
  const [error, setError] = useState<{ title: string; text: string; sample?: string }>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const k = key.trim();
    if (!k.startsWith("sk_")) {
      return setError({ title: t("Clave no válida: debe comenzar con sk_."), text: k.startsWith("pk_") ? t("Esa es la clave pública: no sirve para el panel.") : t("Copia la clave secreta de tu aplicación."), sample: k.slice(0, 12) });
    }
    try {
      switchTo((await addApp(k)).id);
    } catch (err) {
      setError({ title: t("No se ha podido entrar."), text: err instanceof Error ? err.message : String(err) });
    }
  };
  const features: [LucideIcon, string, string][] = [[Gift, t("Control total"), t("Suscripciones y accesos")], [Zap, t("Automatización"), t("Renovaciones y recuperación de cobros")], [ShieldCheck, t("Más seguridad"), t("Credenciales cifradas")]];
  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-surface via-bg to-peach/40">
      <header className="flex items-center gap-5 border-b border-line bg-surface/80 px-14 py-3">
        <img src="/panel/logo.png" alt="" className="h-12" />
        <span className="text-[1.6rem] font-black">{BRAND}</span>
        <span className="h-6 w-px bg-line" />
        <span className="font-semibold">{t("Acceso al panel")}</span>
        <Links className="ml-auto" />
        <button onClick={() => setLang(lang === "es" ? "en" : "es")} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm font-semibold hover:bg-peach/40"><Globe className="h-4 w-4" />{lang === "es" ? "English" : "Español"}</button>
      </header>
      <main className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-10 px-14 py-8 lg:grid-cols-[1fr_1.05fr]">
        <section className="relative">
          <h1 className="flex text-5xl font-black leading-[1.08] tracking-tight">{t("Gestiona tus suscripciones y accesos en un solo lugar")}<Burst className="h-12 w-12 shrink-0" /></h1>
          <p className="mt-4 max-w-lg text-xl text-muted">{t("Controla clientes, renovaciones, cobros y accesos a tus productos digitales de forma simple, segura y profesional.")}</p>
          <ul className="mt-7 grid grid-cols-3 gap-3">
            {features.map(([I, title, d]) => (
              <li key={title} className="flex gap-2.5 rounded-2xl bg-surface/80 p-3 shadow-card"><I className="h-6 w-6 shrink-0 text-orange" /><span><b className="block text-sm">{title}</b><span className="text-xs text-muted">{d}</span></span></li>
            ))}
          </ul>
          {!serious() && (
            <div className="relative mt-4 h-72">
              <img src="/panel/nube.svg" alt="" className="cloud absolute bottom-0 left-0 w-[34rem] max-w-none" />
              <CatImg brand pose="hero-sentado" className="absolute bottom-0 left-24 h-72" />
            </div>
          )}
        </section>
        <section className="rounded-[2rem] border border-line bg-surface p-10 shadow-card">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-peach text-orange"><KeyRound className="h-8 w-8" /></div>
          <h2 className="mt-3 text-center text-4xl font-black">{t("Entrar al panel")}</h2>
          <p className="mt-2 text-center text-muted">{t("Accede a tu espacio de gestión con la clave secreta de tu aplicación.")}</p>
          <form onSubmit={submit} className="mt-7 flex flex-col gap-2">
            <label htmlFor="sk" className="font-extrabold">{t("Clave secreta")}</label>
            <div className="relative">
              <KeyRound className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
              <Input id="sk" type="password" autoComplete="off" placeholder="sk_…" value={key} onChange={(e) => { set(e.target.value); setError(undefined); }} autoFocus className="py-3 pl-11 text-base" />
            </div>
            <p className="text-sm text-muted">{t("Introduce la clave secreta de tu aplicación.")}</p>
            <Button type="submit" className="mt-3 py-3.5 text-lg"><LogIn className="h-5 w-5" />{t("Entrar")}</Button>
          </form>
          <div className="mt-6 flex flex-col gap-3 border-t border-line pt-6">
            {error
              ? <Notice tone="bad" title={error.title} action={error.sample ? <code className="rounded-lg border border-bad/30 bg-surface px-2 py-1 font-mono text-xs">{error.sample}…</code> : undefined}>{error.text}</Notice>
              : <Notice title={t("Solo son válidas las claves con prefijo sk_.")}>{t("Por seguridad, únicamente se aceptan claves secretas de tu aplicación que comiencen con sk_.")}</Notice>}
            <Notice tone="ok" title={t("La clave solo vive en esta pestaña.")}>{t("Se borra al cerrar la pestaña o al pulsar «Salir». Para ver varias apps, añade sus claves desde el menú de arriba a la derecha. No uses el panel en un ordenador compartido.")}</Notice>
          </div>
        </section>
      </main>
      <footer className="flex items-center gap-2 border-t border-line bg-surface/80 px-14 py-3 text-sm">
        <Lock className="h-4 w-4" /><b>{t("Seguridad:")}</b> {t("las credenciales de las tiendas se guardan cifradas y las claves de API, solo como huella (hash).")}
        <Links className="ml-auto" />
      </footer>
    </div>
  );
}

function Popover({ button, children }: { button: (open: () => void) => ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("mousedown", close);
    return () => removeEventListener("mousedown", close);
  }, []);
  return (
    <div ref={ref} className="relative">
      {button(() => setOpen((o) => !o))}
      {open && <div className="absolute right-0 top-full z-40 mt-2 w-72 rounded-2xl border border-line bg-surface p-2 shadow-xl" onClick={() => setOpen(false)}>{children}</div>}
    </div>
  );
}

/** Only real alerts: failed webhooks, open failed charges, store reconcile errors. In "Todas", every app's, named. */
function Alerts() {
  const list: SavedApp[] = isAll() ? apps() : [active()!];
  const loaded = useLoad(() => Promise.allSettled(list.map(async (a) => ({ a, m: await api("GET", "/v1/metrics/overview", undefined, a.sk), app: await api("GET", "/v1/app", undefined, a.sk) }))));
  const items: [string, SavedApp, string][] = [];
  for (const r of loaded.data ?? []) {
    if (r.status !== "fulfilled") continue;
    const { a, m, app } = r.value, name = list.length > 1 ? `${a.name}: ` : "";
    if (m.webhooks_failed) items.push([`${name}${t("{n} webhooks fallidos", { n: m.webhooks_failed })}`, a, "#/eventos"]);
    if (m.billing_issue) items.push([`${name}${t("{n} cobros fallidos sin resolver", { n: m.billing_issue })}`, a, "#/cobros"]);
    for (const x of app.reconcile ?? []) if (x.last_error) items.push([`${name}${t("revisión con {store}: error", { store: x.store === "app_store" ? "App Store" : "Google Play" })}`, a, "#/ajustes"]);
  }
  return (
    <Popover button={(toggle) => (
      <button onClick={toggle} aria-label={t("Avisos: {n}", { n: items.length })} className="relative grid h-10 w-10 place-items-center rounded-full hover:bg-peach/50">
        <Bell className="h-5 w-5" />
        {items.length > 0 && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-orange ring-2 ring-surface" />}
      </button>
    )}>
      {items.length ? items.map(([label, a, href]) => <button key={label} onClick={() => (a.sk === getKey() && !isAll() ? (location.hash = href) : switchTo(a.id, href))} className="block w-full rounded-xl px-3 py-2 text-left text-sm font-semibold hover:bg-peach/40">{label}</button>)
        : <p className="px-3 py-2 text-sm text-muted">{t("Todo en orden.")}</p>}
    </Popover>
  );
}

function TopBar({ page, query, app }: { page: string; query: URLSearchParams; app?: any }) {
  const env = envOf(query);
  const live = ENV_PAGES.has(page) && !isAll();
  const list = apps(), all = isAll();
  const item = "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold hover:bg-peach/40";
  return (
    <div className="sticky top-0 z-30 flex items-center gap-4 border-b border-line bg-surface/85 px-6 py-2.5 backdrop-blur">
      <span className="border-l border-line pl-4 text-xl font-black">{BRAND}</span>
      <button onClick={() => dispatchEvent(new Event("open-palette"))} className="flex w-full max-w-md items-center gap-3 rounded-full bg-inset px-4 py-2 text-sm text-muted">
        <Search className="h-4 w-4 text-ink" />{t("Buscar…")}<kbd className="rounded-md bg-surface/80 px-1.5 font-sans text-xs">Ctrl+K</kbd>
      </button>
      <label className={cx("ml-auto flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-bold", !live && "opacity-50")}
        title={live ? t("Entorno de los datos") : t("Esta pantalla no separa producción de pruebas")}>
        <span className={cx("h-2.5 w-2.5 rounded-full", env === "Production" ? "bg-ok" : "bg-[#e0a100]")} />
        <select disabled={!live} value={env} onChange={(e) => setQuery({ env: e.target.value === "Production" ? undefined : e.target.value })} className="cursor-pointer bg-transparent outline-none" aria-label={t("Entorno")}>
          <option value="Production">{t("Producción")}</option><option value="Sandbox">{t("Pruebas (sandbox)")}</option>
        </select>
      </label>
      <Alerts />
      <Popover button={(toggle) => (
        <button onClick={toggle} className="flex items-center gap-3 rounded-full py-1 pl-1 pr-2 hover:bg-peach/40">
          <img src="/panel/logo.png" alt="" className="h-10 w-10 rounded-full bg-peach object-contain p-1" />
          <span className="text-left leading-tight"><b className="block max-w-40 truncate text-sm">{all ? t("Todas las apps") : app?.app?.name ?? "…"}</b><span className="text-xs text-muted">{list.length > 1 ? t("{n} apps · cambiar", { n: list.length }) : t("Clave secreta")}</span></span>
          <ChevronDown className="h-4 w-4" />
        </button>
      )}>
        {list.length > 1 && (
          <button onClick={() => switchTo("all", "#/")} className={item}><LayoutGrid className="h-4 w-4" /><span className="flex-1">{t("Todas las apps")}</span>{all && <Check className="h-4 w-4 text-orange" />}</button>
        )}
        {list.map((a) => (
          <button key={a.sk} onClick={() => switchTo(a.id)} className={item}>
            <span className="h-4 w-4" /><span className="flex-1 truncate">{a.name}</span>{!all && a.sk === getKey() && <Check className="h-4 w-4 text-orange" />}
          </button>
        ))}
        <a href="#/anadir" className={item}><Plus className="h-4 w-4" />{t("Añadir app")}</a>
        <hr className="my-1 border-line" />
        {!all && <a href="#/ajustes" className={item}><SettingsIcon className="h-4 w-4" />{t("Ajustes")}</a>}
        {!all && list.length > 1 && <button onClick={() => removeApp()} className={item}><Trash2 className="h-4 w-4" />{t("Quitar esta app del panel")}</button>}
        <button onClick={() => setLang(lang === "es" ? "en" : "es")} className={item}><Globe className="h-4 w-4" />{lang === "es" ? "English" : "Español"}</button>
        <button onClick={logout} className={cx(item, "text-bad hover:bg-bad-bg")}><LogOut className="h-4 w-4" />{list.length > 1 ? t("Salir de todas") : t("Salir")}</button>
      </Popover>
    </div>
  );
}

/** Adds another app's secret key to this tab. */
function AddApp() {
  const [key, set] = useState("");
  const [error, setError] = useState<string>();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const k = key.trim();
    if (!k.startsWith("sk_")) return setError(k.startsWith("pk_") ? t("Esa es la clave pública: hace falta la secreta (sk_).") : t("La clave secreta empieza por sk_."));
    try {
      switchTo((await addApp(k)).id, "#/");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <>
      <PageHeader title={t("Añadir app")} subtitle={t("Pega la clave secreta (sk_) de otra app para verla en este panel y cambiar entre apps.")} />
      <form onSubmit={submit} className="flex max-w-xl flex-col gap-3 rounded-3xl border border-line bg-surface p-5 shadow-card">
        <label htmlFor="add-sk" className="font-extrabold">{t("Clave secreta")}</label>
        <Input id="add-sk" type="password" autoComplete="off" placeholder="sk_…" value={key} onChange={(e) => { set(e.target.value); setError(undefined); }} autoFocus />
        {error && <Notice tone="bad">{error}</Notice>}
        <Notice>{t("Como la primera, solo vive en esta pestaña.")}</Notice>
        <Button type="submit" className="self-start"><Plus className="h-4 w-4" />{t("Añadir")}</Button>
      </form>
    </>
  );
}

function App() {
  const { path: [page = "", ...rest], query } = useRoute();
  const app = useLoad(async () => {
    if (!getKey()) return undefined;
    if (!active()!.id) await addApp(getKey()!); // a tab from before multi-app: name its key
    return api("GET", "/v1/app");
  });
  if (!getKey()) return <Login />;
  const all = isAll();
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col overflow-hidden bg-side px-3 py-4">
        <a href="#/" className="mb-8 flex items-center gap-2 px-1">
          <img src="/panel/logo.png" alt="" className="h-12 shrink-0" />
          <span className="min-w-0 text-[1.35rem] font-black leading-[0.95]">{BRAND.split(" ").map((w) => <span key={w} className="block">{w}</span>)}</span>
        </a>
        <nav className="flex flex-col gap-1.5">
          {NAV.map(([slug, label, I]) => (
            <a key={slug} href={`#/${slug}`} className={cx("flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-[0.95rem] font-semibold",
              page === slug ? "bg-gradient-to-b from-orange to-orange-dark text-white shadow-[0_6px_16px_rgb(240_112_32/0.3)]" : "text-ink hover:bg-peach/60")}>
              <I className="h-5 w-5" />{label}
            </a>
          ))}
        </nav>
        {!serious() && (
          <div className="relative mt-auto h-56">
            <img src="/panel/nube.svg" alt="" className="cloud absolute bottom-6 -left-24 w-80 max-w-none -scale-x-100" />
            <CatImg brand pose="hero-sentado" className="absolute bottom-0 left-0 h-48" />
          </div>
        )}
      </aside>
      <div className="min-w-0 flex-1">
        <TopBar page={page} query={query} app={app.data} />
        <CommandPalette nav={NAV.map(([s, l]) => [s, l])} />
        <main className="flex flex-col gap-5 px-6 pb-8 pt-3">
          {page === "anadir" ? <AddApp />
            : all ? (page === "" ? <AllApps /> : <PickApp />)
            : page === "clientes" && rest[0] ? <Customer id={rest[0]} />
            : page === "clientes" ? <Customers />
            : page === "eventos" ? <Events />
            : page === "cobros" ? <Recovery />
            : page === "productos" ? <Products />
            : page === "ajustes" ? <Settings />
            : <Overview />}
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
