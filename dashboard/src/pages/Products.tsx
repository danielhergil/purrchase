import { useState } from "react";
import { CheckCircle2, Layers, Pencil, PlusSquare, Trash2, X } from "lucide-react";
import { api, seg } from "../api.ts";
import { locale, t } from "../i18n.ts";
import { StoreLogo } from "../logos.tsx";
import { Button, Card, CatImg, Chip, ConfirmButton, Err, Notice, PageHeader, serious, Store, useLoad } from "../ui.tsx";

// Entitlement chips: a fixed tone per name, so "pro" looks the same on every row.
const TONES = ["bg-peach text-orange-text", "bg-violet-soft text-violet-ink", "bg-info-bg text-indigo", "bg-rose-soft text-rose-ink"];
const tone = (s: string) => TONES[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];

export function Products() {
  const app = useLoad(() => api("GET", "/v1/app"));
  const subs = useLoad(() => api("GET", "/v1/metrics/subscriptions"));
  const [form, setForm] = useState({ store: "app_store", product: "", entitlements: [] as string[], draft: "" });
  const [error, setError] = useState<unknown>();
  const [ok, setOk] = useState<string>();
  const save = async (store: string, product: string, entitlements: string[]) => {
    setError(undefined); setOk(undefined);
    try {
      await api("PUT", `/v1/products/${seg(store)}/${seg(product)}`, { entitlements });
      app.reload();
      setOk(entitlements.length ? t("Guardado: {product} da {ents}.", { product, ents: entitlements.join(", ") }) : t("Quitado: {product} ya no da ningún acceso.", { product }));
    } catch (e) { setError(e); }
  };
  // Rows are one per (product, entitlement); group them back.
  const grouped = new Map<string, { store: string; product_id: string; entitlements: string[] }>();
  for (const p of (app.data?.products ?? []) as { store: string; product_id: string; entitlement: string }[]) {
    const k = `${p.store}|${p.product_id}`;
    if (!grouped.has(k)) grouped.set(k, { store: p.store, product_id: p.product_id, entitlements: [] });
    grouped.get(k)!.entitlements.push(p.entitlement);
  }
  const using = (store: string, product: string) => (subs.data?.rows ?? []).filter((r: any) => r.store === store && r.product === product && r.active).length;
  // Typing a comma or pressing Enter turns the text into chips.
  const take = (text: string, done: boolean) => {
    const parts = text.split(",");
    const rest = done ? "" : parts.pop()!;
    const add = parts.map((x) => x.trim()).filter((x) => x && !form.entitlements.includes(x));
    setForm({ ...form, entitlements: [...new Set([...form.entitlements, ...add])], draft: rest });
  };
  return (
    <>
      <PageHeader title={t("Productos")} subtitle={t("Configura qué accesos concede cada producto de cada tienda.")} />
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card icon={Layers} title={t("Asociaciones de productos")} subtitle={t("El cambio se aplica en la siguiente consulta de cada cliente.")}>
          <Err error={app.error} />
          {grouped.size === 0 ? <p className="py-6 text-center text-sm text-muted">{t("Aún no hay productos. Añade el primero a la derecha.")}</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-inset text-left"><tr><th className="rounded-l-xl px-4 py-3 font-extrabold">{t("Tienda")}</th><th className="px-3 font-extrabold">{t("ID del producto")}</th><th className="px-3 font-extrabold">{t("Accesos")}</th><th className="rounded-r-xl px-3 font-extrabold">{t("En uso / acciones")}</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {[...grouped.values()].map((p) => {
                    const n = using(p.store, p.product_id);
                    return (
                      <tr key={p.store + p.product_id}>
                        <td className="px-4 py-3 font-extrabold"><Store store={p.store} /></td>
                        <td className="break-all px-3">{p.product_id}</td>
                        <td className="px-3"><span className="flex flex-wrap gap-1">{p.entitlements.map((e) => <Chip key={e} className={tone(e)}>{e}</Chip>)}</span></td>
                        <td className="px-3">
                          <span className="flex flex-wrap items-center gap-2">
                            <Chip className={n ? "bg-ok-bg text-ok" : "bg-soft text-muted"}>● {t("{n} con acceso", { n })}</Chip>
                            <button aria-label={t("Editar {id}", { id: p.product_id })} onClick={() => setForm({ store: p.store, product: p.product_id, entitlements: p.entitlements, draft: "" })}
                              className="grid h-9 w-9 place-items-center rounded-xl border border-line hover:bg-peach/40"><Pencil className="h-4 w-4" /></button>
                            <ConfirmButton warning={t("Quien tenga este producto perderá esos accesos en su próxima consulta.")} onConfirm={() => save(p.store, p.product_id, [])}>
                              <Trash2 className="h-4 w-4" />{t("Quitar")}
                            </ConfirmButton>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card icon={PlusSquare} title={t("Añadir o cambiar")} subtitle={t("Crea una asociación o cambia la de un producto que ya existe.")} className="flex flex-col">
          <form className="flex flex-col gap-2 text-sm" onSubmit={(e) => {
            e.preventDefault();
            const ents = [...new Set([...form.entitlements, ...form.draft.split(",").map((x) => x.trim()).filter(Boolean)])];
            if (!ents.length) return setError(new Error(t("Añade al menos un acceso.")));
            save(form.store, form.product.trim(), ents);
          }}>
            <label htmlFor="pstore" className="font-extrabold">{t("Tienda")}</label>
            <span className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
              <StoreLogo store={form.store} className="h-5 w-5" />
              <select id="pstore" value={form.store} onChange={(e) => setForm({ ...form, store: e.target.value })} className="flex-1 cursor-pointer bg-transparent text-base font-semibold outline-none">
                <option value="app_store">App Store</option><option value="google_play">Google Play</option>
              </select>
            </span>
            <label htmlFor="pid" className="mt-2 font-extrabold">{t("ID del producto")}</label>
            <input id="pid" required value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} placeholder="com.tuapp.pro.mensual"
              className="rounded-xl border border-line px-3 py-2.5 text-base outline-none focus:border-orange" />
            <label htmlFor="pent" className="mt-2 font-extrabold">{t("Accesos")}</label>
            <span className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line px-2 py-2 focus-within:border-orange">
              {form.entitlements.map((e) => (
                <Chip key={e} className={tone(e)}>{e}<button type="button" aria-label={t("Quitar {name}", { name: e })} onClick={() => setForm({ ...form, entitlements: form.entitlements.filter((x) => x !== e) })}><X className="h-3 w-3" /></button></Chip>
              ))}
              <input id="pent" value={form.draft} placeholder={t("Añade un acceso y pulsa Intro")}
                onChange={(e) => take(e.target.value, false)}
                onKeyDown={(e) => { if (e.key === "Enter" && form.draft.trim()) { e.preventDefault(); take(form.draft, true); } }}
                className="min-w-32 flex-1 bg-transparent px-1 text-base outline-none" />
            </span>
            <div className="mt-2"><Notice>{t("Guardar sustituye todos los accesos de ese producto por los de esta lista. Pagos únicos: asocia solo productos no consumibles (dan acceso para siempre).")}</Notice></div>
            <Button type="submit" className="mt-2 py-3 text-base"><CheckCircle2 className="h-5 w-5" />{t("Guardar")}</Button>
          </form>
          <div className="mt-3 flex flex-col gap-2"><Err error={error} />{ok && <Notice tone="ok" onClose={() => setOk(undefined)}>{ok}</Notice>}</div>
          <div className="relative mt-auto flex h-40 items-end justify-center">
            {!serious() && <img src="/panel/nube.svg" alt="" className="cloud absolute bottom-0 w-full" />}
            <CatImg pose="durmiendo" className="relative h-28" />
          </div>
        </Card>
      </div>
    </>
  );
}
