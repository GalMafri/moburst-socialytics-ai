// @vitest-environment node
// B8-01: company.find / company.add run with the service role and never ask whether the signed-in staff member can
// reach the client. A Moburst user restricted to some companies (can_access_client false for the rest) still sees every
// client's name, website and logo, and can bring an archived client back as TL-only.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import type { TlCaller } from "../../functions/thought-leadership/access.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MINE = u(1), SECRET = u(2), ARCHIVED = u(3);
// A Moburst user whose allowed_company_slugs holds only MINE's company.
const RESTRICTED: TlCaller = { userId: u(11), staff: true, admin: false };
const reach = (args: Record<string, unknown>) => args._client === MINE;

function world() {
  return memDb({
    clients: [
      { id: MINE, name: "Harbor Lane", website_url: "https://harborlane.com", archived_at: null, demo_job_id: null, tl_only: false, thought_leadership_enabled: true, tl_spend_allowed: false, logo_url: null },
      { id: SECRET, name: "Quiet Mill Holdings", website_url: "https://quietmill.com", archived_at: null, demo_job_id: null, tl_only: false, thought_leadership_enabled: false, tl_spend_allowed: false, logo_url: "https://x/logo.png" },
      { id: ARCHIVED, name: "Old Pier Co", website_url: "https://oldpier.com", archived_at: "2026-09-01T00:00:00Z", demo_job_id: null, tl_only: false, thought_leadership_enabled: false, tl_spend_allowed: false, logo_url: null },
    ],
    client_public_profiles: [],
  }, { rpc: { user_can_access_client: reach } });
}

describe("company.find and company.add for a staff member restricted to some companies", () => {
  it("does not list a client the caller cannot reach", async () => {
    const m = world();
    const out = (await tlActions({ now: () => new Date("2026-12-08T10:00:00Z") })["company.find"]!(m.db, RESTRICTED, { clientId: null, linkedUserId: null, switchOn: false }, { name: "Quiet Mill" })) as { matches: Array<{ client_id: string }> };
    expect(out.matches.map((x) => x.client_id)).not.toContain(SECRET);
  });

  it("does not un-archive a client the caller cannot reach", async () => {
    const m = world();
    await expect(tlActions({ now: () => new Date("2026-12-08T10:00:00Z") })["company.add"]!(m.db, RESTRICTED, { clientId: null, linkedUserId: null, switchOn: false }, { client_id: ARCHIVED })).rejects.toMatchObject({ status: 404 });
    expect(m.rows("clients").find((c) => c.id === ARCHIVED)!.archived_at).not.toBeNull();
  });

  it("does not switch the tab on for a client the caller cannot reach", async () => {
    const m = world();
    const admin: TlCaller = { userId: u(12), staff: true, admin: true };
    await expect(tlActions({ now: () => new Date("2026-12-08T10:00:00Z") })["company.add"]!(m.db, admin, { clientId: null, linkedUserId: null, switchOn: false }, { client_id: SECRET })).rejects.toMatchObject({ status: 404 });
    expect(m.rows("clients").find((c) => c.id === SECRET)!.thought_leadership_enabled).toBe(false);
  });

  it("still brings back an archived client the caller reaches", async () => {
    const m = memDb({
      clients: [{ id: ARCHIVED, name: "Old Pier Co", website_url: null, archived_at: "2026-09-01T00:00:00Z", demo_job_id: null, tl_only: false, thought_leadership_enabled: false, tl_spend_allowed: false, logo_url: null }],
      client_public_profiles: [],
    }, { rpc: { user_can_access_client: () => true } });
    await tlActions({ now: () => new Date("2026-12-08T10:00:00Z") })["company.add"]!(m.db, RESTRICTED, { clientId: null, linkedUserId: null, switchOn: false }, { client_id: ARCHIVED });
    expect(m.rows("clients").find((c) => c.id === ARCHIVED)).toMatchObject({ archived_at: null, tl_only: true, thought_leadership_enabled: true });
  });
});
