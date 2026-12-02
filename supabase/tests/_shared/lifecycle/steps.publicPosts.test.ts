// @vitest-environment node
// A client with no website and no Sprout account whose own public profile was
// found by the web search (Parure La Plee, created 30 Nov 2026: Instagram
// parurelaplee found, nothing else) never got a brief, pillars or
// competitors: the brief waited for the social_read step's posts, and that
// step read Sprout accounts only. The posts its own public profiles' reads
// stored (social_posts) are its post evidence now, so the brief, the pillars
// and the competitors follow from them.
import { afterEach, describe, expect, it } from "vitest";
import { deps, STEPS } from "../../../functions/_shared/lifecycle/steps";
import { socialResult } from "../../../functions/_shared/lifecycle/socialRead";
import { fakeDb, writeClientRpc } from "../../support/lifecycleFakeDb";
import type { StepRow } from "../../../functions/_shared/lifecycle/policy";

const original = { ...deps };
afterEach(() => { Object.assign(deps, original); });

const NOW = new Date("2026-12-02T08:00:00.000Z");
const DAY = 86_400_000;
const client = (over: Record<string, unknown> = {}) => ({
  id: "c1", name: "Parure La Plee", website_url: "www.parure.appParure La Plee", field_sources: { website_url: { by: "person", at: "2026-11-30T16:20:05Z" } },
  timezone: "UTC", geo: "US", language: "en", brand_identity: null, logo_url: null, brief_text: "", brief_file_id: "", strategy_doc_file_path: null,
  content_pillars: [], social_keywords: [], primary_platforms: ["Instagram"], company_slug: "parure-la-plee", hub_company_name: null, competitor_seed_notes: "",
  harvested_design_references: [], design_references: null, sprout_customer_id: null, location: null, voice_built_at: null, look_since: null, archived_at: null, ...over,
});

const TEXTS = [
  "Unlock the other 80% of your wardrobe with a stylist who works inside your closet",
  "Our Style Team builds looks from what you already own, then sends them for approval",
  "Personal colour analysis: which shades make your skin glow this winter",
  "Give the pieces you never wear a second life in our closet marketplace",
  "Meet our Trusted Partners: stylists and personal shoppers across London",
  "Capsule wardrobe in ten pieces, styled three ways for the holidays",
];

function tables(o: { read?: boolean; sprout?: boolean } = {}) {
  const read = o.read ?? true;
  return {
    clients: [client()],
    sprout_profiles: o.sprout ? [{ client_id: "c1", sprout_profile_id: 7, network_type: "fb_instagram_account", native_name: "parurelaplee", is_active: true }] : [],
    social_profiles: [
      { id: "own-ig", client_id: "c1", competitor_id: null, platform: "instagram", handle: "parurelaplee", followers: 223, active: true, confirmed: read ? true : null,
        last_read_at: read ? "2026-12-02T03:18:12.538Z" : null, last_read_status: read ? "done" : null },
    ],
    social_posts: read ? TEXTS.map((text, i) => ({
      id: `p${i}`, profile_id: "own-ig", platform: "instagram", post_key: `k${i}`, published_at: new Date(NOW.getTime() - (i * 9 + 2) * DAY).toISOString(),
      url: `https://www.instagram.com/p/k${i}/`, text, format: i % 2 ? "carousel" : "image", paid: false, media_url: null,
    })) : [],
    social_post_metrics: read ? TEXTS.map((_, i) => ({ post_id: `p${i}`, read_at: "2026-12-02T03:18:12.538Z", likes: 10 + i * 4, comments: i, shares: null, views: null, engagement: 10 + i * 5 })) : [],
    client_lifecycle_steps: [],
  };
}

const rowsOf = (...rows: StepRow[]) => new Map(rows.map((r) => [r.step, r]));
const done = (step: string, result: Record<string, unknown>): StepRow => ({ step, status: "done", result, attempts: 0, done_at: NOW.toISOString(), inputs_key: "k" } as unknown as StepRow);

describe("a client whose only evidence is its own public profile", () => {
  it("reads the posts its public profile's reads stored, once they are there, as its social evidence", async () => {
    deps.now = () => NOW;
    deps.socialIO = (() => ({ now: () => NOW })) as never;
    const db = fakeDb(tables(), { lifecycle_write_client: writeClientRpc });
    const accounts = done("accounts", { profile_search: { searched_at: "2026-11-30T16:21:22Z", handles: [{ platform: "instagram", handle: "parurelaplee" }] } });

    const key = await STEPS.social_read.inputs(db, client(), rowsOf(accounts));
    expect(key).not.toBeNull();
    const out = await STEPS.social_read.run(db, client(), { force: false, previous: null, rows: rowsOf(accounts) });
    expect(out.status).toBe("done");
    const social = socialResult(rowsOf(accounts, done("social_read", (out as { result: Record<string, unknown> }).result)));
    expect(social).toMatchObject({ source: "public", text_posts: 6, enough: true, version: 1, window_days: 90 });
    expect((social!.posts as Array<{ platform: string; text: string }>).map((p) => p.platform)).toEqual(Array(6).fill("Instagram"));
    expect((social!.posts as Array<{ text: string }>).some((p) => p.text.startsWith("Unlock the other 80%"))).toBe(true);
    // Nothing about the client is written from them here: the brief and pillars step writes what it derives.
    expect(db.rpcCalls.filter((c) => c.name === "lifecycle_write_client")).toEqual([]);

    // The brief and pillars no longer wait: they have posts to stand on.
    const rows = rowsOf(accounts, done("social_read", (out as { result: Record<string, unknown> }).result));
    expect(await STEPS.brief_pillars.inputs(db, client(), rows)).not.toBeNull();
  });

  it("waits while its public profile has not been read yet, and so do the brief and pillars", async () => {
    const db = fakeDb(tables({ read: false }), { lifecycle_write_client: writeClientRpc });
    expect(await STEPS.social_read.inputs(db, client(), new Map())).toBeNull();
    expect(await STEPS.brief_pillars.inputs(db, client(), new Map())).toBeNull();
  });

  it("moves its key when a new read lands, so the evidence follows the reads", async () => {
    const db = fakeDb(tables(), { lifecycle_write_client: writeClientRpc });
    const before = await STEPS.social_read.inputs(db, client(), new Map());
    db.tables.social_profiles[0].last_read_at = "2026-12-09T03:18:12.538Z";
    expect(await STEPS.social_read.inputs(db, client(), new Map())).not.toBe(before);
  });

  it("leaves a client with a website, or with a Sprout account, as it was", async () => {
    const db = fakeDb(tables(), { lifecycle_write_client: writeClientRpc });
    expect(await STEPS.social_read.inputs(db, client({ website_url: "https://parure.app/" }), new Map())).toBeNull();
    const sprout = fakeDb(tables({ sprout: true }), { lifecycle_write_client: writeClientRpc });
    expect(await STEPS.social_read.inputs(sprout, client(), new Map())).toBe("profiles:7|look:");
  });
});
