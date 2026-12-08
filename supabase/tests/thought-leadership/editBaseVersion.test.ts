// @vitest-environment node
// A8-02: Edit then Save sends the whole opening and body from the copy the editor was opened on (PieceEditor.tsx:200),
// with no base version. If the piece changed meanwhile (the person's own edit, approved at once), the stale copy
// silently replaces it. piece.edit compares only against the row it has just read (actions/pieces.ts swap).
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

describe("A8-02 a Save from an older copy replaces a newer edit", () => {
  it("does not let staff's Save from version 1 wipe the person's own newer, approved edit", async () => {
    const m = world();
    const piece = () => m.rows("tl_pieces").find((r) => r.id === PC)!;
    // Staff open the editor on V1 (hook and body as then). Meanwhile Dana edits her own piece: V2, approved at once.
    const dana = await act(m, "piece.edit", DANA_C, { action: "piece.edit", piece_id: PC, version_id: V1, body: "Body by Dana, her own words" });
    expect(dana.status).toBe(200);
    expect(piece().status).toBe("approved");
    // Staff press Save: the screen sends the fields as it holds them (V1's hook and body, one word changed).
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC, version_id: V1, hook: "Hook v1", body: "Body v1 plus a tweak" });
    // Expected: refused as stale (409) or at least Dana's words kept. Actual: 200, her body is gone from the current copy.
    expect(r.status, `Save answered ${r.status}; current body is now: ${String(piece().body)}`).toBe(409);
    expect(piece().body).toBe("Body by Dana, her own words");
  });

  it("saves when the editor's version is still the current one", async () => {
    const m = world();
    const r = await act(m, "piece.edit", STAFF_C, { action: "piece.edit", piece_id: PC, version_id: V1, body: "Body v1 plus a tweak" });
    expect(r.status).toBe(200);
    expect(m.rows("tl_pieces").find((x) => x.id === PC)!.body).toBe("Body v1 plus a tweak");
  });
});
