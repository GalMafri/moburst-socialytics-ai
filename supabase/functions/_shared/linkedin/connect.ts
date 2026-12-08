// supabase/functions/_shared/linkedin/connect.ts
//
// A thought leadership person's LinkedIn connection: start a sign-in (the
// thought-leadership action linkedin.connect), finish it when LinkedIn sends
// the browser back (the linkedin-auth function), say whether the person is
// connected (linkedin.status), hand the server the token to post with, and
// disconnect.
//
// The member's access token is sealed (tokenBox.ts) and kept on the
// connection row (token_sealed), with who the member is and until when the
// token works. The row is service role only (migration
// 20261202160000_tl_linkedin_posting.sql), so the screens learn about it only
// through linkedin.status, which never carries a token. Removing the row, or
// the person, takes the token with it.

import { returnOriginFor } from "../auth/appOrigin.ts";
import { openToken, sealToken } from "./tokenBox.ts";
import { authorizeUrl, exchangeCode, grantsPosting, type LinkedInConfig, memberOf, nameMatches, newState } from "./oauth.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** A sign-in left half-finished is not usable for ever (LinkedIn's code itself lasts 30 minutes). */
export const PENDING_TTL_MS = 15 * 60_000;
/** A post still "posting" after this long may or may not have reached LinkedIn. */
export const POSTING_STALE_MS = 10 * 60_000;

export async function startConnect(db: Db, config: LinkedInConfig, a: { personId: string; clientId: string; userId: string; redirectUri: string; returnOrigin?: string | null; now: Date }): Promise<string> {
  const state = newState();
  // Old sign-ins nobody finished go first.
  await db.from("tl_linkedin_pending").delete().lt("started_at", new Date(a.now.getTime() - PENDING_TTL_MS).toISOString());
  const { error } = await db.from("tl_linkedin_pending").insert({
    state, person_id: a.personId, client_id: a.clientId, user_id: a.userId, return_origin: returnOriginFor(a.returnOrigin ?? null), started_at: a.now.toISOString(),
  });
  if (error) throw new Error(`Could not start the LinkedIn sign-in: ${error.message}`);
  return authorizeUrl({ clientId: config.clientId, redirectUri: a.redirectUri, state });
}

export type ConnectOutcome = "connected" | "refused" | "bad_state" | "expired" | "exchange_failed" | "no_posting" | "wrong_account" | "not_saved";
export interface Finished { outcome: ConnectOutcome; personId?: string; clientId?: string; returnOrigin?: string }

/** LinkedIn sent the browser back: spend the state, exchange the code, check the member is the person, keep the token sealed. */
export async function finishConnect(db: Db, config: LinkedInConfig, a: { code: string | null; state: string | null; error: string | null; redirectUri: string }, now: Date, f: Fetch = fetch): Promise<Finished> {
  if (!a.state) return { outcome: "bad_state" };
  // The state is spent whatever happens next.
  const { data: spent } = await db.from("tl_linkedin_pending").delete().eq("state", a.state).select("person_id, client_id, user_id, return_origin, started_at");
  const row = (spent ?? [])[0] as { person_id: string; client_id: string; user_id: string; return_origin: string | null; started_at: string } | undefined;
  if (!row) return { outcome: "bad_state" };
  const where = { personId: row.person_id, clientId: row.client_id, returnOrigin: returnOriginFor(row.return_origin) };
  const started = Date.parse(row.started_at ?? "");
  if (!Number.isFinite(started) || now.getTime() - started > PENDING_TTL_MS) return { outcome: "expired", ...where };
  if (a.error || !a.code) return { outcome: "refused", ...where };

  let grant;
  try {
    grant = await exchangeCode(config, { code: a.code, redirectUri: a.redirectUri }, f);
  } catch (e) {
    console.warn("[linkedin] the code was not exchanged", e instanceof Error ? e.message : String(e));
    return { outcome: "exchange_failed", ...where };
  }
  if (!grantsPosting(grant.scope)) return { outcome: "no_posting", ...where };
  let member;
  try {
    member = await memberOf(grant.accessToken, f);
  } catch (e) {
    console.warn("[linkedin] the member was not read", e instanceof Error ? e.message : String(e));
    return { outcome: "exchange_failed", ...where };
  }

  const { data: person } = await db.from("tl_people").select("id, client_id, full_name, linkedin_slug, archived_at").eq("id", row.person_id).maybeSingle();
  if (!person || person.client_id !== row.client_id || person.archived_at) return { outcome: "bad_state", ...where };
  const at = now.toISOString();
  if (!nameMatches(person, member)) {
    // Quietly: nothing is kept but the reason, which holds Post to LinkedIn with its words.
    await db.from("tl_linkedin_connections").upsert({ person_id: row.person_id, client_id: row.client_id, refused_reason: "wrong_account", refused_at: at, updated_at: at }, { onConflict: "person_id" });
    const { data: kept } = await db.from("tl_linkedin_connections").select("member_urn").eq("person_id", row.person_id).maybeSingle();
    if (!kept?.member_urn) await db.from("tl_linkedin_connections").update({ member_id: null, member_urn: null, member_name: null, expires_at: null, token_sealed: null }).eq("person_id", row.person_id);
    return { outcome: "wrong_account", ...where };
  }

  let sealed: string;
  try {
    sealed = await sealToken(config.clientSecret, row.person_id, grant.accessToken);
  } catch (e) {
    console.warn("[linkedin] the sign-in was not sealed", e instanceof Error ? e.message : String(e));
    return { outcome: "not_saved", ...where };
  }
  const expires = new Date(now.getTime() + (grant.expiresIn || 60 * 86_400) * 1000).toISOString();
  const { error } = await db.from("tl_linkedin_connections").upsert({
    person_id: row.person_id, client_id: row.client_id, member_id: member.id, member_urn: member.urn, member_name: member.name || null, scope: grant.scope,
    expires_at: expires, token_sealed: sealed, connected_by: row.user_id, connected_at: at, refused_reason: null, refused_at: null, updated_at: at,
  }, { onConflict: "person_id" });
  if (error) {
    console.warn("[linkedin] the sign-in was not kept", error.message);
    return { outcome: "not_saved", ...where };
  }
  return { outcome: "connected", ...where };
}

/** Where the browser goes after the callback: the person's page, with a short outcome word (or the section, when the sign-in is unknown). */
export function returnUrl(f: Finished): string {
  const origin = returnOriginFor(f.returnOrigin ?? null);
  const path = f.personId && f.clientId ? `/clients/${f.clientId}/thought-leadership/${f.personId}` : "/thought-leadership";
  const to = new URL(path, origin);
  to.searchParams.set("linkedin", f.outcome === "connected" ? "connected" : "not_connected");
  if (f.outcome !== "connected") to.searchParams.set("reason", f.outcome);
  return to.toString();
}

export type LinkedInStatus =
  | { available: false }
  | { available: true; connected: boolean; expired: boolean; member_name: string | null; expires_at: string | null; refused: string | null; holds: Record<string, "posting" | "unknown"> };

/** What the screens may know: nothing while the LinkedIn app is not set up; otherwise who is connected, until when, and posts under way. */
export async function connectionStatus(db: Db, personId: string, now: Date, configured: boolean, clientSecret?: string): Promise<LinkedInStatus> {
  if (!configured) return { available: false };
  const { data: c, error } = await db.from("tl_linkedin_connections").select("member_urn, member_name, expires_at, refused_reason, token_sealed").eq("person_id", personId).maybeSingle();
  if (error) throw new Error(`Could not read the LinkedIn connection: ${error.message}`);
  const linked = !!c?.member_urn && !!c.expires_at;
  // QA 8 Dec 2026, B8-04: a connection counts as connected only while its kept token still opens (the secret
  // may have changed), as accessFor decides for a post; otherwise Connect is offered again.
  const opens = !linked || clientSecret === undefined || !!(await openToken(clientSecret, personId, c.token_sealed));
  const inDate = linked && opens && Date.parse(c.expires_at) > now.getTime();
  const { data: posts, error: postsError } = await db.from("tl_linkedin_posts").select("piece_id, status, started_at").eq("person_id", personId).in("status", ["posting", "unknown"]);
  if (postsError) throw new Error(`Could not read the LinkedIn posts: ${postsError.message}`);
  const holds: Record<string, "posting" | "unknown"> = {};
  for (const p of (posts ?? []) as Array<{ piece_id: string; status: string; started_at: string }>) {
    holds[p.piece_id] = p.status === "posting" && now.getTime() - Date.parse(p.started_at) < POSTING_STALE_MS ? "posting" : "unknown";
  }
  return {
    available: true,
    connected: inDate,
    expired: linked && !inDate,
    member_name: inDate ? c.member_name ?? null : null,
    expires_at: linked ? c.expires_at : null,
    refused: inDate ? null : c?.refused_reason ?? null,
    holds,
  };
}

/** The token and author for a post, while the connection is in date; null otherwise. Server only. */
export async function accessFor(db: Db, config: LinkedInConfig, personId: string, now: Date): Promise<{ token: string; memberUrn: string } | null> {
  const { data: c, error } = await db.from("tl_linkedin_connections").select("member_urn, expires_at, token_sealed").eq("person_id", personId).maybeSingle();
  if (error) throw new Error("Could not read the LinkedIn sign-in.");
  if (!c?.member_urn || !c.expires_at || Date.parse(c.expires_at) <= now.getTime()) return null;
  const token = await openToken(config.clientSecret, personId, c.token_sealed);
  if (!token && c.token_sealed) console.warn("[linkedin] a kept sign-in did not open; the person connects again");
  return token ? { token, memberUrn: String(c.member_urn) } : null;
}

/** LinkedIn no longer takes the token: the connection is out of date until someone connects again. */
export async function markExpired(db: Db, personId: string, now: Date): Promise<void> {
  await db.from("tl_linkedin_connections").update({ expires_at: now.toISOString(), updated_at: now.toISOString() }).eq("person_id", personId);
}

/** Removes the connection, and the sealed token with it. */
export async function disconnect(db: Db, personId: string): Promise<void> {
  const { error } = await db.from("tl_linkedin_connections").delete().eq("person_id", personId);
  if (error) throw new Error(`Could not remove the LinkedIn connection: ${error.message}`);
}
