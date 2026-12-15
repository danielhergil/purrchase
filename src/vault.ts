// Encrypts store credentials at rest. AES-256-GCM via crypto.subtle (Workers and Node).
// AAD binds each ciphertext to its row, so a ciphertext copied to another app's row does not decrypt.
// ponytail: one operator key (CREDENTIALS_KEY) with key_version; per-tenant envelope keys and KMS come in phase 2.5.
import { Buffer } from "node:buffer";

export const KEY_VERSION = 1;

export type Vault = {
  encrypt(plain: string, aad: string): Promise<{ iv: string; ciphertext: string; key_version: number }>;
  decrypt(row: { iv: string; ciphertext: string; key_version: number }, aad: string): Promise<string>;
};

const b64 = (u: Uint8Array | ArrayBuffer) => Buffer.from(u instanceof ArrayBuffer ? new Uint8Array(u) : u).toString("base64url");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const enc = new TextEncoder();

/** null when the key is missing or not 32 bytes: callers must refuse, never fall back to plaintext. */
export async function createVault(keyB64url: string | undefined): Promise<Vault | null> {
  const raw = keyB64url ? unb64(keyB64url) : null;
  if (!raw || raw.length !== 32) return null;
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return {
    async encrypt(plain, aad) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(plain));
      return { iv: b64(iv), ciphertext: b64(ct), key_version: KEY_VERSION };
    },
    async decrypt(row, aad) {
      if (row.key_version !== KEY_VERSION) throw new Error(`unknown credentials key_version ${row.key_version}`);
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(row.iv), additionalData: enc.encode(aad) }, key, unb64(row.ciphertext));
      return new TextDecoder().decode(pt);
    },
  };
}
