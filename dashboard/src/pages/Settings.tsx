import { useState, type ReactNode } from "react";
import { Code2, Copy, FileText, Info, KeyRound, Layers, Link2, Palette, Plus, Send, Sparkles, Store as StoreIcon, Trash2, Upload } from "lucide-react";
import { api, fmtDate } from "../api.ts";
import { t } from "../i18n.ts";
import { AppleLogo, PlayLogo } from "../logos.tsx";
import { BRAND } from "../nav.ts";
import { Button, Card, CatImg, CATS, catPref, Chip, ConfirmButton, cx, Err, Input, Notice, PageHeader, Select, serious, useLoad } from "../ui.tsx";
import { setTheme, theme } from "../theme.ts";

/** Runs an action and shows its error or a result line next to the card title. */
function useAction() {
  const [state, set] = useState<{ error?: unknown; ok?: ReactNode }>({});
  const run = async (fn: () => Promise<ReactNode>) => {
    set({});
    try { set({ ok: await fn() }); } catch (error) { set({ error }); }
  };
  const view = <div className="mt-3 flex flex-col gap-2 empty:hidden">{state.ok && <Notice tone="ok" onClose={() => set({})}>{state.ok}</Notice>}<Err error={state.error} /></div>;
  return [run, view] as const;
}

const readFile = (f: File | undefined) => (f ? f.text() : Promise.resolve(""));
const Row = ({ label, info, children }: { label: string; info?: string; children: ReactNode }) => (
  <>
    <span className="flex items-center gap-1 text-sm font-extrabold">{label}{info && <span title={info}><Info className="h-3.5 w-3.5 text-muted" /></span>}</span>
    <div className="min-w-0">{children}</div>
  </>
);
const CopyBtn = ({ text }: { text: string }) => (
  <button type="button" aria-label={t("Copiar")} onClick={() => navigator.clipboard?.writeText(text)} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line hover:bg-peach/40"><Copy className="h-4 w-4" /></button>
);

export function Settings() {
  const app = useLoad(() => api("GET", "/v1/app"));
  const a = app.data?.app;
  return (
    <>
      <PageHeader title={t("Ajustes")} subtitle={t("Gestiona la aplicación, credenciales, webhook, claves y apariencia.")} />
      <Err error={app.error} />
      {a && (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className="flex flex-col gap-4">
            <AppForm app={a} onSaved={app.reload} />
            <Webhook creds={app.data.credentials} onSaved={app.reload} />
            <Appearance />
          </div>
          <div className="flex flex-col gap-4">
            <Credentials app={a} creds={app.data.credentials} onSaved={app.reload} />
            <Keys />
          </div>
        </div>
      )}
    </>
  );
}

function AppForm({ app, onSaved }: { app: any; onSaved: () => void }) {
  const [f, setF] = useState({ name: app.name, apple_bundle_id: app.apple_bundle_id ?? "", google_package_name: app.google_package_name ?? "", renewal_margin_hours: Number(app.renewal_margin_hours ?? 0) });
  const [run, view] = useAction();
  return (
    <Card icon={Layers} title="App" subtitle={t("Datos de la aplicación y cómo se comporta el acceso.")}>
      <form className="grid grid-cols-[11rem_1fr] items-center gap-x-4 gap-y-3" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await api("PATCH", "/v1/app", { name: f.name, apple_bundle_id: f.apple_bundle_id || null, google_package_name: f.google_package_name || null, renewal_margin_hours: f.renewal_margin_hours });
          onSaved();
          return t("Configuración guardada.");
        });
      }}>
        <Row label={t("ID de la app")}><code className="font-mono text-xs">{app.id}</code></Row>
        <Row label={t("Nombre")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Row>
        <Row label="Apple Bundle ID">
          <span className="relative block"><AppleLogo className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
            <Input value={f.apple_bundle_id} onChange={(e) => setF({ ...f, apple_bundle_id: e.target.value })} placeholder="com.example.app" className="pl-9" /></span>
        </Row>
        <Row label="Google package">
          <span className="relative block"><PlayLogo className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
            <Input value={f.google_package_name} onChange={(e) => setF({ ...f, google_package_name: e.target.value })} placeholder="com.example.app" className="pl-9" /></span>
        </Row>
        <Row label={t("Margen de renovación")} info={t("0 = desactivado.")}>
          <div className="flex items-center gap-3">
            <div className="flex-1">
              <input type="range" min={0} max={72} value={f.renewal_margin_hours} onChange={(e) => setF({ ...f, renewal_margin_hours: Number(e.target.value) })} className="w-full accent-orange" aria-label={t("Margen de renovación en horas")} />
              <div className="flex justify-between text-xs text-muted"><span>0 h</span><span>72 h</span></div>
            </div>
            <span className="w-20 shrink-0"><Input type="number" min={0} max={72} value={f.renewal_margin_hours} onChange={(e) => setF({ ...f, renewal_margin_hours: Math.min(72, Math.max(0, Number(e.target.value))) })} className="text-center" aria-label={t("Horas")} /></span>
            <span className="text-sm">h</span>
          </div>
        </Row>
        <div className="col-span-2 flex items-center gap-3 overflow-hidden rounded-2xl bg-tint px-4 py-3">
          <div className="flex-1 text-sm">
            <b className="flex items-center gap-1.5 text-base"><Info className="h-4 w-4 text-orange" />{t("¿Qué es el margen de renovación?")}</b>
            <p className="mt-1 text-muted">{t("Horas de acceso extra, aún sin pagar, para una suscripción que se renueva sola si el aviso de la tienda llega tarde (por ejemplo, durante una caída de Apple o Google). No se aplica a cobros fallidos ni a cancelaciones.")}</p>
          </div>
          <CatImg pose="cara-guino" className="hidden h-24 shrink-0 sm:block" />
        </div>
        <div className="col-span-2"><Button type="submit">{t("Guardar")}</Button></div>
      </form>
      {view}
    </Card>
  );
}

function Webhook({ creds, onSaved }: { creds: any[]; onSaved: () => void }) {
  const current = creds.find((c) => c.store === "webhook")?.label as string | undefined;
  const [url, setUrl] = useState(current ?? "");
  const [secret, setSecret] = useState<string>();
  const [run, view] = useAction();
  const save = () => run(async () => {
    const r = await api("PUT", "/v1/webhook", { url: url.trim() });
    setSecret(r.secret);
    onSaved();
    return t("Webhook guardado. Copia el secreto de firma ahora: no se vuelve a mostrar.");
  });
  return (
    <Card icon={Link2} title="Webhook" subtitle={t("Avisa a tu servidor de altas, renovaciones, cancelaciones y más.")}>
      <form className="grid grid-cols-[9rem_1fr] items-center gap-x-4 gap-y-3" onSubmit={(e) => { e.preventDefault(); if (!current) save(); }}>
        <Row label={t("URL de destino")}>
          <span className="relative block"><Link2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input placeholder="https://your-server.com/webhooks" value={url} onChange={(e) => setUrl(e.target.value)} className="pl-9" required /></span>
        </Row>
        <Row label={t("Secreto de firma")} info={t("Firma cada envío (HMAC). Solo se muestra al crearlo o cambiarlo.")}>
          {secret ? <span className="flex gap-2"><code className="min-w-0 flex-1 break-all rounded-xl border border-orange/40 bg-tint px-3 py-2 font-mono text-xs">{secret}</code><CopyBtn text={secret} /></span>
            : <span className="block rounded-xl border border-line px-3 py-2 tracking-widest text-muted">{current ? "••••••••••••••••••••••••••••" : t("Se crea al guardar la URL")}</span>}
        </Row>
        <div className="col-span-2 flex flex-wrap gap-2">
          {current ? <>
            <Button type="button" onClick={() => run(async () => { const r = await api("POST", "/v1/webhook/test"); return r.sent ? t("Prueba entregada: tu servidor respondió bien.") : t("No se pudo entregar; mira Eventos → Webhooks enviados."); })}>
              <Send className="h-4 w-4" />{t("Enviar prueba")}</Button>
            <ConfirmButton onConfirm={save} warning={t("Se crea un secreto nuevo: tu servidor rechazará las firmas hasta que lo actualices.")}>{t("Cambiar URL y secreto")}</ConfirmButton>
            <ConfirmButton warning={t("Los envíos pendientes pasarán a fallidos.")} onConfirm={() => run(async () => { await api("DELETE", "/v1/webhook"); setUrl(""); setSecret(undefined); onSaved(); return t("Webhook quitado."); })}>
              <Trash2 className="h-4 w-4" />{t("Quitar webhook")}</ConfirmButton>
          </> : <Button type="submit">{t("Guardar")}</Button>}
        </div>
      </form>
      {view}
    </Card>
  );
}

function Appearance() {
  const [on, setOn] = useState(serious());
  const flip = () => { localStorage.setItem("panel.serious", on ? "0" : "1"); setOn(!on); location.reload(); };
  const [cat, setCat] = useState(catPref());
  const pickCat = (v: string) => { localStorage.setItem("panel.cat", v); setCat(v as any); location.reload(); };
  const th = theme();
  return (
    <Card icon={Palette} title={t("Apariencia")} subtitle={t("Cómo se ve el panel de {brand}.", { brand: BRAND })}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex-1"><b>{t("Tema")}</b><p className="text-sm text-muted">{t("«Sistema» sigue el modo claro u oscuro de tu equipo. Cambiarlo recarga la página.")}</p></div>
          <div role="group" aria-label={t("Tema")} className="flex gap-1 rounded-2xl border border-line bg-inset p-1">
            {([["system", t("Sistema")], ["light", t("Claro")], ["dark", t("Oscuro")]] as const).map(([v, l]) => (
              <button key={v} aria-pressed={th === v} onClick={() => th !== v && setTheme(v)}
                className={cx("rounded-xl px-3.5 py-1.5 text-sm font-bold", th === v ? "bg-surface text-orange-text shadow-card" : "text-muted")}>{l}</button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex-1"><b>{t("Modo serio")}</b><p className="text-sm text-muted">{t("Oculta las ilustraciones y el gato para una apariencia más sobria.")}</p></div>
          <button role="switch" aria-checked={on} aria-label={t("Modo serio")} onClick={flip} className={cx("relative h-7 w-12 shrink-0 rounded-full transition", on ? "bg-orange" : "bg-track")}>
            <span className={cx("absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all", on ? "left-6" : "left-1")} />
          </button>
        </div>
        {!on && (
          <div className="flex items-center gap-4">
            <div className="flex-1"><b>{t("Gatos")}</b><p className="text-sm text-muted">{t("La mascota naranja es la marca y siempre aparece en el acceso, el lateral y la cabecera. En el resto de rincones pueden salir sus amigos: «Aleatorio» cambia de gato en cada pantalla.")}</p></div>
            <Select aria-label={t("Gato")} value={cat} onChange={(e) => pickCat(e.target.value)} className="shrink-0">
              <option value="random">{t("Aleatorio")}</option>
              {Object.entries(CATS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}
            </Select>
            <CatImg pose="programando" className="hidden h-24 sm:block" />
          </div>
        )}
      </div>
    </Card>
  );
}

function Credentials({ app, creds, onSaved }: { app: any; creds: any[]; onSaved: () => void }) {
  const [apple, setApple] = useState({ key_id: "", issuer_id: "", file: undefined as File | undefined });
  const [google, setGoogle] = useState<File>();
  const [run, view] = useAction();
  const cred = (s: string) => creds.find((c) => c.store === s);
  const Status = ({ s }: { s: string }) => cred(s)
    ? <Chip className="bg-ok-bg text-ok" ><span title={t("Actualizada {date}", { date: fmtDate(new Date(cred(s).updated_at).toISOString()) })}>● {t("Configurada")}</span></Chip>
    : <Chip className="bg-soft text-muted">{t("Sin configurar")}</Chip>;
  const FilePick = ({ id, accept, file, onPick, hint }: { id: string; accept: string; file?: File; onPick: (f?: File) => void; hint: string }) => (
    <span className="flex items-center gap-2">
      <span className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm"><FileText className="h-4 w-4 shrink-0" /><span className="truncate">{file ? `${file.name} (${(file.size / 1024).toFixed(1)} KB)` : hint}</span></span>
      <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-bold hover:bg-peach/40"><Upload className="h-4 w-4" />{file ? t("Cambiar") : t("Elegir")}</label>
      <input id={id} type="file" accept={accept} className="sr-only" onChange={(e) => onPick(e.target.files?.[0])} />
    </span>
  );
  const appleUrl = `${location.origin}/v1/apple/${app.id}/notifications`;
  return (
    <Card icon={StoreIcon} title={t("Credenciales de las tiendas")} subtitle={t("Para consultar y revisar compras en Apple y Google. Se guardan cifradas y nunca se vuelven a mostrar.")}>
      <form className="rounded-2xl border border-line p-4" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (!apple.file) throw new Error(t("Elige el archivo .p8."));
          await api("PUT", "/v1/credentials/app_store", { key_id: apple.key_id.trim(), issuer_id: apple.issuer_id.trim(), private_key: await readFile(apple.file) });
          setApple({ key_id: "", issuer_id: "", file: undefined });
          onSaved();
          return t("Clave de App Store guardada.");
        });
      }}>
        <div className="mb-3 flex items-center gap-2"><AppleLogo className="h-6 w-6" /><b className="flex-1 text-lg">Apple App Store</b><Status s="app_store" /></div>
        <div className="grid grid-cols-[9.5rem_1fr] items-center gap-x-4 gap-y-2.5">
          <Row label={t("Clave privada (.p8)")} info={t("App Store Connect → Usuarios y acceso → Integraciones → In-App Purchase.")}>
            <FilePick id="p8" accept=".p8" file={apple.file} onPick={(file) => setApple({ ...apple, file })} hint={cred("app_store") ? t("Guardada (Key ID {id})", { id: cred("app_store").label }) : t("Ningún archivo")} />
          </Row>
          <Row label="Key ID"><Input placeholder="ABC123DEFG" value={apple.key_id} onChange={(e) => setApple({ ...apple, key_id: e.target.value })} required /></Row>
          <Row label="Issuer ID"><Input placeholder="11223344-5566-7788-99aa-bbccddeeff00" value={apple.issuer_id} onChange={(e) => setApple({ ...apple, issuer_id: e.target.value })} required /></Row>
          <Row label={t("URL de avisos")} info={t("Pégala en App Store Connect como URL de App Store Server Notifications (versión 2).")}>
            <span className="flex gap-2"><code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-inset px-3 py-2 font-mono text-xs">{appleUrl}</code><CopyBtn text={appleUrl} /></span>
          </Row>
          <span /><div><Button type="submit" variant="soft">{cred("app_store") ? t("Reemplazar") : t("Guardar")}</Button></div>
        </div>
      </form>
      <form className="mt-3 rounded-2xl border border-line p-4" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (!google) throw new Error(t("Elige el JSON de la cuenta de servicio."));
          let sa: unknown;
          try { sa = JSON.parse(await readFile(google)); } catch { throw new Error(t("El archivo no es un JSON válido.")); }
          await api("PUT", "/v1/credentials/google_play", sa);
          setGoogle(undefined);
          onSaved();
          return t("Cuenta de servicio de Google Play guardada.");
        });
      }}>
        <div className="mb-3 flex items-center gap-2"><PlayLogo className="h-6 w-6" /><b className="flex-1 text-lg">Google Play</b><Status s="google_play" /></div>
        <div className="grid grid-cols-[9.5rem_1fr] items-center gap-x-4 gap-y-2.5">
          <Row label={t("Cuenta de servicio")} info={t("JSON de una cuenta de servicio con acceso a la API de Google Play Developer.")}>
            <FilePick id="sa" accept=".json" file={google} onPick={setGoogle} hint={cred("google_play") ? t("Guardada ({label})", { label: cred("google_play").label }) : t("Ningún archivo")} />
          </Row>
          <Row label={t("URL de push (Pub/Sub)")} info={t("Úsala como endpoint de la suscripción push del tema de Pub/Sub de Google Play. En Play Console activa también las notificaciones de productos de compra única. Lleva un token: no la publiques.")}>
            {app.google_push_path
              ? <span className="flex gap-2"><span className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-line bg-inset px-3 py-2"><Code2 className="h-4 w-4 shrink-0" /><code className="break-all font-mono text-xs">{location.origin + app.google_push_path}</code></span><CopyBtn text={location.origin + app.google_push_path} /></span>
              : <span className="text-sm text-muted">{t("Aparece al guardar la cuenta de servicio.")}</span>}
          </Row>
          <span /><div><Button type="submit" variant="soft">{cred("google_play") ? t("Reemplazar") : t("Guardar")}</Button></div>
        </div>
      </form>
      {view}
    </Card>
  );
}

function Keys() {
  const [old, setOld] = useState("");
  const [fresh, setFresh] = useState<{ kind: string; key: string }>();
  const [run, view] = useAction();
  const create = (kind: "pk" | "sk") => run(async () => {
    setFresh({ kind, key: (await api("POST", "/v1/keys", { kind })).key });
    return kind === "pk" ? t("Clave pública creada.") : t("Clave secreta creada.");
  });
  return (
    <Card icon={KeyRound} title={t("Claves de API")} subtitle={t("Para conectar {brand} con tu app (pk_) y tu servidor (sk_).", { brand: BRAND })}>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => create("pk")}><Plus className="h-4 w-4" />{t("Generar clave pública (pk_)")}</Button>
        <Button variant="soft" onClick={() => create("sk")}><Plus className="h-4 w-4" />{t("Generar clave secreta (sk_)")}</Button>
      </div>
      {fresh && (
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-tint p-4">
          <div className="min-w-0 flex-1">
            <b className="flex items-center gap-1.5"><Sparkles className="h-4 w-4 text-orange" />{fresh.kind === "pk" ? t("Nueva clave pública (solo se muestra una vez)") : t("Nueva clave secreta (solo se muestra una vez)")}</b>
            <p className="text-sm text-muted">{t("Guárdala en un lugar seguro: no se puede volver a mostrar.")}</p>
            <span className="mt-2 flex gap-2"><code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs">{fresh.key}</code><CopyBtn text={fresh.key} /></span>
          </div>
          <CatImg pose="cara-gafas" className="hidden h-24 shrink-0 sm:block" />
        </div>
      )}
      <p className="mt-3 text-xs text-muted">{t("Para rotar: crea la nueva, despliégala y después revoca la antigua. La clave con la que has entrado no se puede revocar desde aquí.")}</p>
      <form className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3" onSubmit={(e) => e.preventDefault()}>
        <b className="flex items-center gap-1 text-sm">{t("Revocar clave")}</b>
        <Input type="password" autoComplete="off" placeholder={t("Pega aquí la clave (pk_ o sk_) que quieres revocar")} value={old} onChange={(e) => setOld(e.target.value)} className="min-w-64 flex-1" />
        <ConfirmButton warning={t("Cualquier servidor o app que use esa clave dejará de funcionar.")}
          onConfirm={() => run(async () => { if (!old.trim()) throw new Error(t("Pega la clave a revocar.")); await api("DELETE", "/v1/keys", { key: old.trim() }); setOld(""); return t("Clave revocada."); })}>
          <Trash2 className="h-4 w-4" />{t("Revocar clave")}
        </ConfirmButton>
      </form>
      {view}
    </Card>
  );
}
