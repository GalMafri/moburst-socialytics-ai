// @vitest-environment node
// B8-02: tl_people is unique on (client_id, linkedin_slug) and person.add finds an existing row by slug alone, so a
// company page whose slug equals a person's slug (/company/acme and /in/acme) is refused as "already in the list",
// and an archived row of the other kind is "restored" as the wrong kind (a page read as a person profile).
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import { HttpError } from "../../functions/thought-leadership/http.ts";
import type { TlCaller } from "../../functions/thought-leadership/access.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = u(1), P_FOUNDER = u(20);
const STAFF: TlCaller = { userId: u(11), staff: true, admin: false };
const NOW = new Date("2026-12-08T10:00:00Z");

const world = (archived: string | null) => memDb({
  app_settings: [{ key: "tl_spend_approved", value: "true" }],
  clients: [{ id: A, name: "Acme", archived_at: null, tl_only: true, thought_leadership_enabled: true, tl_spend_allowed: true }],
  tl_people: [{ id: P_FOUNDER, client_id: A, kind: "person", full_name: "Acme Founder", linkedin_slug: "acme", linkedin_url: "https://www.linkedin.com/in/acme", status: "ready", archived_at: archived }],
  scheduled_jobs: [], tl_proof: [],
}, { now: () => NOW });

const addPage = (m: ReturnType<typeof world>) =>
  tlActions({ now: () => NOW })["person.add"]!(m.db, STAFF, { clientId: A, linkedUserId: null, switchOn: true }, { client_id: A, linkedin_url: "https://www.linkedin.com/company/acme" });

describe("a company page and a person with the same slug", () => {
  it("the page can be added beside the person", async () => {
    const m = world(null);
    await expect(addPage(m)).resolves.toBeDefined(); // actual: HttpError 409 "This company page is already in the list."
    expect(HttpError).toBeDefined();
  });

  it("an archived person's row is not re-used as the company page", async () => {
    const m = world("2026-11-01T00:00:00Z");
    await addPage(m).catch(() => undefined);
    // actual: the person row is un-archived (kind stays "person", url stays /in/acme) and no page row exists
    expect(m.rows("tl_people").some((p) => p.kind === "page")).toBe(true);
  });
});
