// @vitest-environment node
// A8-01: the linked person approves a piece. Approval "follows the exact version" (spec 9), and Post to LinkedIn
// refuses a version the person did not see (piece.post_linkedin checks body.version_id). piece.approve does not: it
// approves whatever the current version is when the press arrives, so text edited after the person's screen was
// drawn is approved unseen. The screen (PieceActions.tsx:207) sends only { piece_id }.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { type TlCaller, targetOf } from "../../functions/thought-leadership/access.ts";
import { HttpError, Reply } from "../../functions/thought-leadership/http.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

const NOW = new Date("2026-12-08T09:00:00.000Z");
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1), DANA = u(13), STAFF = u(11), P_DANA = u(20), PC = u(30), V1 = u(60), V2 = u(61);
const DANA_C: TlCaller = { userId: DANA, staff: false, admin: false };
const STAFF_C: TlCaller = { userId: STAFF, staff: true, admin: false };

function world() {
  return memDb({
    app_settings: [{ key: "tl_spend_approved", value: "true" }],
    clients: [{ id: A, name: "Acme", website_url: null, archived_at: null, tl_only: false, thought_leadership_enabled: true, tl_spend_allowed: true }],
    user_roles: [{ user_id: STAFF, role: "moburst_user" }, { user_id: DANA, role: "client" }],
    profiles: [], client_users: [],
    tl_people: [{ id: P_DANA, client_id: A, full_name: "Dana Levi", status: "ready", archived_at: null, user_id: DANA, kind: "person" }],
    tl_pieces: [{ id: PC, client_id: A, person_id: P_DANA, kind: "post", status: "waiting_approval", title: null, hook: "Hook v1", body: "Body v1", sections: null, hashtags: [], image_path: null, image_source: "none", current_version_id: V1, approved_version_id: null, claim_job_id: null, proof_id: null, own_post_id: null }],
    tl_piece_versions: [{ id: V1, piece_id: PC, client_id: A, hook: "Hook v1", body: "Body v1", hashtags: [], by: null, at: NOW.toISOString(), reason: "draft" }],
    tl_signals: [], scheduled_jobs: [],
  }, { now: () => NOW, rpc: { user_can_access_client: () => true } });
}

const actions = tlActions({ now: () => NOW });
async function act(m: ReturnType<typeof world>, action: "piece.approve" | "piece.edit", caller: TlCaller, body: Record<string, unknown>) {
  try {
    const target = await targetOf(m.db, action, body);
    const out = await actions[action]!(m.db, caller, target, body);
    return { status: out instanceof Reply ? out.status : 200, body: out };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}

describe("A8-01 approving a version the person did not see", () => {
  it("refuses an approval of version 1 once staff changed the piece to version 2", async () => {
    const m = world();
    // Dana's screen was drawn at V1. Staff edit while it stays open (it does not look again by itself).
    const edit = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC, body: "Body v2, rewritten by staff" });
    expect(edit.status).toBe(200);
    const piece = () => m.rows("tl_pieces").find((r) => r.id === PC)!;
    const v2 = String(piece().current_version_id);
    expect(v2).not.toBe(V1);
    // Dana presses Approve on what she saw (V1).
    const r = await act(m, "piece.approve", DANA_C, { action: "piece.approve", piece_id: PC, version_id: V1 });
    // Expected: a refusal ("changed since you opened it"), nothing approved. Actual: V2 is approved.
    expect(piece().approved_version_id, `status ${r.status}: approved ${String(piece().approved_version_id)} (V2 is ${v2}), she saw ${V1}`).not.toBe(v2);
    expect(r.status).toBe(409);
  });

  it("approves the version the person saw while it is still current, and refuses an approval that names none", async () => {
    const m = world();
    const piece = () => m.rows("tl_pieces").find((r) => r.id === PC)!;
    const none = await act(m, "piece.approve", DANA_C, { action: "piece.approve", piece_id: PC });
    expect(none.status).toBe(409);
    expect(piece().approved_version_id ?? null).toBeNull();
    const ok = await act(m, "piece.approve", DANA_C, { action: "piece.approve", piece_id: PC, version_id: V1 });
    expect(ok.status).toBe(200);
    expect(piece().approved_version_id).toBe(V1);
  });
});
