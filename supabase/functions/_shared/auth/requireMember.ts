// A signed-in member of the client, or Moburst staff with write access to it.
// For actions a client's own users may take on their own posts (designs, copy
// edits), which go through functions because post_iterations writes are
// staff-only under RLS.

import { createClient } from "../supabase.ts";
import { AuthzError, requireStaff } from "./requireStaff.ts";
import { bearerToken, OAUTH_READ_ONLY, oauthClientOf } from "./authz.ts";

/** Returns the caller's user id. */
export async function requireMember(req: Request, clientId: string): Promise<string> {
  return (await memberOf(req, clientId)).userId;
}

/** The caller, and whether they are Moburst staff with write access to the client or one of the client's own users. */
export async function memberOf(req: Request, clientId: string): Promise<{ userId: string; staff: boolean }> {
  if (req.headers.get("x-socialytics-secret")) return { userId: (await requireStaff(req, { writeClientId: clientId })).userId, staff: true };
  const jwt = bearerToken(req.headers.get("Authorization"));
  if (!jwt) throw new AuthzError(401, "Sign-in required.");
  // A token from Supabase's OAuth server (the Claude connector) only reads.
  if (oauthClientOf(jwt)) throw new AuthzError(403, OAUTH_READ_ONLY);
  const asCaller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false },
  });
  const { data: user, error } = await asCaller.auth.getUser(jwt);
  if (error || !user?.user) throw new AuthzError(401, "Invalid or expired session.");
  const [{ data: canWrite, error: writeErr }, { data: member, error: memberErr }] = await Promise.all([
    asCaller.rpc("can_write_client", { _client_id: clientId }),
    asCaller.rpc("is_client_member", { _client_id: clientId }),
  ]);
  if (canWrite || member) return { userId: user.user.id, staff: !!canWrite };
  // QA 22 Nov 2026 (P24-04): a check the database did not answer is a server
  // fault (resent quietly by the app), never "no access", as in requireStaff.
  const failed = writeErr ?? memberErr;
  if (failed) throw new AuthzError(500, `Access check failed: ${failed.message}`);
  throw new AuthzError(403, "You do not have access to this client.");
}
