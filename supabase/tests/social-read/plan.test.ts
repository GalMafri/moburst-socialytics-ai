// @vitest-environment node
// The profiles a client's work reads, kept in line with its handles, and a
// round of reads: a dry run writes nothing and prices the round; a real one
// queues one job per profile, once a week.
import { describe, expect, it } from "vitest";
import { isoWeek, planReadRound, readEstimate, toRead } from "../../functions/social-read/plan";
import { profileChanges, wantedProfiles, type ProfileSources, type StoredProfile } from "../../functions/social-read/profiles";
import { memDb } from "./memDb";

const NOW = new Date("2026-11-26T10:00:00.000Z");

const sources = (o: Partial<ProfileSources> = {}): ProfileSources => ({
  client: { id: "c1", name: "Client", website_url: "https://client.com" },
  own: [
    { platform: "instagram", handle: "client", url: null, source: "website" },
    { platform: "linkedin", handle: "client", url: null, source: "person" },
    { platform: "facebook", handle: "client", url: null, source: "removed" },
    { platform: "x", handle: "client", url: null, source: "website" },
  ],
  sprout: [],
  competitors: [{ id: "k1", name: "Brand", website_url: "https://brand.com" }],
  handles: [
    { competitor_id: "k1", platform: "instagram", handle: "brand_auto", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.95 },
    { competitor_id: "k1", platform: "instagram", handle: "brand_real", profile_url: null, is_active: true, source: "manual", detection_confidence: null },
    { competitor_id: "k1", platform: "tiktok", handle: "brandtok", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.6 },
    { competitor_id: "k1", platform: "facebook", handle: "brandfb", profile_url: null, is_active: true, source: "rejected", detection_confidence: 0.95 },
    { competitor_id: "k1", platform: "youtube", handle: "brandyt", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.95 },
    { competitor_id: "k1", platform: "x", handle: "brandx", profile_url: null, is_active: true, source: "rivaliq", detection_confidence: null },
  ],
  ...o,
});

describe("wantedProfiles", () => {
  it("reads four platforms, the client's own on every one (Sprout or not); never X or YouTube, or a removed or rejected handle", () => {
    const w = wantedProfiles(sources());
    expect(w.map((p) => `${p.competitor_id ?? "client"}:${p.platform}:${p.handle}:${p.found_on_site}`)).toEqual([
      "client:instagram:client:true",
      "client:linkedin:client:false",
      "k1:instagram:brand_real:false",
      "k1:tiktok:brandtok:false",
    ]);
  });
});

describe("profileChanges", () => {
  const stored = (o: Partial<StoredProfile>): StoredProfile => ({
    id: "s1", client_id: "c1", competitor_id: "k1", platform: "instagram", handle: "old", url: "https://www.instagram.com/old/", handle_source: "auto",
    active: true, confirmed: true, confirmed_reason: "links_brand_site", last_read_at: null, last_read_status: null, ...o,
  });
  it("adds new profiles, confirming a person's at once, and leaves the replaced one inactive", () => {
    const c = profileChanges(wantedProfiles(sources()), [stored({})], NOW);
    expect(c.insert.map((r) => [r.handle, r.confirmed ?? null, r.confirmed_reason ?? null])).toEqual([["client", null, null], ["client", true, "entered_by_person"], ["brand_real", true, "entered_by_person"], ["brandtok", null, null]]);
    expect(c.update).toEqual([{ id: "s1", patch: { active: false, updated_at: NOW.toISOString() } }]);
  });
  it("checks a profile again when the person who chose it no longer stands behind it", () => {
    const w = wantedProfiles(sources({ own: [], handles: [{ competitor_id: "k1", platform: "instagram", handle: "old", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 }] }));
    const c = profileChanges(w, [stored({ handle_source: "manual", confirmed_reason: "entered_by_person" })], NOW);
    expect(c.update[0].patch).toMatchObject({ handle_source: "auto", confirmed: null, confirmed_reason: null });
  });
});

// EPIC Studios, 2 Dec 2026: a client's own searched profile is refused when it links no site, and an unconfirmed
// profile is never read again. One refused before another own profile under the same handle was confirmed (both new
// in one round) is checked once more, so the shared handle (confirm.ts same_handle_as_own) can confirm it.
describe("toRead", () => {
  const p = (o: Partial<StoredProfile>): StoredProfile => ({
    id: "ig", client_id: "c1", competitor_id: null, platform: "instagram", handle: "epic_studios_inc", url: "https://www.instagram.com/epic_studios_inc/", handle_source: "search",
    active: true, confirmed: false, confirmed_reason: "no_link_to_brand", last_read_at: null, last_read_status: "not_confirmed", checked_at: "2026-12-01T08:00:00.000Z", confirmed_at: "2026-12-01T08:00:00.000Z", ...o,
  });
  const tiktok = (o: Partial<StoredProfile> = {}) => p({ id: "tt", platform: "tiktok", url: "https://www.tiktok.com/@epic_studios_inc", confirmed: true, confirmed_reason: "links_brand_site", checked_at: "2026-12-01T08:05:00.000Z", confirmed_at: "2026-12-01T08:05:00.000Z", ...o });
  const ids = (ps: StoredProfile[]) => toRead(ps).map((x) => x.id).sort();

  it("checks a refused own searched profile again once a same-handle own profile was confirmed after its check", () => {
    expect(ids([p({}), tiktok()])).toEqual(["ig", "tt"]);
  });
  it("and not otherwise", () => {
    // Checked after the TikTok was confirmed: its own check already saw the shared handle.
    expect(ids([p({ checked_at: "2026-12-01T09:00:00.000Z" }), tiktok()])).toEqual(["tt"]);
    // Another handle, a competitor's profile, a profile that is missing or private, a homepage handle.
    expect(ids([p({ handle: "epicstudios_uk" }), tiktok()])).toEqual(["tt"]);
    expect(ids([p({ competitor_id: "k1" }), tiktok({ competitor_id: "k1" })])).toEqual(["tt"]);
    expect(ids([p({ confirmed_reason: "profile_not_found" }), tiktok()])).toEqual(["tt"]);
    expect(ids([p({ handle_source: "website" }), tiktok()])).toEqual(["tt"]);
    expect(ids([p({}), tiktok({ confirmed: false, confirmed_reason: "private" })])).toEqual([]);
    expect(ids([p({}), tiktok({ active: false })])).toEqual([]);
  });

  it("a round queues that check under its own key, so the week's read that refused it does not hold it back", async () => {
    const m = memDb({
      clients: [{ id: "c1", name: "EPIC Studios", website_url: "https://www.epicstudios.ai/", archived_at: null, demo_job_id: null, exclude_from_reporting: false }],
      competitor_sets: [],
      client_public_profiles: [
        { client_id: "c1", platform: "instagram", handle: "epic_studios_inc", url: null, source: "search" },
        { client_id: "c1", platform: "tiktok", handle: "epic_studios_inc", url: null, source: "search" },
      ],
      sprout_profiles: [],
      social_profiles: [p({}), tiktok()],
      social_reads: [{ profile_id: "tt", status: "done", runs: [] }],
    });
    const round = await planReadRound(m.db, NOW, { dryRun: false, clientId: "c1" });
    expect(round.reads.map((r) => [r.profile_id, r.recheck ?? false])).toEqual([["ig", true], ["tt", false]]);
    expect(m.rows("scheduled_jobs").map((j) => j.dedupe_key).sort()).toEqual([`social_read:ig:${isoWeek(NOW)}:recheck`, `social_read:tt:${isoWeek(NOW)}`]);
  });
});

function db() {
  return memDb({
    clients: [
      { id: "c1", name: "Client", website_url: "https://client.com", archived_at: null, demo_job_id: null, exclude_from_reporting: false },
      { id: "demo", name: "Demo", archived_at: null, demo_job_id: "d1", exclude_from_reporting: false },
    ],
    competitor_sets: [{ id: "set1", client_id: "c1", status: "confirmed" }, { id: "set2", client_id: "demo", status: "confirmed" }],
    competitors: [{ id: "k1", set_id: "set1", name: "Brand", website_url: "https://brand.com", is_selected: true }],
    competitor_handles: sources().handles,
    client_public_profiles: sources().own.map((o) => ({ ...o, client_id: "c1" })),
    sprout_profiles: [{ client_id: "c1", network_type: "linkedin_company", is_active: true }],
  });
}

describe("planReadRound", () => {
  it("a dry run lists and prices the round and writes nothing", async () => {
    const m = db();
    const round = await planReadRound(m.db, NOW, { dryRun: true });
    expect(round.clients).toBe(1);
    expect(round.reads.map((r) => `${r.platform}:${r.handle}:${r.first}`)).toEqual(["instagram:client:true", "linkedin:client:true", "instagram:brand_real:true", "tiktok:brandtok:true"]);
    expect(round.estimate.first_reads).toBe(4);
    expect(round.estimate.usd).toBeCloseTo(readEstimate("instagram", true).usd * 2 + readEstimate("linkedin", true).usd + readEstimate("tiktok", true).usd, 2);
    expect(round.queued).toBe(0);
    expect(m.writes).toEqual([]);
  });

  it("queues one job per profile a week, and none twice", async () => {
    const m = db();
    const first = await planReadRound(m.db, NOW, { dryRun: false });
    expect(first.queued).toBe(4);
    const jobs = m.rows("scheduled_jobs");
    expect(jobs.every((j) => j.kind === "social_read" && j.client_id === "c1" && String(j.dedupe_key).endsWith(isoWeek(NOW)))).toBe(true);
    expect((await planReadRound(m.db, NOW, { dryRun: false })).queued).toBe(0);
    expect(m.rows("scheduled_jobs")).toHaveLength(4);
  });

  it("reads in full, this week still, an Instagram profile whose reads never ran the reels tab; once it has, weekly", async () => {
    const m = db();
    await planReadRound(m.db, NOW, { dryRun: false });
    const insta = m.rows("social_profiles").find((p) => p.handle === "brand_real")!;
    const tok = m.rows("social_profiles").find((p) => p.handle === "brandtok")!;
    m.rows("social_reads").push({ id: "old-i", profile_id: insta.id, status: "done", runs: [{ stage: "posts" }] }, { id: "old-t", profile_id: tok.id, status: "done", runs: [{ stage: "posts" }] });
    const later = new Date(NOW.getTime() + 86_400_000);
    const round = await planReadRound(m.db, later, { dryRun: false });
    expect(round.reads.find((r) => r.handle === "brand_real")).toMatchObject({ first: true, refill: true });
    expect(round.reads.find((r) => r.handle === "brandtok")).toMatchObject({ first: false });
    expect(round.reads.find((r) => r.handle === "brandtok")).not.toHaveProperty("refill");
    expect(round.queued).toBe(1);
    expect(m.rows("scheduled_jobs").map((j) => j.dedupe_key)).toContain(`social_read:${insta.id}:${isoWeek(later)}:full`);
    m.rows("social_reads").push({ id: "full-i", profile_id: insta.id, status: "done", runs: [{ stage: "reels" }] });
    expect((await planReadRound(m.db, later, { dryRun: true })).reads.find((r) => r.handle === "brand_real")).toMatchObject({ first: false });
  });

  it("leaves a known unconfirmed profile out", async () => {
    const m = db();
    await planReadRound(m.db, NOW, { dryRun: false });
    const tok = m.rows("social_profiles").find((p) => p.handle === "brandtok")!;
    Object.assign(tok, { confirmed: false, confirmed_reason: "no_link_to_brand" });
    const round = await planReadRound(m.db, new Date(NOW.getTime() + 7 * 86_400_000), { dryRun: true });
    expect(round.unconfirmed).toBe(1);
    expect(round.reads.map((r) => r.handle)).not.toContain("brandtok");
  });

  // Parure La Plee, 2 Dec 2026: no website, no Sprout account, its Instagram found by the web search. With no competitor
  // set its profile was never read, so its brief, pillars and competitors had no posts to come from.
  it("reads the own profiles of a client that has no competitor set yet, and never a demo's, an archived client's or a removed one", async () => {
    const m = db();
    m.rows("clients").push(
      { id: "c2", name: "Parure La Plee", website_url: null, archived_at: null, demo_job_id: null, exclude_from_reporting: false },
      { id: "c3", name: "Removed only", website_url: null, archived_at: null, demo_job_id: null, exclude_from_reporting: false },
      { id: "c4", name: "Archived", website_url: null, archived_at: "2026-11-01T00:00:00Z", demo_job_id: null, exclude_from_reporting: false },
    );
    m.rows("client_public_profiles").push(
      { client_id: "c2", platform: "instagram", handle: "parurelaplee", url: "https://www.instagram.com/parurelaplee/", source: "search" },
      { client_id: "c2", platform: "youtube", handle: "UCm0dkevpUt0Lj_FaOlrp_ag", url: null, source: "search" },
      { client_id: "c3", platform: "instagram", handle: "gone", url: null, source: "removed" },
      { client_id: "c4", platform: "instagram", handle: "archived", url: null, source: "search" },
      { client_id: "demo", platform: "instagram", handle: "demo", url: null, source: "search" },
    );
    const round = await planReadRound(m.db, NOW, { dryRun: true });
    expect(round.clients).toBe(2);
    expect(round.reads.filter((r) => r.client_id === "c2").map((r) => `${r.platform}:${r.handle}:${r.first}`)).toEqual(["instagram:parurelaplee:true"]);
    expect(round.reads.map((r) => r.client_id)).not.toContain("c3");
  });

  // A company that buys only thought leadership (3 Dec 2026) has no social work: never read, with a set or without.
  it("never reads a TL-only company's profiles or its competitors'", async () => {
    const m = db();
    m.rows("clients").push({ id: "tl", name: "Wendover Housing Partners", website_url: "https://wendovergroup.com/", archived_at: null, demo_job_id: null, exclude_from_reporting: false, tl_only: true });
    m.rows("competitor_sets").push({ id: "set3", client_id: "tl", status: "confirmed" });
    m.rows("client_public_profiles").push({ client_id: "tl", platform: "linkedin", handle: "wendover-housing-partners", url: null, source: "search" });
    const round = await planReadRound(m.db, NOW, { dryRun: true });
    expect(round.clients).toBe(1);
    expect(round.reads.map((r) => r.client_id)).not.toContain("tl");
  });

  // A Satellite site (clients.satellite_site_id) has no social work either: never read, with a set or without.
  it("never reads a Satellite client's profiles or its competitors'", async () => {
    const m = db();
    m.rows("clients").push({ id: "sat", name: "Faceless Gadgets", website_url: "https://gadgets.example/", archived_at: null, demo_job_id: null, exclude_from_reporting: false, tl_only: false, satellite_site_id: 42 });
    m.rows("competitor_sets").push({ id: "set4", client_id: "sat", status: "confirmed" });
    m.rows("client_public_profiles").push({ client_id: "sat", platform: "instagram", handle: "faceless-gadgets", url: null, source: "search" });
    const round = await planReadRound(m.db, NOW, { dryRun: true });
    expect(round.clients).toBe(1);
    expect(round.reads.map((r) => r.client_id)).not.toContain("sat");
  });

  it("isoWeek names the ISO week", () => {
    expect(isoWeek(new Date("2026-11-26T10:00:00Z"))).toBe("2026-W48");
    expect(isoWeek(new Date("2027-01-01T10:00:00Z"))).toBe("2026-W53");
  });
});
