// supabase/functions/_shared/linkedin/tokenBox.ts
//
// A person's LinkedIn access token, sealed before it is written to the
// database and opened only by the server when it posts (3 Dec 2026). It used
// to go to Vault, but Lovable Cloud does not let its agent run migrations
// that touch Vault, so the posting tables were never created.
//
// The seal is AES-GCM with a key derived (HKDF, SHA-256) from the LinkedIn
// app's client secret, which the server already needs to post at all, so no
// new secret is involved. Each sealed token is bound to its person: a sealed
// token copied onto another person's row does not open. If the client secret
// changes, old tokens stop opening and the person connects again, as they
// must every 60 days anyway.

const VERSION = "v1";
const SALT = "socialytics thought leadership linkedin token";
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function keyFor(clientSecret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(clientSecret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(SALT), info: enc.encode(VERSION) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** The token sealed for this person: "v1:<iv>:<ciphertext>", both base64. */
export async function sealToken(clientSecret: string, personId: string, token: string): Promise<string> {
  if (!clientSecret || !personId || !token.trim()) throw new Error("There is no LinkedIn sign-in to keep.");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(personId) }, await keyFor(clientSecret), enc.encode(token));
  return `${VERSION}:${b64(iv)}:${b64(new Uint8Array(sealed))}`;
}

/** The token, or null when it was sealed for someone else, with another key, or is damaged. */
export async function openToken(clientSecret: string, personId: string, sealed: string | null | undefined): Promise<string | null> {
  const parts = String(sealed ?? "").split(":");
  if (parts.length !== 3 || parts[0] !== VERSION || !clientSecret || !personId) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(parts[1]), additionalData: enc.encode(personId) }, await keyFor(clientSecret), unb64(parts[2]));
    return dec.decode(plain) || null;
  } catch {
    return null;
  }
}
