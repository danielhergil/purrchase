// Every Spanish string passed to t() in the panel needs an English entry in dashboard/src/en.ts (else English users see Spanish).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const src = new URL("../dashboard/src/", import.meta.url);
const files = (d: URL): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(new URL(`${e.name}/`, d)) : e.name.endsWith(".tsx") || e.name.endsWith(".ts") ? [join(fileURLToPath(d), e.name)] : []));
const unq = (s: string) => JSON.parse(`"${s}"`) as string;
const dict = new Set([...readFileSync(new URL("en.ts", src), "utf8").matchAll(/^\s+"((?:[^"\\]|\\.)*)":/gm)].map((m) => unq(m[1])));

test("every t(\"…\") key has an English entry", () => {
  const missing = new Set<string>();
  for (const f of files(src)) {
    if (f.endsWith("en.ts") || f.endsWith("i18n.ts")) continue;
    for (const m of readFileSync(f, "utf8").matchAll(/\bt\("((?:[^"\\]|\\.)*)"/g)) if (!dict.has(unq(m[1]))) missing.add(m[1]);
  }
  assert.deepEqual([...missing], []);
});
