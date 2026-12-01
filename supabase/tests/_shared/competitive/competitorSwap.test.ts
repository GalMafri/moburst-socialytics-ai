// @vitest-environment node
// A competitor of an automatically chosen set that still has no readable
// profile after its search gives its place to the next proposed company of
// the same set (1 Dec 2026: HearMe had no profile at all, JustAnswer and Bigo
// Live none that could be read). Only once its standing is settled, never in
// a set a person chose or edited, never to a company without a website. A
// newcomer that cannot be read either passes the place on to the next
// candidate, until one can be read or none is left; a competitor swapped out
// never comes back, so the set never flips back.
import { afterEach, describe, expect, it, vi } from "vitest";
import { competitorStanding, planSwaps, readableHandles, swapUnreadableCompetitors, type SwapCompetitor, type SwapHandle, type SwapProfile } from "../../../functions/_shared/competitive/competitorSwap";
import { extractSocialHandles } from "../../../functions/_shared/competitive/extractSocialHandles";
import { readerHandle } from "../../../functions/_shared/competitive/profileAddress";
import { wantedProfiles, type ProfileSources } from "../../../functions/social-read/profiles";
import { deps, STEPS } from "../../../functions/_shared/lifecycle/steps";
import { memDb } from "../../social-read/memDb";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const comp = (id: string, o: Partial<SwapCompetitor> = {}): SwapCompetitor => ({
  id, client_id: "c1", name: id, website_url: `https://${id}.com`, similarity_score: 0.5, is_selected: false, selected_rank: null,
  profile_searched_at: null, swapped_out_at: null, replaces: null, ...o,
});
const handle = (competitor_id: string, platform: string, h: string, source = "auto"): SwapHandle => ({ competitor_id, platform, handle: h, is_active: true, source });
const prof = (competitor_id: string, platform: string, h: string, o: Partial<SwapProfile> = {}): SwapProfile => ({
  competitor_id, platform, handle: h, active: true, confirmed: false, confirmed_reason: "profile_not_found", searched_at: "2026-11-30T03:00:00.000Z", ...o,
});

// HearMe (rank 1, no handle, searched), Pearl (rank 2, readable), JustAnswer (rank 3, both handles wrong and searched).
const selected = [
  comp("hearme", { is_selected: true, selected_rank: 1, profile_searched_at: "2026-11-30T03:00:00.000Z" }),
  comp("pearl", { is_selected: true, selected_rank: 2 }),
  comp("justanswer", { is_selected: true, selected_rank: 3 }),
];
const handles = [handle("pearl", "instagram", "pearl"), handle("justanswer", "facebook", "justanswer"), handle("justanswer", "linkedin", "justanswer"), handle("justanswer", "youtube", "justanswer")];
const profiles = [
  prof("pearl", "instagram", "pearl", { confirmed: true, confirmed_reason: "links_brand_site", searched_at: null }),
  prof("justanswer", "facebook", "justanswer"),
  prof("justanswer", "linkedin", "justanswer", { confirmed_reason: "private", searched_at: null }),
];

describe("competitorStanding", () => {
  it("is readable with one confirmed profile, unreadable once every profile was checked and searched for", () => {
    expect(competitorStanding(selected[1], handles, profiles)).toEqual({ state: "readable" });
    expect(competitorStanding(selected[2], handles, profiles)).toEqual({ state: "unreadable" });
    expect(competitorStanding(selected[0], handles, profiles)).toEqual({ state: "unreadable" });
  });

  it("waits for a profile not checked yet, a search not run yet, or a handle not yet synced to a profile", () => {
    const c = selected[2];
    expect(competitorStanding(c, handles, [prof("justanswer", "facebook", "justanswer", { confirmed: null })])).toEqual({ state: "waiting", why: "not_checked" });
    expect(competitorStanding(c, handles, [prof("justanswer", "facebook", "justanswer", { searched_at: null }), profiles[2]])).toEqual({ state: "waiting", why: "search_pending" });
    // The search found justanswerus, which the next round of reads has not picked up yet.
    const searched = [handle("justanswer", "facebook", "justanswerus", "search"), handle("justanswer", "linkedin", "justanswer")];
    expect(competitorStanding(c, searched, profiles)).toEqual({ state: "waiting", why: "not_checked" });
    expect(competitorStanding(comp("bare", { is_selected: true, selected_rank: 1 }), [], [])).toEqual({ state: "waiting", why: "search_pending" });
  });

  it("never swaps a competitor a person or RivalIQ stands behind; one that was swapped in is judged like any other", () => {
    expect(competitorStanding(selected[2], [...handles, handle("justanswer", "tiktok", "ja", "manual")], profiles)).toEqual({ state: "kept", why: "chosen_by_person" });
    expect(competitorStanding(selected[2], [...handles, handle("justanswer", "tiktok", "ja", "rivaliq")], profiles)).toEqual({ state: "kept", why: "chosen_by_person" });
    expect(competitorStanding({ ...selected[2], replaces: "old" }, handles, profiles)).toEqual({ state: "unreadable" });
    expect(competitorStanding({ ...selected[0], replaces: "old" }, handles, profiles)).toEqual({ state: "unreadable" });
  });
});

describe("planSwaps", () => {
  it("gives each unreadable place to the closest proposed company with a website that was never swapped out, keeping the rank", () => {
    const proposed = [
      comp("nosite", { similarity_score: 0.99, website_url: " " }),
      comp("gone", { similarity_score: 0.95, swapped_out_at: "2026-11-01T00:00:00.000Z" }),
      comp("second", { similarity_score: 0.7 }),
      comp("first", { similarity_score: 0.9 }),
    ];
    const plan = planSwaps([...selected, ...proposed], handles, profiles);
    expect(plan.swaps.map((s) => `${s.out.id}->${s.in.id}@${s.rank}`)).toEqual(["hearme->first@1", "justanswer->second@3"]);
    expect(plan.left).toEqual([]);
  });

  it("leaves an unreadable competitor in place when no proposed company is left", () => {
    const plan = planSwaps([...selected, comp("only", { similarity_score: 0.8 })], handles, profiles);
    expect(plan.swaps.map((s) => s.in.id)).toEqual(["only"]);
    expect(plan.left.map((l) => `${l.competitor.id}:${l.why}`)).toEqual(["justanswer:no_candidate"]);
  });
});

function setDb(confirmedBy: string | null) {
  return memDb({
    competitor_sets: [{ id: "set1", client_id: "c1", status: "confirmed", confirmed_by: confirmedBy, confirmed_at: "2026-11-20T00:00:00.000Z" }],
    competitors: [
      ...selected.map((c) => ({ ...c, set_id: "set1" })),
      { ...comp("talkspace", { similarity_score: 0.8 }), set_id: "set1" },
      { ...comp("nosite", { similarity_score: 0.9, website_url: null }), set_id: "set1" },
    ],
    competitor_handles: handles.map((h) => ({ ...h, client_id: "c1" })),
    social_profiles: profiles.map((p) => ({ ...p, client_id: "c1" })),
  });
}

describe("swapUnreadableCompetitors", () => {
  it("swaps in a set the system chose, records both sides, looks the newcomer's profiles up, and waits for the newcomer's own search", async () => {
    const m = setDb(null);
    const detect = vi.fn(async () => undefined);
    const out = await swapUnreadableCompetitors(m.db, "c1", NOW, detect);
    expect(out).toEqual({ set_id: "set1", owner: "system", swapped: [{ out: "hearme", in: "talkspace", rank: 1 }], left: [{ name: "justanswer", why: "no_candidate" }] });
    const byId = (id: string) => m.rows("competitors").find((c) => c.id === id)!;
    expect(byId("hearme")).toMatchObject({ is_selected: false, selected_rank: null, swapped_out_at: NOW.toISOString(), replaced_by: "talkspace" });
    expect(byId("talkspace")).toMatchObject({ is_selected: true, selected_rank: 1, replaces: "hearme" });
    expect(detect).toHaveBeenCalledWith({ id: "talkspace", client_id: "c1", name: "talkspace", website_url: "https://talkspace.com" });

    // The next day: the newcomer has no profile either, and HearMe is never chosen again.
    const again = await swapUnreadableCompetitors(m.db, "c1", new Date(NOW.getTime() + 86_400_000), detect);
    expect(again.swapped).toEqual([]);
    expect(byId("hearme")).toMatchObject({ is_selected: false });
    expect(byId("talkspace")).toMatchObject({ is_selected: true, selected_rank: 1 });
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it("passes the place down the candidates while each newcomer is unreadable, never back to one swapped out, and leaves the last when none is left", async () => {
    const m = setDb(null);
    m.rows("competitors").push({ ...comp("betterhelp", { similarity_score: 0.6 }), set_id: "set1" });
    // JustAnswer reads fine here, so only HearMe's place moves.
    Object.assign(m.rows("social_profiles").find((p) => p.competitor_id === "justanswer" && p.platform === "facebook")!, { confirmed: true, confirmed_reason: "links_brand_site" });
    const detect = vi.fn(async () => undefined);
    const byId = (id: string) => m.rows("competitors").find((c) => c.id === id)!;
    const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

    // Day 1: HearMe gives its place to Talkspace.
    expect((await swapUnreadableCompetitors(m.db, "c1", NOW, detect)).swapped).toEqual([{ out: "hearme", in: "talkspace", rank: 1 }]);
    // Day 2: Talkspace has not been searched yet, so it waits.
    expect(await swapUnreadableCompetitors(m.db, "c1", day(1), detect)).toEqual({ set_id: "set1", owner: "system", swapped: [], left: [{ name: "talkspace", why: "search_pending" }] });
    // Day 3: its search found nothing; the place passes to BetterHelp, never back to HearMe.
    byId("talkspace").profile_searched_at = day(1).toISOString();
    expect((await swapUnreadableCompetitors(m.db, "c1", day(2), detect)).swapped).toEqual([{ out: "talkspace", in: "betterhelp", rank: 1 }]);
    expect(byId("talkspace")).toMatchObject({ is_selected: false, swapped_out_at: day(2).toISOString(), replaced_by: "betterhelp" });
    expect(byId("betterhelp")).toMatchObject({ is_selected: true, selected_rank: 1, replaces: "talkspace" });
    // Day 4: BetterHelp cannot be read either, and no candidate is left (HearMe and Talkspace were swapped out): it stays.
    byId("betterhelp").profile_searched_at = day(3).toISOString();
    const last = await swapUnreadableCompetitors(m.db, "c1", day(3), detect);
    expect(last.swapped).toEqual([]);
    expect(last.left).toEqual([{ name: "betterhelp", why: "no_candidate" }]);
    expect(byId("betterhelp")).toMatchObject({ is_selected: true, selected_rank: 1 });
    expect(byId("hearme")).toMatchObject({ is_selected: false });
    expect(m.rows("competitors").filter((c) => c.is_selected).map((c) => c.id).sort()).toEqual(["betterhelp", "justanswer", "pearl"]);
    expect(detect.mock.calls.map((c) => (c[0] as { id: string }).id)).toEqual(["talkspace", "betterhelp"]);
  });

  it("never swaps in a set a person chose or edited", async () => {
    const m = setDb("user-1");
    const detect = vi.fn(async () => undefined);
    expect(await swapUnreadableCompetitors(m.db, "c1", NOW, detect)).toEqual({ set_id: "set1", owner: "person", swapped: [], left: [] });
    expect(m.writes).toEqual([]);
    expect(detect).not.toHaveBeenCalled();
  });

  it("keeps the swap when the newcomer's profile lookup fails", async () => {
    const m = setDb(null);
    const out = await swapUnreadableCompetitors(m.db, "c1", NOW, async () => { throw new Error("Firecrawl is down"); });
    expect(out.swapped).toHaveLength(1);
    expect(m.rows("competitors").find((c) => c.id === "talkspace")).toMatchObject({ is_selected: true });
  });
});

describe("the competitor_swap lifecycle step", () => {
  const original = { ...deps };
  afterEach(() => { Object.assign(deps, original); });
  const client = { id: "c1", name: "Twos", website_url: "https://twos.com" };

  it("has no input for a set a person owns, so it never runs for it", async () => {
    expect(await STEPS.competitor_swap.inputs(setDb("user-1").db, client, new Map())).toBeNull();
    expect(await STEPS.competitor_swap.inputs(setDb(null).db, client, new Map())).toBe("set1");
    expect(STEPS.competitor_swap.policy).toEqual({ refreshDays: 1 });
  });

  it("swaps and looks the newcomer's profiles up through the shared lookup, as the schedule", async () => {
    const m = setDb(null);
    deps.now = () => NOW;
    const lookups: Array<{ ids: string[]; by: unknown }> = [];
    deps.detectCompetitorHandles = (async (_db: unknown, list: Array<{ id: string }>, o: { by: unknown }) => {
      lookups.push({ ids: list.map((c) => c.id), by: o.by });
      return { results: [], writeErrors: [] };
    }) as never;
    const out = await STEPS.competitor_swap.run(m.db, client, { force: false, previous: null, rows: new Map(), by: { actor: "schedule", executionId: "job-1" } });
    expect(out).toMatchObject({ status: "done", result: { owner: "system", swapped: [{ out: "hearme", in: "talkspace", rank: 1 }] } });
    expect(lookups).toEqual([{ ids: ["talkspace"], by: { actor: "schedule", executionId: "job-1" } }]);
  });
});

// QA 1 Dec 2026 (D03): the swap counted any non-empty handle on a read
// platform as readable, while the reads use only the handles their reader can
// address. A LinkedIn slug with a dot (linkedin.com/company/booking.com, kept
// by the detection) never got a profile, so its competitor waited for ever:
// never searched, never swapped. The swap now applies the reads' own test.
describe("a handle the reads cannot address", () => {
  const linkedinFromSite = extractSocialHandles(
    `<a href="https://www.linkedin.com/company/booking.com">LinkedIn</a><a href="https://www.instagram.com/bookingcom/">IG</a>`,
    "Booking.com",
  ).find((h) => h.platform === "linkedin");
  const bookingHandles: SwapHandle[] = [
    { competitor_id: "booking", platform: "instagram", handle: "bookingcom", profile_url: "https://www.instagram.com/bookingcom/", is_active: true, source: "auto" },
    { competitor_id: "booking", platform: "linkedin", handle: linkedinFromSite?.handle ?? "booking.com", profile_url: linkedinFromSite?.profile_url ?? null, is_active: true, source: "auto" },
  ];
  const sources: ProfileSources = {
    client: { id: "c1", name: "Client", website_url: "https://client.com" }, own: [], sprout: [],
    competitors: [{ id: "booking", name: "Booking.com", website_url: "https://www.booking.com" }],
    handles: bookingHandles.map((h) => ({ ...h, profile_url: h.profile_url ?? null, detection_confidence: 0.9 })),
  };
  const booking = comp("booking", { name: "Booking.com", is_selected: true, selected_rank: 2 });

  it("is not counted readable: the swap and the reads agree on which handles make a profile", () => {
    expect(linkedinFromSite?.handle).toBe("booking.com");
    expect(readerHandle("linkedin", "booking.com", "https://www.linkedin.com/company/booking.com")).toBe("");
    expect(readableHandles(bookingHandles, "booking").map((h) => h.platform)).toEqual(["instagram"]);
    expect(wantedProfiles(sources).filter((p) => p.competitor_id === "booking").map((p) => p.platform)).toEqual(["instagram"]);
  });

  it("settles the competitor once every profile the reads can make was checked and searched", () => {
    const checked = [prof("booking", "instagram", "bookingcom")];
    expect(competitorStanding(booking, bookingHandles, checked)).toEqual({ state: "unreadable" });
    const plan = planSwaps([booking, comp("expedia", { similarity_score: 0.6 })], bookingHandles, checked);
    expect(plan.swaps.map((s) => `${s.out.id}>${s.in.id}`)).toEqual(["booking>expedia"]);
  });

  it("a competitor whose only handles the readers reject waits for its search, then is swapped like one with none", () => {
    const onlyBad = [bookingHandles[1]];
    expect(competitorStanding(booking, onlyBad, [])).toEqual({ state: "waiting", why: "search_pending" });
    expect(competitorStanding({ ...booking, profile_searched_at: "2026-11-30T03:00:00.000Z" }, onlyBad, [])).toEqual({ state: "unreadable" });
  });

  it("matches a profile by the handle the reads key on, from the stored address", () => {
    const fromUrl: SwapHandle = { competitor_id: "booking", platform: "facebook", handle: "Booking.com Official", profile_url: "https://www.facebook.com/bookingcom", is_active: true, source: "auto" };
    expect(competitorStanding(booking, [fromUrl], [prof("booking", "facebook", "bookingcom", { confirmed: true, confirmed_reason: "links_brand_site" })])).toEqual({ state: "readable" });
  });
});
