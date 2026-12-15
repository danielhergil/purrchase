import { locale } from "./i18n.ts";
// Same-origin API calls with an app's secret key. Keys live in sessionStorage only (gone when the tab closes).
// One sk_ per app, as on the server: the panel holds several and calls with the active one ("all" = every app).
// ponytail: no accounts yet; a login that owns many apps is the hosted-cloud step.
export type SavedApp = { id: string; name: string; sk: string };
const KEYS = "panel.keys", ACTIVE = "panel.active";

export const apps = (): SavedApp[] => {
  const old = sessionStorage.getItem("panel.sk"); // tabs opened before multi-app: kept until /v1/app names it
  let l: SavedApp[] = [];
  try {
    l = JSON.parse(sessionStorage.getItem(KEYS) ?? "[]");
  } catch { /* corrupt: start over */ }
  return old && !l.some((a) => a.sk === old) ? [...l, { id: "", name: "…", sk: old }] : l;
};
const save = (l: SavedApp[]) => {
  sessionStorage.setItem(KEYS, JSON.stringify(l));
  sessionStorage.removeItem("panel.sk");
};
export const isAll = () => sessionStorage.getItem(ACTIVE) === "all" && apps().length > 1;
export const active = () => {
  const l = apps(), id = sessionStorage.getItem(ACTIVE);
  return l.find((a) => a.id === id) ?? l[0];
};
export const getKey = () => active()?.sk ?? null;

/** Checks a key with GET /v1/app and adds (or refreshes) it. */
export async function addApp(sk: string) {
  const r = await api<{ app: { id: string; name: string } }>("GET", "/v1/app", undefined, sk);
  save([...apps().filter((a) => a.id !== r.app.id && a.sk !== sk), { id: r.app.id, name: r.app.name, sk }]);
  return r.app;
}
export const switchTo = (id: string, hash?: string) => {
  sessionStorage.setItem(ACTIVE, id);
  if (hash !== undefined) location.hash = hash;
  location.reload();
};
/** Drops one app (the active one by default); back to login when none are left. */
export const removeApp = (sk = getKey()) => {
  const rest = apps().filter((a) => a.sk !== sk);
  const gone = apps().find((a) => a.sk === sk);
  save(rest);
  if (!rest.length) return logout();
  // Only leave the current view if it was the removed app ("Todas" stays "Todas").
  if (gone && sessionStorage.getItem(ACTIVE) !== "all" && (sessionStorage.getItem(ACTIVE) === gone.id || !sessionStorage.getItem(ACTIVE))) {
    sessionStorage.removeItem(ACTIVE);
    location.hash = "";
  }
  location.reload();
};
export const logout = () => {
  for (const k of [KEYS, ACTIVE, "panel.sk"]) sessionStorage.removeItem(k);
  location.hash = "";
  location.reload();
};

/** Path segments must be built with seg() so a user id like "../x" can't change the route. */
export const seg = encodeURIComponent;

export async function api<T = any>(method: string, path: string, body?: unknown, key = getKey()): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  // A revoked key drops only its own app.
  if (r.status === 401 && key && apps().some((a) => a.sk === key)) removeApp(key);
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as T;
}

export const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "—");
export const fmtMoney = (amount: number, currency: string) => {
  try {
    return amount.toLocaleString(locale, { style: "currency", currency });
  } catch {
    return `${amount} ${currency}`;
  }
};
