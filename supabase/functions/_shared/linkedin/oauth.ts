// supabase/functions/_shared/linkedin/oauth.ts
//
// Signing a thought leadership person's LinkedIn in, with the LinkedAI
// developer app the old hub used (owner's decision, 2 Dec 2026: the same app,
// not a new one). LinkedIn's documented 3-legged OAuth 2.0 flow
// (https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow):
// an authorization code with a state, exchanged with the app's secret; the
// member read from OpenID Connect userinfo
// (https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2).
// LinkedIn documents PKCE only for its separately enabled native flow, so the
// state is the proof here, single use and short lived (connect.ts).
//
// The scopes are exactly the hub's: LinkedIn invalidates a member's earlier
// tokens for an app when a different scope set is asked for.
//
// No answer, log line or error text carries a token or the app's secret.

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const AUTHORIZE_URL = "https://www.linkedin.com/oauth/v2/authorization";
export const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
export const USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
export const SCOPES = ["openid", "profile", "email", "w_member_social"];
/** The scope that lets the app post as the member. */
export const POSTING_SCOPE = "w_member_social";

export interface LinkedInConfig { clientId: string; clientSecret: string }

/** The LinkedAI app's credentials from the function secrets, by name; null until both are set. */
export function linkedinConfig(env: (k: string) => string | undefined): LinkedInConfig | null {
  const clientId = String(env("LINKEDIN_CLIENT_ID") ?? "").trim();
  const clientSecret = String(env("LINKEDIN_CLIENT_SECRET") ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Where LinkedIn sends the browser back: the linkedin-auth function. Add exactly this to the app's Authorized redirect URLs. */
export function callbackUrl(supabaseUrl: string): string {
  return `${String(supabaseUrl).replace(/\/+$/, "")}/functions/v1/linkedin-auth`;
}

const b64url = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A hard-to-guess state value (32 random bytes). */
export function newState(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function authorizeUrl(a: { clientId: string; redirectUri: string; state: string }): string {
  const u = new URL(AUTHORIZE_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", a.clientId);
  u.searchParams.set("redirect_uri", a.redirectUri);
  u.searchParams.set("state", a.state);
  u.searchParams.set("scope", SCOPES.join(" "));
  return u.toString();
}

/** Every secret out of a piece of text. */
export function redact(text: string, secrets: Array<string | null | undefined>): string {
  let out = String(text ?? "");
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join("[redacted]");
  return out.replace(/\bAQ[\w-]{20,}/g, "[redacted]");
}

export interface Grant { accessToken: string; expiresIn: number; scope: string }

/** The code for a member access token, at LinkedIn's token endpoint. */
export async function exchangeCode(c: LinkedInConfig, a: { code: string; redirectUri: string }, f: Fetch = fetch): Promise<Grant> {
  const res = await f(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: a.code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: a.redirectUri }).toString(),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`LinkedIn's token endpoint answered ${res.status}: ${redact(text, [c.clientSecret, a.code]).slice(0, 200)}`);
  let body: { access_token?: unknown; expires_in?: unknown; scope?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("LinkedIn's token endpoint answered without JSON.");
  }
  if (typeof body.access_token !== "string" || !body.access_token) throw new Error("LinkedIn's token endpoint answered without an access token.");
  const expiresIn = Number(body.expires_in);
  return { accessToken: body.access_token, expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 0, scope: String(body.scope ?? "") };
}

/** Whether a granted scope list (LinkedIn writes it with commas or spaces) includes posting. */
export function grantsPosting(scope: string): boolean {
  return String(scope ?? "").split(/[\s,]+/).includes(POSTING_SCOPE);
}

export interface Member { id: string; urn: string; name: string; givenName: string; familyName: string }

/** Who signed in: OpenID Connect userinfo. The person URN is what posts are written as. */
export async function memberOf(accessToken: string, f: Fetch = fetch): Promise<Member> {
  const res = await f(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  const text = await res.text();
  if (!res.ok) throw new Error(`LinkedIn's userinfo answered ${res.status}: ${redact(text, [accessToken]).slice(0, 200)}`);
  const b = JSON.parse(text) as { sub?: unknown; name?: unknown; given_name?: unknown; family_name?: unknown };
  const id = String(b.sub ?? "").trim();
  if (!/^[\w-]+$/.test(id)) throw new Error("LinkedIn's userinfo answered without a member id.");
  return { id, urn: `urn:li:person:${id}`, name: String(b.name ?? "").trim(), givenName: String(b.given_name ?? "").trim(), familyName: String(b.family_name ?? "").trim() };
}

/** Words of a name or a profile address, lower case, without accents. */
function words(text: string | null | undefined): string[] {
  return String(text ?? "")
    .normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
}

/**
 * Whether the member who signed in is the person. LinkedIn's sign-in scopes
 * give the member's name but not their profile address, so the name is what
 * can be checked: the member's first and last names must both be in the
 * person's name or profile address (linkedin.com/in/dana-levi-4a1b2c), or the
 * address must be the names run together or the first initial and last name
 * (omerkatz, okatz).
 */
export function nameMatches(person: { full_name?: string | null; linkedin_slug?: string | null }, member: Pick<Member, "name" | "givenName" | "familyName">): boolean {
  const given = words(member.givenName);
  const family = words(member.familyName);
  const all = given.length || family.length ? [...given, ...family] : words(member.name);
  // QA 8 Dec 2026, B8-06: a one-word name (no family name) would pass for anyone who has that word; it proves nothing.
  if (all.length < 2) return false;
  const first = all[0], last = all[all.length - 1];
  const known = new Set([...words(person.full_name), ...words(person.linkedin_slug)]);
  if (known.has(first) && known.has(last)) return true;
  const slug = words(person.linkedin_slug).join("");
  if (!slug) return false;
  return slug.startsWith(all.join("")) || slug.startsWith(first + last) || slug.startsWith(first[0] + last);
}
