// @vitest-environment node
// A competitor's profile a read found missing or not the brand's has its real
// profile searched for at once, the way the client's own is (1 Dec 2026:
// JustAnswer, Bigo Live and HearMe were blank in their clients' reports): the
// handle found replaces the wrong automatic one, a person's handle is never
// touched, a handle known to be wrong never comes back, and each wrong handle
// is searched for once.
import { describe, expect, it, vi } from "vitest";
import type { ApifyClient, ApifyRun } from "../../functions/_shared/apify/client";
import { searchCompetitorProfile, searchCompetitorWithoutHandles } from "../../functions/social-read/competitorSearch";
import { competitorStanding, type SwapCompetitor } from "../../functions/_shared/competitive/competitorSwap";
import { profileChanges, wantedProfiles, type ProfileSources } from "../../functions/social-read/profiles";
import { runSocialRead } from "../../functions/social-read/readJob";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types";
import { memDb } from "./memDb";

const NOW = new Date("2026-12-01T13:00:00.000Z");

const found = (...handles: Array<[string, string]>) => vi.fn(async (_brand: unknown, _opts: { skip: string[]; want?: string[] }) => ({
  ok: true, searched: true, handles: handles.map(([platform, handle]) => ({ platform, handle, profile_url: null, confidence: 0.8 })) as never,
}));

function db(extra: Record<string, Array<Record<string, unknown>>> = {}) {
  return memDb({
    competitors: [{ id: "k1", client_id: "c1", name: "JustAnswer", website_url: "https://www.justanswer.com" }],
    competitor_handles: [
      { competitor_id: "k1", client_id: "c1", platform: "facebook", handle: "justanswer", profile_url: "https://www.facebook.com/justanswer", source: "auto", is_active: true, detection_confidence: 0.9 },
      { competitor_id: "k1", client_id: "c1", platform: "linkedin", handle: "justanswer", profile_url: null, source: "auto", is_active: true, detection_confidence: 0.9 },
    ],
    social_profiles: [
      { id: "p1", client_id: "c1", competitor_id: "k1", platform: "facebook", handle: "justanswer", handle_source: "auto", active: true, confirmed: false, confirmed_reason: "profile_not_found", searched_at: null },
    ],
    ...extra,
  });
}
const wrongFb = { id: "p1", client_id: "c1", competitor_id: "k1", platform: "facebook", handle: "justanswer", handle_source: "auto" };

describe("searchCompetitorProfile", () => {
  it("records the profile it finds in place of the wrong automatic handle, and marks the wrong one searched", async () => {
    const m = db();
    const find = found(["instagram", "justanswer"], ["facebook", "JustAnswerUS"]);
    expect(await searchCompetitorProfile(m.db, wrongFb, find, NOW)).toEqual({ status: "searched", found: "JustAnswerUS" });
    expect(find).toHaveBeenCalledWith({ name: "JustAnswer", website: "https://www.justanswer.com" }, { skip: ["facebook:justanswer"] });
    expect(m.rows("competitor_handles").find((h) => h.platform === "facebook")).toMatchObject({
      handle: "JustAnswerUS", profile_url: "https://www.facebook.com/JustAnswerUS", source: "search", is_active: true, detected_at: NOW.toISOString(),
    });
    // The other platforms stay as they were.
    expect(m.rows("competitor_handles").find((h) => h.platform === "linkedin")).toMatchObject({ handle: "justanswer", source: "auto" });
    expect(m.rows("social_profiles")[0]).toMatchObject({ searched_at: NOW.toISOString() });
  });

  it("records nothing when the search finds none, and still marks the handle searched so it is not searched again", async () => {
    const m = db();
    expect(await searchCompetitorProfile(m.db, wrongFb, found(["instagram", "justanswer"]), NOW)).toEqual({ status: "searched", found: null });
    expect(m.rows("competitor_handles").find((h) => h.platform === "facebook")).toMatchObject({ handle: "justanswer", source: "auto" });
    expect(m.rows("social_profiles")[0]).toMatchObject({ searched_at: NOW.toISOString() });
  });

  it("never brings back a handle already known to be wrong for the competitor", async () => {
    const m = db({ social_profiles: [
      { id: "p0", client_id: "c1", competitor_id: "k1", platform: "facebook", handle: "61594341911956", active: false, confirmed: false, confirmed_reason: "no_link_to_brand", searched_at: NOW.toISOString() },
      { id: "p1", client_id: "c1", competitor_id: "k1", platform: "facebook", handle: "justanswer", active: true, confirmed: false, confirmed_reason: "profile_not_found", searched_at: null },
      // A private page is not the search's to fix, so it is not skipped.
      { id: "p2", client_id: "c1", competitor_id: "k1", platform: "facebook", handle: "justanswer.private", active: false, confirmed: false, confirmed_reason: "private" },
    ] });
    const find = found(["facebook", "61594341911956"], ["facebook", "JUSTANSWER"]);
    expect(await searchCompetitorProfile(m.db, wrongFb, find, NOW)).toEqual({ status: "searched", found: null });
    expect(find.mock.calls[0][1].skip.sort()).toEqual(["facebook:61594341911956", "facebook:justanswer"]);
    const second = found(["facebook", "61594341911956"], ["facebook", "justanswerhelp"]);
    expect(await searchCompetitorProfile(m.db, wrongFb, second, NOW)).toEqual({ status: "searched", found: "justanswerhelp" });
  });

  it("never touches a handle a person entered or removed, nor one RivalIQ tracks, and never searches for it", async () => {
    for (const source of ["manual", "rejected", "rivaliq"]) {
      const m = db({ competitor_handles: [{ competitor_id: "k1", client_id: "c1", platform: "facebook", handle: "justanswer", source, is_active: source !== "rejected" }] });
      const find = found(["facebook", "justansweruk"]);
      expect(await searchCompetitorProfile(m.db, wrongFb, find, NOW)).toEqual({ status: "kept" });
      expect(find).not.toHaveBeenCalled();
      expect(m.rows("competitor_handles")[0]).toMatchObject({ handle: "justanswer", source });
    }
    const m = db();
    const find = found(["facebook", "justansweruk"]);
    expect(await searchCompetitorProfile(m.db, { ...wrongFb, handle_source: "manual" }, find, NOW)).toEqual({ status: "kept" });
    expect(await searchCompetitorProfile(m.db, { ...wrongFb, competitor_id: null }, find, NOW)).toEqual({ status: "not_competitor" });
    expect(find).not.toHaveBeenCalled();
  });

  it("does not search again for a handle an earlier search already replaced", async () => {
    const m = db({ competitor_handles: [{ competitor_id: "k1", client_id: "c1", platform: "facebook", handle: "justanswerus", source: "search", is_active: true }] });
    const find = found(["facebook", "other"]);
    expect(await searchCompetitorProfile(m.db, wrongFb, find, NOW)).toEqual({ status: "kept" });
    expect(find).not.toHaveBeenCalled();
    expect(m.rows("competitor_handles")[0]).toMatchObject({ handle: "justanswerus" });
  });
});

describe("searchCompetitorWithoutHandles", () => {
  const hearMe = { id: "k2", client_id: "c1", name: "HearMe", website_url: "https://hearme.co" };
  it("searches the client's read platforms for a competitor with no handle, once, leaving a platform a person decided", async () => {
    const m = memDb({
      competitors: [{ ...hearMe, profile_searched_at: null }],
      competitor_handles: [{ competitor_id: "k2", client_id: "c1", platform: "tiktok", handle: "hearme_fake", source: "rejected", is_active: false }],
      social_profiles: [],
    });
    const find = found(["instagram", "hearme.app"], ["tiktok", "hearme"], ["linkedin", "hearme"]);
    expect(await searchCompetitorWithoutHandles(m.db, hearMe, ["instagram", "tiktok", "facebook"], find, NOW)).toEqual({ status: "searched", found: ["instagram:hearme.app"] });
    expect(m.rows("competitor_handles").map((h) => `${h.platform}:${h.handle}:${h.source}`)).toEqual(["tiktok:hearme_fake:rejected", "instagram:hearme.app:search"]);
    expect(m.rows("competitors")[0]).toMatchObject({ profile_searched_at: NOW.toISOString() });
  });

  it("records the search even when it finds nothing, and leaves a competitor that has a handle alone", async () => {
    const m = memDb({ competitors: [{ ...hearMe, profile_searched_at: null }], competitor_handles: [], social_profiles: [] });
    expect(await searchCompetitorWithoutHandles(m.db, hearMe, ["instagram"], found(), NOW)).toEqual({ status: "searched", found: [] });
    expect(m.rows("competitors")[0]).toMatchObject({ profile_searched_at: NOW.toISOString() });
    const withOne = memDb({ competitors: [{ ...hearMe }], competitor_handles: [{ competitor_id: "k2", platform: "instagram", handle: "hearme", source: "auto", is_active: true }] });
    const find = found(["instagram", "x"]);
    expect(await searchCompetitorWithoutHandles(withOne.db, hearMe, ["instagram"], find, NOW)).toEqual({ status: "has_handles", found: [] });
    expect(find).not.toHaveBeenCalled();
  });
});

describe("the searched handle is the one read", () => {
  const sources = (handles: ProfileSources["handles"]): ProfileSources => ({
    client: { id: "c1", name: "Buzznow", website_url: "https://buzznow.com" }, own: [], sprout: [],
    competitors: [{ id: "k1", name: "JustAnswer", website_url: "https://www.justanswer.com" }], handles,
  });
  it("ranks after a person's and before an automatic handle, is never taken as found on the site, and leaves the wrong one inactive", () => {
    const w = wantedProfiles(sources([
      { competitor_id: "k1", platform: "facebook", handle: "justanswer", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.95 },
      { competitor_id: "k1", platform: "facebook", handle: "justanswerus", profile_url: null, is_active: true, source: "search", detection_confidence: 0.8 },
      { competitor_id: "k1", platform: "linkedin", handle: "justanswer-co", profile_url: null, is_active: true, source: "search", detection_confidence: 0.8 },
      { competitor_id: "k1", platform: "linkedin", handle: "justanswer", profile_url: null, is_active: true, source: "manual", detection_confidence: null },
    ]));
    expect(w.map((p) => `${p.platform}:${p.handle}:${p.handle_source}:${p.found_on_site}`)).toEqual(["linkedin:justanswer:manual:false", "facebook:justanswerus:search:false"]);
    const stored = { id: "s1", client_id: "c1", competitor_id: "k1", platform: "facebook" as const, handle: "justanswer", url: "https://www.facebook.com/justanswer", handle_source: "auto", active: true, confirmed: false, confirmed_reason: "profile_not_found", last_read_at: null, last_read_status: "not_confirmed" };
    const c = profileChanges(w, [stored], NOW);
    expect(c.insert.find((r) => r.platform === "facebook")).toMatchObject({ handle: "justanswerus", handle_source: "search" });
    expect(c.insert.find((r) => r.platform === "facebook")).not.toHaveProperty("confirmed");
    expect(c.update).toEqual([{ id: "s1", patch: { active: false, updated_at: NOW.toISOString() } }]);
  });
});

describe("a read that finds a competitor's profile is not the brand's", () => {
  const apify = (items: unknown[]): ApifyClient => {
    let n = 0;
    return {
      async startRun() { n++; return { id: `r${n}`, status: "RUNNING", defaultDatasetId: `ds${n}` } as ApifyRun; },
      async getRun(id) { return { id, status: "SUCCEEDED", defaultDatasetId: `ds${id.slice(1)}`, usageTotalUsd: 0.001 } as ApifyRun; },
      async datasetPage() { return []; },
      async datasetItems() { return items; },
    };
  };
  const drive = async (m: ReturnType<typeof memDb>, items: unknown[], find?: (...a: never[]) => Promise<unknown>) => {
    const client = apify(items);
    let payload: Record<string, unknown> = { profile_id: "p1" };
    let out: JobOutcome | null = null;
    for (let i = 0; i < 8; i++) {
      out = await runSocialRead(m.db, { id: "j1", kind: "social_read", client_id: "c1", payload } as unknown as ScheduledJob, {
        now: () => new Date(NOW.getTime() + i * 180_000), apify: () => client, ...(find ? { findCompetitorProfiles: () => find as never } : {}),
      });
      if (out.status !== "queued") break;
      payload = out.payload as Record<string, unknown>;
    }
    return out!;
  };
  const seed = (handle = "61594341911956") => memDb({
    clients: [{ id: "c1", name: "EPIC Studios", website_url: "https://epicstudios.ai" }],
    competitors: [{ id: "k1", client_id: "c1", name: "Bigo Live", website_url: "https://www.bigolive.tv" }],
    competitor_handles: [{ competitor_id: "k1", client_id: "c1", platform: "instagram", handle, detection_confidence: 0.6, source: "auto", is_active: true }],
    social_profiles: [{ id: "p1", client_id: "c1", competitor_id: "k1", platform: "instagram", handle, url: `https://www.instagram.com/${handle}/`, handle_source: "auto", active: true, confirmed: null }],
  });
  const someoneElse = [{ username: "61594341911956", fullName: "Bigo fan page", externalUrl: "https://elsewhere.com", followersCount: 12 }];

  it("searches at once and records what it finds", async () => {
    const m = seed();
    const out = await drive(m, someoneElse, found(["instagram", "bigolive.official"]));
    expect(out).toMatchObject({ status: "done", result: { confirmed: false, reason: "no_link_to_brand", searched: "bigolive.official" } });
    expect(m.rows("competitor_handles")[0]).toMatchObject({ handle: "bigolive.official", source: "search" });
    // Marked at the read's second look, three minutes in.
    expect(m.rows("social_profiles")[0]).toMatchObject({ confirmed: false, searched_at: new Date(NOW.getTime() + 180_000).toISOString() });
  });

  it("still ends the read when the search fails, and leaves the profile unsearched for the round to catch up on", async () => {
    const m = seed();
    const out = await drive(m, someoneElse, async () => { throw new Error("Firecrawl is down"); });
    expect(out).toMatchObject({ status: "done", result: { confirmed: false, reason: "no_link_to_brand" } });
    expect(m.rows("competitor_handles")[0]).toMatchObject({ handle: "61594341911956", source: "auto" });
    expect(m.rows("social_profiles")[0].searched_at ?? null).toBeNull();
  });

  it("does not search for a profile that is private", async () => {
    const m = seed("bigolive");
    const find = found(["instagram", "bigolive.official"]);
    const out = await drive(m, [{ username: "bigolive", fullName: "Bigo Live", private: true, isPrivate: true, followersCount: 5 }], find);
    expect(out).toMatchObject({ status: "done", result: { confirmed: false } });
    expect((out.result as { reason: string }).reason).not.toMatch(/profile_not_found|no_link_to_brand|name_differs/);
    expect(find).not.toHaveBeenCalled();
  });
});

// QA 1 Dec 2026 (D01): a search that never ran (Firecrawl down, refusing,
// timed out, or no key: findBrandProfiles answers searched false) was recorded
// as "searched, nothing found", and the daily swap then took the competitor
// out of its set for good. It is left owed, so a later round tries again.
describe("a competitor search that could not run", () => {
  const down = () => vi.fn(async (_brand: unknown, _opts: { skip: string[]; want?: string[] }) => ({ ok: false, searched: false, handles: [] as never[] }));
  const justAnswer: SwapCompetitor = {
    id: "k1", client_id: "c1", name: "JustAnswer", website_url: "https://www.justanswer.com", similarity_score: 0.8, is_selected: true, selected_rank: 1,
    profile_searched_at: null, swapped_out_at: null, replaces: null,
  };

  it("leaves the wrong handle's profile owed a search, so the swap keeps waiting for it", async () => {
    const m = db();
    const find = down();
    expect(await searchCompetitorProfile(m.db, wrongFb, find, NOW)).toEqual({ status: "not_searched", found: null });
    expect(find).toHaveBeenCalledTimes(1);
    expect(m.rows("social_profiles")[0].searched_at ?? null).toBeNull();
    expect(m.rows("competitor_handles").find((h) => h.platform === "facebook")).toMatchObject({ handle: "justanswer", source: "auto" });
    const handles = m.rows("competitor_handles").filter((h) => h.platform === "facebook") as never;
    expect(competitorStanding(justAnswer, handles, m.rows("social_profiles") as never)).toEqual({ state: "waiting", why: "search_pending" });
  });

  it("a homepage that loaded while the web search failed is not a search either", async () => {
    const m = db();
    const find = vi.fn(async () => ({ ok: true, searched: false, handles: [] as never[] }));
    expect((await searchCompetitorProfile(m.db, wrongFb, find, NOW)).status).toBe("not_searched");
    expect(m.rows("social_profiles")[0].searched_at ?? null).toBeNull();
  });

  it("a search that ran and found nothing is recorded, once", async () => {
    const m = db();
    expect(await searchCompetitorProfile(m.db, wrongFb, found(), NOW)).toEqual({ status: "searched", found: null });
    expect(m.rows("social_profiles")[0]).toMatchObject({ searched_at: NOW.toISOString() });
  });

  it("leaves a competitor with no handle owed its search", async () => {
    const hearMe = { id: "k2", client_id: "c1", name: "HearMe", website_url: "https://hearme.app" };
    const m = memDb({ competitors: [{ ...hearMe, profile_searched_at: null }], competitor_handles: [], social_profiles: [] });
    const find = down();
    expect(await searchCompetitorWithoutHandles(m.db, hearMe, ["instagram", "facebook"], find, NOW)).toEqual({ status: "not_searched", found: [] });
    expect(m.rows("competitors")[0].profile_searched_at ?? null).toBeNull();
    // The search is told which platforms it is wanted on, so a homepage that links others still searches the web.
    expect(find.mock.calls[0][1]).toMatchObject({ want: ["instagram", "facebook"] });
  });
});

// QA 1 Dec 2026 (D03): a competitor whose only handles the readers cannot address goes through the search like one with none.
describe("a competitor whose only handle the readers cannot address", () => {
  it("is searched, and the handle found takes the place of the unreadable one", async () => {
    const booking = { id: "k3", client_id: "c1", name: "Booking.com", website_url: "https://www.booking.com" };
    const m = memDb({
      competitors: [{ ...booking, profile_searched_at: null }],
      competitor_handles: [{ competitor_id: "k3", client_id: "c1", platform: "linkedin", handle: "booking.com", profile_url: "https://www.linkedin.com/company/booking.com", source: "auto", is_active: true, detection_confidence: 0.9 }],
      social_profiles: [],
    });
    const find = found(["linkedin", "booking-com"], ["instagram", "bookingcom"]);
    expect(await searchCompetitorWithoutHandles(m.db, booking, ["instagram", "linkedin"], find, NOW)).toEqual({ status: "searched", found: ["instagram:bookingcom", "linkedin:booking-com"] });
    expect(m.rows("competitor_handles").map((h) => `${h.platform}:${h.handle}:${h.source}`).sort()).toEqual(["instagram:bookingcom:search", "linkedin:booking-com:search"]);
    expect(m.rows("competitors")[0]).toMatchObject({ profile_searched_at: NOW.toISOString() });
  });
});
