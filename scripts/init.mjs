// First-run setup for self-hosting: writes .env with fresh secrets (never overwrites an existing one).
//   node scripts/init.mjs
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

if (existsSync(".env")) { console.log(".env already exists: nothing changed."); process.exit(0); }
const secret = () => randomBytes(32).toString("base64url");
writeFileSync(".env", `# Purrchase server. Keep this file private and back it up: without CREDENTIALS_KEY the stored store credentials cannot be decrypted.
ADMIN_TOKEN=${secret()}
CREDENTIALS_KEY=${secret()}
`, { mode: 0o600 });
console.log(".env created (ADMIN_TOKEN and CREDENTIALS_KEY). Back it up and keep it out of git.");
