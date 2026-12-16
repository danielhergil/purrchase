// Warns when a doc changes without its translation. Usage: node scripts/check-docs-sync.mjs <base-ref>   (warning only, never fails)
import { execFileSync } from "node:child_process";

const PAIRS = [
  ["README.md", "README.es.md"],
  ["docs/README.md", "docs/README.es.md"],
  ["docs/roadmap.md", "docs/hoja-de-ruta.md"],
  ["docs/en/getting-started.md", "docs/empezar.md"],
  ["docs/en/connect-ios.md", "docs/recetas/conectar-ios.md"],
  ["docs/en/connect-android.md", "docs/recetas/conectar-android.md"],
  ["docs/en/AGENTS.md", "docs/AGENTS.md"],
  ["docs/en/architecture.md", "docs/arquitectura.md"],
  ["docs/en/api.md", "docs/api.md"],
  ["docs/en/data-model.md", "docs/servidor/modelo-de-datos.md"],
  ["docs/en/apple.md", "docs/servidor/apple.md"],
  ["docs/en/google.md", "docs/servidor/google.md"],
  ["docs/en/webhooks.md", "docs/webhooks.md"],
  ["docs/en/security.md", "docs/servidor/seguridad.md"],
  ["docs/en/migrating-from-revenuecat.md", "docs/migrar-desde-revenuecat.md"],
  ["docs/en/limitations.md", "docs/limitaciones.md"],
];
const base = process.argv[2] || "origin/main";
const changed = new Set(execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { encoding: "utf8" }).split("\n").filter(Boolean));
let n = 0;
for (const [a, b] of PAIRS) {
  if (changed.has(a) !== changed.has(b)) {
    n++;
    console.log(`::warning file=${changed.has(a) ? a : b}::Changed without its translation: update ${changed.has(a) ? b : a} too, or say in the PR which one is pending.`);
  }
}
console.log(n ? `${n} guide(s) out of sync.` : "Translations in sync.");
