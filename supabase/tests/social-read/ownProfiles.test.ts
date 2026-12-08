// @vitest-environment node
// The client's own profiles find their right handle with no person asked
// (Lital, 29 Nov 2026): a Sprout client's connected accounts come first, and a
// handle a read finds does not exist is replaced by the brand profile search,
// once, never over a person's entry, and never written back by the lifecycle.
import { describe, expect, it, vi } from "vitest";
import { ApifyClient, ApifyRun } from "../../functions/_shared/apify/client";
import { profileChanges, syncSocialProfiles, wantedProfiles, type ProfileSources } from "../../functions/social-read/profiles";
import { searchMissingOwnProfile } from "../../functions/social-read/ownSearch";
import { runSocialRead } from "../../functions/social-read/readJob";
import { desiredProfiles } from "../../functions/_shared/strategy/profiles";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types";
import { memDb } from "./memDb";

const NOW = new Date("2026-11-29T13:00:00.000Z");

const sources = (o: Partial<ProfileSources> = {}): ProfileSources => ({
  client: { id: "c1", name: "Olo", website_url: "https://olo.com" },
  own: [
    { platform: "instagram", handle: "olo_skiptheline", url: null, source: "website" },
    { platform: "linkedin", handle: "olo", url: null, source: "website" },
  ],
  sprout: [{ platform: "instagram", handle: "orderwitholo" }, { platform: "tiktok", handle: "orderwitholo" }],
  competitors: [],
  handles: [],
  ...o,
});

const own = (s: ProfileSources) => wantedProfiles(s).filter((w) => !w.competitor_id).map((w) => `${w.platform}:${w.handle}:${w.handle_source}`);

describe("a Sprout client's own profiles", () => {
  it("come from its Sprout accounts first; the homepage's links only fill platforms Sprout has none for", () => {
    expect(own(sources())).toEqual(["instagram:orderwitholo:sprout", "linkedin:olo:website", "tiktok:orderwitholo:sprout"]);
  });

  it("a person's entry still comes first, and a Sprout handle a person removed is not read", () => {
    expect(own(sources({ own: [{ platform: "instagram", handle: "olo_person", url: null, source: "person" }, { platform: "tiktok", handle: "OrderWithOlo", url: null, source: "removed" }] })))
      .toEqual(["instagram:olo_person:person"]);
  });

  it("is confirmed at once as the client's connected account", () => {
    const c = profileChanges(wantedProfiles(sources()), [], NOW);
    expect(c.insert.find((r) => r.platform === "instagram")).toMatchObject({ handle: "orderwitholo", handle_source: "sprout", confirmed: true, confirmed_reason: "connected_in_sprout" });
  });

  it("takes over a stored handle that only differs in case, and confirms it", () => {
    const s = sources({ own: [], sprout: [{ platform: "facebook", handle: "EuropeanWax" }] });
    const stored = { id: "s1", client_id: "c1", competitor_id: null, platform: "facebook" as const, handle: "europeanwax", url: "https://www.facebook.com/europeanwax", handle_source: "website", active: true, confirmed: false, confirmed_reason: "profile_not_found", last_read_at: null, last_read_status: "not_confirmed" };
    const c = profileChanges(wantedProfiles(s), [stored], NOW);
    expect(c.insert).toEqual([]);
    expect(c.update[0].patch).toMatchObject({ handle_source: "sprout", confirmed: true, confirmed_reason: "connected_in_sprout" });
  });

  it("syncing reads the Sprout account and leaves the missing homepage handle unread", async () => {
    const m = memDb({
      clients: [{ id: "c1", name: "Olo", website_url: "https://olo.com" }],
      client_public_profiles: [{ client_id: "c1", platform: "instagram", handle: "olo_skiptheline", url: null, source: "website" }],
      sprout_profiles: [
        { client_id: "c1", network_type: "fb_instagram_account", native_name: "orderwitholo", is_active: true },
        { client_id: "c1", network_type: "facebook", native_name: "", is_active: true },
        { client_id: "c1", network_type: "tiktok", native_name: "orderwitholo", is_active: false },
      ],
      social_profiles: [{ id: "s1", client_id: "c1", competitor_id: null, platform: "instagram", handle: "olo_skiptheline", url: "https://www.instagram.com/olo_skiptheline/", handle_source: "website", active: true, confirmed: false, confirmed_reason: "profile_not_found" }],
      competitor_sets: [],
    });
    await syncSocialProfiles(m.db, "c1", NOW);
    const rows = m.rows("social_profiles");
    expect(rows.find((r) => r.handle === "olo_skiptheline")).toMatchObject({ active: false });
    expect(rows.find((r) => r.handle === "orderwitholo")).toMatchObject({ active: true, handle_source: "sprout", confirmed: true });
    expect(rows).toHaveLength(2);
  });
});

// EPIC Studios, 2 Dec 2026: its site links no profile; its TikTok links epicstudios.ai and is confirmed; its Instagram,
// found by the search under the same handle, links no site. The read confirms it on the shared handle and reads it.
describe("a read of the client's own searched profile that links no site", () => {
  const profileOnly = (item: Record<string, unknown>): ApifyClient => ({
    async startRun() { return { id: "r1", status: "RUNNING", defaultDatasetId: "ds1" } as ApifyRun; },
    async getRun(id) { return { id, status: "SUCCEEDED", defaultDatasetId: "ds1", usageTotalUsd: 0.002 } as ApifyRun; },
    async datasetPage() { return []; },
    async datasetItems() { return [item]; },
  });
  const epic = (siblings: Array<Record<string, unknown>>) => memDb({
    clients: [{ id: "c1", name: "EPIC Studios", website_url: "https://www.epicstudios.ai/" }],
    social_profiles: [
      { id: "p1", client_id: "c1", competitor_id: null, platform: "instagram", handle: "epic_studios_inc", url: "https://www.instagram.com/epic_studios_inc/", handle_source: "search", active: true, confirmed: null },
      ...siblings,
    ],
  });
  const read = async (m: ReturnType<typeof memDb>) => {
    const apify = profileOnly({ username: "epic_studios_inc", fullName: "E.P.I.C. Studios", externalUrl: "https://apps.apple.com/us/app/e-p-i-c-studios/id6736635723", followersCount: 900 });
    const job = { id: "j1", kind: "social_read", client_id: "c1", payload: { profile_id: "p1" } } as unknown as ScheduledJob;
    const started = await runSocialRead(m.db, job, { now: () => NOW, apify: () => apify });
    return runSocialRead(m.db, { ...job, payload: started.payload } as unknown as ScheduledJob, { now: () => new Date(NOW.getTime() + 180_000), apify: () => apify });
  };
  const tiktok = (o: Record<string, unknown> = {}) => ({ id: "p2", client_id: "c1", competitor_id: null, platform: "tiktok", handle: "epic_studios_inc", url: "https://www.tiktok.com/@epic_studios_inc", handle_source: "search", active: true, confirmed: true, confirmed_reason: "links_brand_site", ...o });

  it("confirms it on the handle of the client's confirmed TikTok and goes on to its posts", async () => {
    const m = epic([tiktok()]);
    const out = await read(m);
    expect(m.rows("social_profiles").find((r) => r.id === "p1")).toMatchObject({ confirmed: true, confirmed_reason: "same_handle_as_own" });
    expect(out).toMatchObject({ status: "queued" });
  });

  it("still refuses it when no confirmed own profile shares its handle", async () => {
    for (const sibling of [tiktok({ confirmed: false, confirmed_reason: "no_link_to_brand" }), tiktok({ competitor_id: "k1" })]) {
      const m = epic([sibling]);
      const out = await read(m);
      expect(out).toMatchObject({ status: "done", result: { confirmed: false, reason: "no_link_to_brand" } });
    }
  });
});

const found = (...handles: Array<[string, string]>) => vi.fn(async () => ({ ok: true, handles: handles.map(([platform, handle]) => ({ platform, handle, profile_url: null, confidence: 0.9 })) as never }));

function db(extra: Record<string, Array<Record<string, unknown>>> = {}) {
  return memDb({
    clients: [{ id: "c1", name: "Acme", website_url: "https://acme.com" }],
    client_public_profiles: [{ client_id: "c1", platform: "instagram", handle: "acme_old", url: null, source: "website" }],
    social_profiles: [{ id: "p1", client_id: "c1", competitor_id: null, platform: "instagram", handle: "acme_old", confirmed_reason: "profile_not_found" }],
    ...extra,
  });
}
const missing = { client_id: "c1", competitor_id: null, platform: "instagram", handle: "acme_old", handle_source: "website" };

describe("searchMissingOwnProfile", () => {
  it("records the searched handle in place of the missing one, for the next round of reads", async () => {
    const m = db();
    const find = found(["facebook", "acmefb"], ["instagram", "acme_old"], ["instagram", "acme.official"]);
    expect(await searchMissingOwnProfile(m.db, missing, find, NOW)).toEqual({ status: "searched", found: "acme.official" });
    // Told the missing handle, so a homepage that links it does not stop the search.
    expect(find).toHaveBeenCalledWith({ name: "Acme", website: "https://acme.com" }, { skip: ["instagram:acme_old"] });
    expect(m.rows("client_public_profiles")).toEqual([{ client_id: "c1", platform: "instagram", handle: "acme.official", url: "https://www.instagram.com/acme.official/", source: "search", updated_by: null, updated_at: NOW.toISOString() }]);
  });

  it("never brings back a handle already known to be missing, and adds a platform with no row", async () => {
    const m = db({ social_profiles: [
      { id: "p1", client_id: "c1", competitor_id: null, platform: "tiktok", handle: "acme_tt", confirmed_reason: "profile_not_found" },
      { id: "p2", client_id: "c1", competitor_id: null, platform: "tiktok", handle: "acmetok", confirmed_reason: "profile_not_found" },
    ] });
    const tiktok = { ...missing, platform: "tiktok", handle: "acmetok" };
    const first = found(["tiktok", "ACME_TT"]);
    expect(await searchMissingOwnProfile(m.db, tiktok, first, NOW)).toEqual({ status: "searched", found: null });
    expect((first.mock.calls[0] as unknown[])[1]).toEqual({ skip: ["tiktok:acme_tt", "tiktok:acmetok"] });
    expect(await searchMissingOwnProfile(m.db, tiktok, found(["tiktok", "acme_tt"], ["tiktok", "acme"]), NOW)).toEqual({ status: "searched", found: "acme" });
    expect(m.rows("client_public_profiles").find((r) => r.platform === "tiktok")).toMatchObject({ handle: "acme", source: "search" });
  });

  it("takes the missing handle off the client's list when the search finds no other (Olo, 8 Dec 2026)", async () => {
    const m = db();
    expect(await searchMissingOwnProfile(m.db, missing, found(["facebook", "acmefb"]), NOW)).toEqual({ status: "searched", found: null });
    expect(m.rows("client_public_profiles")).toEqual([]);
  });

  it("never replaces a person's entry or a removed profile, never searches for a Sprout account or a competitor's", async () => {
    for (const source of ["person", "removed"]) {
      const m = db({ client_public_profiles: [{ client_id: "c1", platform: "instagram", handle: "acme_old", url: null, source }] });
      const find = found(["instagram", "acme"]);
      expect(await searchMissingOwnProfile(m.db, missing, find, NOW)).toEqual({ status: "kept" });
      expect(find).not.toHaveBeenCalled();
      expect(m.rows("client_public_profiles")[0]).toMatchObject({ handle: "acme_old", source });
    }
    const find = found(["instagram", "acme"]);
    expect(await searchMissingOwnProfile(db().db, { ...missing, handle_source: "sprout" }, find, NOW)).toEqual({ status: "kept" });
    expect(await searchMissingOwnProfile(db().db, { ...missing, competitor_id: "k1" }, find, NOW)).toEqual({ status: "not_own" });
    expect(find).not.toHaveBeenCalled();
  });
});

describe("the lifecycle never writes a missing handle back", () => {
  it("skips a homepage, RivalIQ or searched handle the reads found missing", () => {
    const rows = [{ platform: "instagram", handle: "acme.official", url: null, source: "search" as const }];
    const d = desiredProfiles({
      rows, rivaliq: [{ platform: "facebook", handle: "AcmeFB" }], site: ["instagram:acme_old", "tiktok:acmetok"], brand: "Acme",
      searched: [{ platform: "facebook", handle: "acme_page" }], missing: ["instagram:acme_old", "facebook:acmefb"],
    });
    expect(d.map((r) => `${r.platform}:${r.handle}:${r.source}`)).toEqual(["facebook:acme_page:search", "tiktok:acmetok:website"]);
  });
});

describe("a read that finds the client's own profile missing", () => {
  const notThere = (): ApifyClient => {
    let n = 0;
    return {
      async startRun() { n++; return { id: `r${n}`, status: "RUNNING", defaultDatasetId: `ds${n}` } as ApifyRun; },
      async getRun(id) { return { id, status: "SUCCEEDED", defaultDatasetId: `ds${id.slice(1)}`, usageTotalUsd: 0.001 } as ApifyRun; },
      async datasetPage() { return []; },
      async datasetItems() { return [{ error: "not_found" }]; },
    };
  };
  const drive = async (m: ReturnType<typeof memDb>, find?: ReturnType<typeof found> | (() => Promise<never>)) => {
    const apify = notThere();
    let payload: Record<string, unknown> = { profile_id: "p1" };
    let out: JobOutcome | null = null;
    for (let i = 0; i < 8; i++) {
      out = await runSocialRead(m.db, { id: "j1", kind: "social_read", client_id: "c1", payload } as unknown as ScheduledJob, {
        now: () => new Date(NOW.getTime() + i * 180_000), apify: () => apify, ...(find ? { findBrandProfiles: () => find as never } : {}),
      });
      if (out.status !== "queued") break;
      payload = out.payload as Record<string, unknown>;
    }
    return out!;
  };
  const seed = () => db({ social_profiles: [{ id: "p1", client_id: "c1", competitor_id: null, platform: "instagram", handle: "acme_old", url: "https://www.instagram.com/acme_old/", handle_source: "website", active: true, confirmed: null }] });

  it("looks for the right handle at once and records it", async () => {
    const m = seed();
    const out = await drive(m, found(["instagram", "acme.official"]));
    expect(out).toMatchObject({ status: "done", result: { confirmed: false, reason: "profile_not_found", searched: "acme.official" } });
    expect(m.rows("client_public_profiles")[0]).toMatchObject({ handle: "acme.official", source: "search" });
  });

  it("still ends the read when the search fails", async () => {
    const m = seed();
    const out = await drive(m, async () => { throw new Error("Firecrawl is down"); });
    expect(out).toMatchObject({ status: "done", result: { confirmed: false, reason: "profile_not_found" } });
    expect(m.rows("client_public_profiles")[0]).toMatchObject({ handle: "acme_old", source: "website" });
  });
});
