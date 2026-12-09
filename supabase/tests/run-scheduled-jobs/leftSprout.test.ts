// @vitest-environment node
// A page Sprout no longer lists is not a Sprout page (Lital, 9 Dec 2026: Wendover's LinkedIn page left Moburst's Sprout
// account and "the feature should scrape their page regardless though for clients who are not on sprout"). The weekly
// Sprout run lists every page on the account; a client's page missing from that list is switched off and marked with when
// it left (sprout_profiles.left_sprout_at), so the client counts as not on Sprout (client_in_sprout) and gets that path.
// A page that comes back to Sprout is switched on again. Fake database and fake Sprout: no network.
import { describe, expect, it } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";
import type { SproutProfile } from "../../functions/_shared/lifecycle/accounts";
import { sproutOnboarding, type OnboardingDeps } from "../../functions/run-scheduled-jobs/sproutOnboarding";

const NOW = new Date("2026-12-14T06:00:00.000Z");
const p = (id: string, name: string, native: string, network: string): SproutProfile => ({ id, name, native_name: native, network_type: network, native_link: `https://example.test/${native}`, status: "active" });

const LISTED = [p("100", "Acme", "acme", "linkedin_company"), p("200", "Back Co", "backco", "facebook")];

function world() {
  return fakeDb({
    clients: [
      { id: "acme", name: "Acme", website_url: null, archived_at: null, demo_job_id: null },
      { id: "wend", name: "Wendover Housing", website_url: null, archived_at: null, demo_job_id: null },
      { id: "back", name: "Back Co", website_url: null, archived_at: null, demo_job_id: null },
      { id: "demo", name: "Demo Co", website_url: null, archived_at: null, demo_job_id: "job-1" },
    ],
    sprout_profiles: [
      { id: "a1", client_id: "acme", sprout_profile_id: 100, is_active: true, left_sprout_at: null, parked_at: null },
      // Left Sprout: no longer listed.
      { id: "w1", client_id: "wend", sprout_profile_id: 300, is_active: true, left_sprout_at: null, parked_at: null },
      // Left Sprout last week and is listed again.
      { id: "b1", client_id: "back", sprout_profile_id: 200, is_active: false, left_sprout_at: "2026-12-07T06:00:00.000Z", parked_at: null },
      // Switched off by a person, and parked by the one-account-per-network rule: neither is touched.
      { id: "a2", client_id: "acme", sprout_profile_id: 400, is_active: false, left_sprout_at: null, parked_at: null },
      { id: "a3", client_id: "acme", sprout_profile_id: 500, is_active: false, left_sprout_at: null, parked_at: "2026-11-18T09:00:00Z" },
      // A prospect's demo copy keeps the pages it was made with.
      { id: "d1", client_id: "demo", sprout_profile_id: 600, is_active: true, left_sprout_at: null, parked_at: null },
    ],
    sprout_profile_removals: [],
    sprout_brand_declines: [],
    client_lifecycle_steps: [],
    scheduled_jobs: [],
  });
}

function deps(listed: SproutProfile[] = LISTED): OnboardingDeps {
  return {
    now: () => NOW,
    profiles: async () => listed,
    groups: async () => [],
    posts: async () => [],
    reader: { resolve: async (u: string) => u, homepage: async () => null },
    budgetMs: 90_000,
    clock: () => 0,
  };
}

const row = (db: ReturnType<typeof world>, id: string) => db.tables.sprout_profiles.find((r) => r.id === id)!;

describe("a page Sprout no longer lists", () => {
  it("is switched off and marked with when it left; a page listed again is switched back on", async () => {
    const db = world();
    const report = await sproutOnboarding(db, deps(), { dryRun: false });
    expect(row(db, "w1")).toMatchObject({ is_active: false, left_sprout_at: NOW.toISOString() });
    expect(row(db, "b1")).toMatchObject({ is_active: true, left_sprout_at: null });
    expect(row(db, "a1")).toMatchObject({ is_active: true, left_sprout_at: null });
    expect(report.left_sprout).toEqual({ left: [{ client_id: "wend", sprout_profile_id: "300" }], back: [{ client_id: "back", sprout_profile_id: "200" }] });
  });

  it("leaves a page a person switched off, a parked page and a demo copy's pages as they are", async () => {
    const db = world();
    await sproutOnboarding(db, deps(), { dryRun: false });
    expect(row(db, "a2")).toMatchObject({ is_active: false, left_sprout_at: null });
    expect(row(db, "a3")).toMatchObject({ is_active: false, left_sprout_at: null, parked_at: "2026-11-18T09:00:00Z" });
    expect(row(db, "d1")).toMatchObject({ is_active: true, left_sprout_at: null });
  });

  it("changes nothing when Sprout lists no page at all, or on a dry run", async () => {
    const empty = world();
    const before = JSON.stringify(empty.tables.sprout_profiles);
    await sproutOnboarding(empty, deps([]), { dryRun: false });
    expect(JSON.stringify(empty.tables.sprout_profiles)).toBe(before);

    const dry = world();
    const report = await sproutOnboarding(dry, deps(), { dryRun: true });
    expect(JSON.stringify(dry.tables.sprout_profiles)).toBe(before);
    expect(report.left_sprout).toEqual({ left: [{ client_id: "wend", sprout_profile_id: "300" }], back: [{ client_id: "back", sprout_profile_id: "200" }] });
  });
});
