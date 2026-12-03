// @vitest-environment node
// Connecting a thought leadership person's LinkedIn (the LinkedAI developer
// app): the sign-in link and its state, the callback's code exchange (fetch
// is a double: no request ever reaches LinkedIn), the name check that refuses
// another member's account, the token kept only sealed (tokenBox.ts), and disconnecting.
import { describe, expect, it } from "vitest";
import { memDb } from "./memDb.ts";
import {
  authorizeUrl, AUTHORIZE_URL, callbackUrl, exchangeCode, linkedinConfig, memberOf, nameMatches, SCOPES, TOKEN_URL, USERINFO_URL,
} from "../../functions/_shared/linkedin/oauth.ts";
import { openToken, sealToken } from "../../functions/_shared/linkedin/tokenBox.ts";
import { accessFor, connectionStatus, disconnect, finishConnect, PENDING_TTL_MS, returnUrl, startConnect } from "../../functions/_shared/linkedin/connect.ts";

const NOW = new Date("2026-12-02T10:00:00.000Z");
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1), P_DANA = u(20), P_OMER = u(21), STAFF = u(11);
const CONFIG = { clientId: "client-id-123", clientSecret: "client-secret-abcdefgh" };
const TOKEN = "AQV-member-access-token-0123456789";
const REDIRECT = "https://rwouwxqggjjacbpbhqsn.supabase.co/functions/v1/linkedin-auth";

type Row = Record<string, unknown>;
type Call = { url: string; init?: RequestInit };

/** A world with Dana and Omer. */
function world(extra: Record<string, Row[]> = {}) {
  const m = memDb({
    clients: [{ id: A, name: "Acme", thought_leadership_enabled: true }],
    tl_people: [
      { id: P_DANA, client_id: A, full_name: "Dana Levi", linkedin_slug: "dana-levi-4a1b2c", archived_at: null, user_id: null },
      { id: P_OMER, client_id: A, full_name: "Omer Katz", linkedin_slug: "omerkatz", archived_at: null, user_id: null },
    ],
    tl_linkedin_pending: [],
    tl_linkedin_connections: [],
    tl_linkedin_posts: [],
    ...extra,
  }, { now: () => NOW });
  /** The sealed tokens kept, by person. */
  const sealed = () => new Map(m.rows("tl_linkedin_connections").filter((r) => r.token_sealed).map((r) => [String(r.person_id), String(r.token_sealed)]));
  return { ...m, sealed };
}

/** LinkedIn as a double: the token endpoint and userinfo answer as documented; every call is kept. */
function linkedin(o: { member?: Row; scope?: string; tokenStatus?: number } = {}) {
  const calls: Call[] = [];
  const f = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url === TOKEN_URL) {
      if (o.tokenStatus && o.tokenStatus !== 200) return new Response(JSON.stringify({ error: "invalid_request", error_description: `bad code for ${CONFIG.clientSecret}` }), { status: o.tokenStatus });
      return new Response(JSON.stringify({ access_token: TOKEN, expires_in: 5_184_000, scope: o.scope ?? "email,openid,profile,w_member_social" }), { status: 200 });
    }
    if (url === USERINFO_URL) {
      return new Response(JSON.stringify(o.member ?? { sub: "782bbtaQ", name: "Dana Levi", given_name: "Dana", family_name: "Levi", email: "dana@acme.com" }), { status: 200 });
    }
    throw new Error(`unexpected request to ${url}`);
  };
  return { f, calls };
}

async function started(m: ReturnType<typeof world>, personId = P_DANA) {
  const url = await startConnect(m.db, CONFIG, { personId, clientId: A, userId: STAFF, redirectUri: REDIRECT, returnOrigin: "https://socialytics.moburst.ai", now: NOW });
  return { url, state: new URL(url).searchParams.get("state")! };
}

describe("the LinkedIn app's settings", () => {
  it("are the two function secrets by name, and nothing until both are set", () => {
    const env = (vals: Row) => (k: string) => vals[k] as string | undefined;
    expect(linkedinConfig(env({}))).toBeNull();
    expect(linkedinConfig(env({ LINKEDIN_CLIENT_ID: "id" }))).toBeNull();
    expect(linkedinConfig(env({ LINKEDIN_CLIENT_ID: " id ", LINKEDIN_CLIENT_SECRET: "secret " }))).toEqual({ clientId: "id", clientSecret: "secret" });
  });

  it("send LinkedIn back to one stable function address", () => {
    expect(callbackUrl("https://rwouwxqggjjacbpbhqsn.supabase.co")).toBe(REDIRECT);
    expect(callbackUrl("https://rwouwxqggjjacbpbhqsn.supabase.co/")).toBe(REDIRECT);
  });
});

describe("the sign-in link", () => {
  it("asks LinkedIn for the LinkedAI app's own scopes, with a hard-to-guess state", () => {
    const url = new URL(authorizeUrl({ clientId: CONFIG.clientId, redirectUri: REDIRECT, state: "s".repeat(32) }));
    expect(`${url.origin}${url.pathname}`).toBe(AUTHORIZE_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code", client_id: CONFIG.clientId, redirect_uri: REDIRECT, state: "s".repeat(32), scope: "openid profile email w_member_social",
    });
    // The same scopes the old hub asked for: a different set would invalidate the tokens LinkedAI users already hold.
    expect(SCOPES).toEqual(["openid", "profile", "email", "w_member_social"]);
    expect(url.toString()).not.toContain(CONFIG.clientSecret);
  });

  it("keeps a new single-use state for the person, and a fresh one each time", async () => {
    const m = world();
    const a = await started(m);
    const b = await started(m);
    expect(a.state).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    expect(a.state).not.toBe(b.state);
    expect(m.rows("tl_linkedin_pending")).toEqual(expect.arrayContaining([
      expect.objectContaining({ state: a.state, person_id: P_DANA, client_id: A, user_id: STAFF, return_origin: "https://socialytics.moburst.ai", started_at: NOW.toISOString() }),
    ]));
  });

  it("returns to the app address it started from only when that is the app's own", async () => {
    const m = world();
    await startConnect(m.db, CONFIG, { personId: P_DANA, clientId: A, userId: STAFF, redirectUri: REDIRECT, returnOrigin: "https://evil.example", now: NOW });
    expect(m.rows("tl_linkedin_pending")[0].return_origin).toBe("https://socialytics.moburst.com");
  });
});

describe("the callback", () => {
  it("exchanges the code once at LinkedIn's token endpoint with the app's secret, form-encoded", async () => {
    const { f, calls } = linkedin();
    const grant = await exchangeCode(CONFIG, { code: "the-code", redirectUri: REDIRECT }, f);
    expect(grant).toEqual({ accessToken: TOKEN, expiresIn: 5_184_000, scope: "email,openid,profile,w_member_social" });
    expect(calls).toHaveLength(1);
    expect(calls[0].init?.method).toBe("POST");
    expect(new Headers(calls[0].init?.headers).get("Content-Type")).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(String(calls[0].init?.body)))).toEqual({
      grant_type: "authorization_code", code: "the-code", client_id: CONFIG.clientId, client_secret: CONFIG.clientSecret, redirect_uri: REDIRECT,
    });
  });

  it("never carries the app's secret in an error", async () => {
    const { f } = linkedin({ tokenStatus: 400 });
    const e = await exchangeCode(CONFIG, { code: "the-code", redirectUri: REDIRECT }, f).catch((x) => x as Error);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).not.toContain(CONFIG.clientSecret);
  });

  it("reads the member through OpenID userinfo with the new token", async () => {
    const { f, calls } = linkedin();
    expect(await memberOf(TOKEN, f)).toEqual({ id: "782bbtaQ", urn: "urn:li:person:782bbtaQ", name: "Dana Levi", givenName: "Dana", familyName: "Levi" });
    expect(new Headers(calls[0].init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("connects the person: the row keeps who, until when, and the token only sealed", async () => {
    const m = world();
    const { state } = await started(m);
    const { f } = linkedin();
    const out = await finishConnect(m.db, CONFIG, { code: "the-code", state, error: null, redirectUri: REDIRECT }, NOW, f);
    expect(out).toEqual({ outcome: "connected", personId: P_DANA, clientId: A, returnOrigin: "https://socialytics.moburst.ai" });
    expect(await openToken(CONFIG.clientSecret, P_DANA, m.sealed().get(P_DANA))).toBe(TOKEN);
    const row = m.rows("tl_linkedin_connections").find((r) => r.person_id === P_DANA)!;
    expect(row).toMatchObject({
      person_id: P_DANA, client_id: A, member_urn: "urn:li:person:782bbtaQ", member_name: "Dana Levi", connected_by: STAFF,
      connected_at: NOW.toISOString(), expires_at: new Date(NOW.getTime() + 5_184_000_000).toISOString(), refused_reason: null,
    });
    expect(JSON.stringify(m.tables)).not.toContain(TOKEN);
    // The state is spent.
    expect(m.rows("tl_linkedin_pending")).toHaveLength(0);
    const again = await finishConnect(m.db, CONFIG, { code: "the-code", state, error: null, redirectUri: REDIRECT }, NOW, f);
    expect(again.outcome).toBe("bad_state");
  });

  it("refuses quietly a member whose name is not the person's, keeping no token", async () => {
    const m = world();
    const { state } = await started(m);
    const { f } = linkedin({ member: { sub: "zz9", name: "Gil Bar", given_name: "Gil", family_name: "Bar" } });
    const out = await finishConnect(m.db, CONFIG, { code: "c", state, error: null, redirectUri: REDIRECT }, NOW, f);
    expect(out).toMatchObject({ outcome: "wrong_account", personId: P_DANA, clientId: A });
    expect(m.sealed().size).toBe(0);
    const row = m.rows("tl_linkedin_connections").find((r) => r.person_id === P_DANA)!;
    expect(row).toMatchObject({ member_urn: null, refused_reason: "wrong_account", refused_at: NOW.toISOString() });
  });

  it("refuses a sign-in that did not grant posting", async () => {
    const m = world();
    const { state } = await started(m);
    const { f } = linkedin({ scope: "email,openid,profile" });
    expect((await finishConnect(m.db, CONFIG, { code: "c", state, error: null, redirectUri: REDIRECT }, NOW, f)).outcome).toBe("no_posting");
    expect(m.sealed().size).toBe(0);
  });

  it("refuses an unknown state, an expired one, and a cancelled sign-in without calling LinkedIn", async () => {
    const m = world();
    const { f, calls } = linkedin();
    expect((await finishConnect(m.db, CONFIG, { code: "c", state: "nope", error: null, redirectUri: REDIRECT }, NOW, f)).outcome).toBe("bad_state");
    const { state } = await started(m);
    const late = new Date(NOW.getTime() + PENDING_TTL_MS + 1);
    expect((await finishConnect(m.db, CONFIG, { code: "c", state, error: null, redirectUri: REDIRECT }, late, f)).outcome).toBe("expired");
    const { state: s2 } = await started(m);
    expect((await finishConnect(m.db, CONFIG, { code: null, state: s2, error: "user_cancelled_authorize", redirectUri: REDIRECT }, NOW, f)).outcome).toBe("refused");
    expect(calls).toHaveLength(0);
  });

  it("sends the browser back to the person's page with a short outcome word", () => {
    expect(returnUrl({ outcome: "connected", personId: P_DANA, clientId: A, returnOrigin: "https://socialytics.moburst.ai" }))
      .toBe(`https://socialytics.moburst.ai/clients/${A}/thought-leadership/${P_DANA}?linkedin=connected`);
    expect(returnUrl({ outcome: "wrong_account", personId: P_DANA, clientId: A, returnOrigin: "https://socialytics.moburst.ai" }))
      .toBe(`https://socialytics.moburst.ai/clients/${A}/thought-leadership/${P_DANA}?linkedin=not_connected&reason=wrong_account`);
    expect(returnUrl({ outcome: "bad_state" })).toBe("https://socialytics.moburst.com/thought-leadership?linkedin=not_connected&reason=bad_state");
  });
});

describe("the name check", () => {
  const dana = { full_name: "Dana Levi", linkedin_slug: "dana-levi-4a1b2c" };
  it("matches the person's name or profile address, whatever the case and accents", () => {
    expect(nameMatches(dana, { name: "Dana Levi", givenName: "Dana", familyName: "Levi" })).toBe(true);
    expect(nameMatches({ full_name: null, linkedin_slug: "dana-levi-4a1b2c" }, { name: "DANA LEVI", givenName: "DANA", familyName: "LEVI" })).toBe(true);
    expect(nameMatches({ full_name: "José Núñez", linkedin_slug: "jnunez" }, { name: "Jose Nunez", givenName: "Jose", familyName: "Nunez" })).toBe(true);
    expect(nameMatches({ full_name: null, linkedin_slug: "omerkatz" }, { name: "Omer Katz", givenName: "Omer", familyName: "Katz" })).toBe(true);
    expect(nameMatches({ full_name: null, linkedin_slug: "okatz" }, { name: "Omer Katz", givenName: "Omer", familyName: "Katz" })).toBe(true);
  });

  it("refuses another member, or one with only half of the name", () => {
    expect(nameMatches(dana, { name: "Gil Bar", givenName: "Gil", familyName: "Bar" })).toBe(false);
    expect(nameMatches(dana, { name: "Dana Cohen", givenName: "Dana", familyName: "Cohen" })).toBe(false);
    expect(nameMatches(dana, { name: "", givenName: "", familyName: "" })).toBe(false);
  });
});

describe("the connection as the screens see it", () => {
  it("says nothing at all while the LinkedIn app is not set up", async () => {
    const m = world();
    expect(await connectionStatus(m.db, P_DANA, NOW, false)).toEqual({ available: false });
  });

  it("says who is connected and until when, and never carries the token", async () => {
    const m = world();
    const { state } = await started(m);
    await finishConnect(m.db, CONFIG, { code: "c", state, error: null, redirectUri: REDIRECT }, NOW, linkedin().f);
    const s = await connectionStatus(m.db, P_DANA, NOW, true);
    expect(s).toMatchObject({ available: true, connected: true, expired: false, member_name: "Dana Levi", refused: null });
    expect(JSON.stringify(s)).not.toContain(TOKEN);
    const later = await connectionStatus(m.db, P_DANA, new Date(NOW.getTime() + 61 * 86_400_000), true);
    expect(later).toMatchObject({ connected: false, expired: true });
  });

  it("gives the server the token only while it is in date", async () => {
    const m = world();
    const { state } = await started(m);
    await finishConnect(m.db, CONFIG, { code: "c", state, error: null, redirectUri: REDIRECT }, NOW, linkedin().f);
    expect(await accessFor(m.db, CONFIG, P_DANA, NOW)).toEqual({ token: TOKEN, memberUrn: "urn:li:person:782bbtaQ" });
    expect(await accessFor(m.db, CONFIG, P_DANA, new Date(NOW.getTime() + 61 * 86_400_000))).toBeNull();
    expect(await accessFor(m.db, CONFIG, P_OMER, NOW)).toBeNull();
    // Another app secret, or Dana's sealed token on Omer's row, opens nothing.
    expect(await accessFor(m.db, { ...CONFIG, clientSecret: "another-secret-0000" }, P_DANA, NOW)).toBeNull();
    const danas = m.sealed().get(P_DANA)!;
    expect(await openToken(CONFIG.clientSecret, P_OMER, danas)).toBeNull();
  });

  it("disconnecting removes the token and the connection", async () => {
    const m = world();
    const { state } = await started(m);
    await finishConnect(m.db, CONFIG, { code: "c", state, error: null, redirectUri: REDIRECT }, NOW, linkedin().f);
    await disconnect(m.db, P_DANA);
    expect(m.sealed().size).toBe(0);
    expect(m.rows("tl_linkedin_connections")).toHaveLength(0);
    expect(await connectionStatus(m.db, P_DANA, NOW, true)).toMatchObject({ connected: false, expired: false });
  });
});

describe("the sealed token", () => {
  it("opens only for its person with the same app secret, and never shows the token", async () => {
    const box = await sealToken(CONFIG.clientSecret, P_DANA, TOKEN);
    expect(box).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(box).not.toContain(TOKEN);
    expect(await sealToken(CONFIG.clientSecret, P_DANA, TOKEN)).not.toBe(box);
    expect(await openToken(CONFIG.clientSecret, P_DANA, box)).toBe(TOKEN);
    expect(await openToken(CONFIG.clientSecret, P_OMER, box)).toBeNull();
    expect(await openToken("another-secret-0000", P_DANA, box)).toBeNull();
    expect(await openToken(CONFIG.clientSecret, P_DANA, box.slice(0, -4) + "AAAA")).toBeNull();
    expect(await openToken(CONFIG.clientSecret, P_DANA, null)).toBeNull();
    expect(await openToken(CONFIG.clientSecret, P_DANA, TOKEN)).toBeNull();
  });

  it("refuses to seal nothing", async () => {
    await expect(sealToken(CONFIG.clientSecret, P_DANA, "  ")).rejects.toThrow();
    await expect(sealToken("", P_DANA, TOKEN)).rejects.toThrow();
  });
});
