// @vitest-environment node
// One Sprout account belongs to one client (owner, 2 Dec 2026; QA 2 Dec 2026,
// F1-10). The accounts step never assigns an account another client holds:
// it reads who holds each account first, and when another client takes one
// between that read and the write, the database refuses it
// (20261202161000_sprout_profile_one_client.sql). That account is then left
// to the client that holds it, listed with why, and the client's other
// matched accounts are still assigned: the step does not fail over it.
import { afterEach, describe, expect, it } from "vitest";
import { deps, STEPS } from "../../../functions/_shared/lifecycle/steps";
import { fakeDb, writeClientRpc } from "../../support/lifecycleFakeDb";
import type { StepRow } from "../../../functions/_shared/lifecycle/policy";

const original = { ...deps };
afterEach(() => { Object.assign(deps, original); });

const client = {
  id: "c1", name: "Northwind Law", website_url: null, field_sources: {}, timezone: "UTC", geo: "US", language: "en",
  brand_identity: null, logo_url: null, brief_text: "", brief_file_id: "", strategy_doc_file_path: null, content_pillars: [], social_keywords: [],
  primary_platforms: [], company_slug: null, hub_company_name: null, competitor_seed_notes: "",
  harvested_design_references: [], design_references: null, sprout_customer_id: null, location: null, voice_built_at: null,
};

const REFUSAL = { code: "23505", message: 'The Sprout account "Northwind Law" is already used by Northwind Legal.' };

/** A database that refuses account 901 for c1, as the one-client rule does once another client took it. */
function takenMeanwhile(db: ReturnType<typeof fakeDb>) {
  const from = db.from.bind(db);
  db.from = (table: string) => {
    const q = from(table);
    if (table !== "sprout_profiles") return q;
    const upsert = q.upsert.bind(q);
    q.upsert = (rows: Array<Record<string, unknown>> | Record<string, unknown>, opts?: unknown) => {
      const list = Array.isArray(rows) ? rows : [rows];
      if (list.some((r) => Number(r.sprout_profile_id) === 901)) return Promise.resolve({ data: null, error: REFUSAL });
      return upsert(rows, opts);
    };
    return q;
  };
  return db;
}

describe("an account another client takes while the accounts step runs", () => {
  it("is left to that client, and the client's other matched accounts are still assigned", async () => {
    deps.now = () => new Date("2026-12-02T10:00:00.000Z");
    deps.listCustomerProfiles = async () => [
      { id: "901", name: "Northwind Law", native_name: "northwind.law", network_type: "fb_instagram_account", native_link: "", status: "active" },
      { id: "902", name: "Northwind Law", native_name: "northwindlaw", network_type: "facebook", native_link: "", status: "active" },
    ];
    deps.listCustomerGroups = async () => [];
    const db = takenMeanwhile(fakeDb({
      clients: [client], sprout_profiles: [], sprout_profile_removals: [], client_public_profiles: [],
    }, { lifecycle_write_client: writeClientRpc }));
    const out = await STEPS.accounts.run(db, client, { force: false, previous: null, rows: new Map<string, StepRow>() });
    expect(db.tables.sprout_profiles.filter((r) => r.client_id === "c1").map((r) => r.sprout_profile_id)).toEqual([902]);
    const result = (out as { result: { matched: Array<{ id: string }>; skipped: Array<{ id: string; why: string }> } }).result;
    expect(result.matched.map((m) => m.id)).toEqual(["902"]);
    expect(result.skipped).toEqual([expect.objectContaining({ id: "901", why: REFUSAL.message })]);
  });
});
