import { writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

// Cloudflare static assets read security headers from <assets dir>/_headers. Same values as PANEL_HEADERS in src/node.ts.
const HEADERS = `/panel/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
`;

export default defineConfig({
  base: "/panel/",
  plugins: [react(), tailwind(), { name: "cf-headers", closeBundle: () => writeFileSync("dist/_headers", HEADERS) }],
  build: {
    chunkSizeWarningLimit: 700, outDir: "dist/panel", emptyOutDir: true, modulePreload: { polyfill: false } },
  // `npm run dev` here + `wrangler dev` (8787) at the repo root.
  server: { proxy: { "/v1": "http://127.0.0.1:8787" } },
});
