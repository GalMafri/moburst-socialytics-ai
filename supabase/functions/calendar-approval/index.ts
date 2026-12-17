// Approval links for a client's calendar (Lital, 17 Dec 2026; design:
// docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
//
//   create  staff who can write the client make a link of the posts the
//           calendar built (the PDF export's snapshot)
//   close   staff who can write the client close one
//   view    anyone holding the link sees it
//   decide  anyone holding the link approves a post, asks for changes, or comments
//
// verify_jwt is off (config.toml), as for every function here: the token is the
// only key to view and decide, and requireStaff guards create and close. The
// rules live in _shared/calendar/approval.ts. No paid call.

import { createClient } from "../_shared/supabase.ts";
import { AuthzError, requireStaff } from "../_shared/auth/requireStaff.ts";
import {
  ApprovalRefused,
  closeLink,
  createLink,
  decide,
  supabaseApprovalStore,
  viewLink,
  type ApprovalSnapshot,
  type FeedbackKind,
} from "../_shared/calendar/approval.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const jsonResp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const FAILED = "Something went wrong. Try again in a minute.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    // deno-lint-ignore no-explicit-any
    const body: any = await req.json().catch(() => ({}));
    const url = String(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const store = supabaseApprovalStore(db, (path) => db.storage.from("generated-media").getPublicUrl(path).data.publicUrl);
    const now = new Date();

    switch (body?.action) {
      case "view": {
        const answer = await viewLink(store, String(body.token ?? ""), now);
        return jsonResp({ ok: true, ...answer });
      }
      case "decide": {
        const out = await decide(store, String(body.token ?? ""), {
          postKey: String(body.post_key ?? ""),
          kind: body.kind as FeedbackKind,
          comment: body.comment ?? null,
          authorName: String(body.author_name ?? ""),
        }, now);
        return jsonResp({ ok: true, ...out });
      }
      case "create": {
        const caller = await requireStaff(req);
        const clientId = String(body.client_id ?? "");
        if (!clientId) return jsonResp({ error: "client_id is required" }, 400);
        if (!(await canWrite(caller, clientId))) return jsonResp({ error: "You do not have access to this client." }, 403);
        const link = await createLink(store, {
          clientId,
          userId: caller.userId,
          dateFrom: String(body.date_from ?? ""),
          dateTo: String(body.date_to ?? ""),
          platforms: Array.isArray(body.platforms) ? body.platforms.map(String) : null,
          snapshot: body.snapshot as ApprovalSnapshot,
          mediaPrefix: `${url}/storage/v1/object/public/generated-media/`,
          now,
        });
        return jsonResp({ ok: true, link });
      }
      case "close": {
        const caller = await requireStaff(req);
        const linkId = String(body.link_id ?? "");
        const { data: link, error } = await db.from("calendar_approval_links").select("client_id").eq("id", linkId).maybeSingle();
        if (error) throw new Error(error.message);
        if (!link) return jsonResp({ error: "This link is not there." }, 404);
        if (!(await canWrite(caller, link.client_id))) return jsonResp({ error: "You do not have access to this client." }, 403);
        await closeLink(store, linkId, caller.userId, now);
        return jsonResp({ ok: true });
      }
      default:
        return jsonResp({ error: "action must be create, close, view or decide" }, 400);
    }
  } catch (err: unknown) {
    if (err instanceof ApprovalRefused) return jsonResp({ error: err.message }, err.status);
    if (err instanceof AuthzError) return jsonResp({ error: err.message }, err.status);
    console.log("calendar-approval failed:", err instanceof Error ? err.message : String(err));
    return jsonResp({ error: FAILED }, 500);
  }
});

// deno-lint-ignore no-explicit-any
async function canWrite(caller: { viaSecret?: boolean; asCaller: any }, clientId: string): Promise<boolean> {
  if (caller.viaSecret) return true;
  const { data, error } = await caller.asCaller.rpc("can_write_client", { _client_id: clientId });
  if (error) throw new Error(`Access check failed: ${error.message}`);
  return !!data;
}
