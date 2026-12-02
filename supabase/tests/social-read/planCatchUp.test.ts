// @vitest-environment node
// The daily read round catches up on the competitor searches the reads are
// owed: a selected competitor's profile found missing or not the brand's
// before the search existed, and a competitor with no handle at all (HearMe,
// 1 Dec 2026). Each is searched once, at most CATCH_UP_SEARCHES a round, never
// in a dry run, and what a search finds is read in the same round.
import { describe, expect, it, vi } from "vitest";
import { CATCH_UP_BUDGET_MS, CATCH_UP_SEARCHES, catchUpSearches, planReadRound, roundClients } from "../../functions/social-read/plan";
import { memDb } from "./memDb";

const NOW = new Date("2026-12-01T03:00:00.000Z");

const profile = (id: string, competitor: string | null, platform: string, handle: string, o: Record<string, unknown> = {}) => ({
  id, client_id: "c1", competitor_id: competitor, platform, handle, url: `https://www.${platform}.com/${handle}`, handle_source: competitor ? "auto" : "website",
  active: true, confirmed: false, confirmed_reason: "profile_not_found", last_read_at: null, last_read_status: "not_confirmed", searched_at: null, ...o,
});

function db() {
  return memDb({
    clients: [{ id: "c1", name: "Buzznow", website_url: "https://buzznow.com", archived_at: null, demo_job_id: null, exclude_from_reporting: false }],
    competitor_sets: [{ id: "set1", client_id: "c1", status: "confirmed" }],
    competitors: [
      { id: "k1", set_id: "set1", client_id: "c1", name: "JustAnswer", website_url: "https://www.justanswer.com", is_selected: true, profile_searched_at: null },
      { id: "k2", set_id: "set1", client_id: "c1", name: "HearMe", website_url: "https://hearme.co", is_selected: true, profile_searched_at: null },
      { id: "k3", set_id: "set1", client_id: "c1", name: "Pearl", website_url: "https://pearl.com", is_selected: true, profile_searched_at: null },
      { id: "k4", set_id: "set1", client_id: "c1", name: "Not chosen", website_url: "https://x.com", is_selected: false, profile_searched_at: null },
    ],
    competitor_handles: [
      { competitor_id: "k1", client_id: "c1", platform: "facebook", handle: "justanswer", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
      { competitor_id: "k1", client_id: "c1", platform: "linkedin", handle: "justanswer", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
      { competitor_id: "k3", client_id: "c1", platform: "instagram", handle: "pearl", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
      { competitor_id: "k3", client_id: "c1", platform: "tiktok", handle: "pearltok", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
    ],
    client_public_profiles: [{ client_id: "c1", platform: "instagram", handle: "buzznow", url: null, source: "person" }],
    sprout_profiles: [],
    social_profiles: [
      profile("own", null, "instagram", "buzznow", { handle_source: "person", confirmed: true, confirmed_reason: "entered_by_person" }),
      profile("fb", "k1", "facebook", "justanswer"),
      profile("li", "k1", "linkedin", "justanswer", { searched_at: "2026-11-30T03:00:00.000Z" }),
      profile("pi", "k3", "instagram", "pearl", { confirmed_reason: "private" }),
      profile("pt", "k3", "tiktok", "pearltok", { confirmed_reason: "no_link_to_brand" }),
    ],
  });
}

const finder = (handles: Array<[string, string]> = []) => {
  const calls: Array<{ client: string; name: string; skip: string[] }> = [];
  const make = (client: string) => async (brand: { name: string }, opts: { skip: string[] }) => {
    calls.push({ client, name: brand.name, skip: opts.skip });
    return { ok: true, searched: true, handles: handles.map(([platform, handle]) => ({ platform, handle, profile_url: null, confidence: 0.8 })) as never };
  };
  return { calls, make };
};

describe("catchUpSearches", () => {
  it("picks the selected competitors' wrong profiles never searched for, and those with no handle", async () => {
    const due = await catchUpSearches(db().db, "c1");
    expect(due.profiles.map((p) => p.id).sort()).toEqual(["fb", "pt"]);
    expect(due.bare.map((c) => c.name)).toEqual(["HearMe"]);
    // The client's own read platforms.
    expect(due.platforms).toEqual(["instagram"]);
  });

  it("leaves out a competitor already searched for, and a client with no own profile is searched on every read platform", async () => {
    const m = db();
    m.rows("competitors").find((c) => c.id === "k2")!.profile_searched_at = "2026-11-30T03:00:00.000Z";
    m.rows("social_profiles").splice(0, 1);
    const due = await catchUpSearches(m.db, "c1");
    expect(due.bare).toEqual([]);
    expect(due.platforms).toEqual(["instagram", "facebook", "tiktok", "linkedin"]);
  });
});

describe("planReadRound's catch-up", () => {
  it("a dry run only counts the searches due", async () => {
    const m = db();
    const f = finder();
    const round = await planReadRound(m.db, NOW, { dryRun: true, findCompetitorProfiles: f.make });
    expect(round.searches).toEqual({ due: 3, run: 0, found: 0 });
    expect(f.calls).toEqual([]);
    expect(m.writes).toEqual([]);
  });

  it("runs each search once, charged to the client, and reads what it finds in the same round", async () => {
    const m = db();
    const f = finder([["facebook", "justanswerus"], ["instagram", "hearme.app"]]);
    const round = await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: f.make });
    expect(round.searches).toEqual({ due: 3, run: 3, found: 2 });
    expect(f.calls.map((c) => `${c.client}:${c.name}`).sort()).toEqual(["c1:HearMe", "c1:JustAnswer", "c1:Pearl"]);
    expect(m.rows("competitor_handles").find((h) => h.competitor_id === "k1" && h.platform === "facebook")).toMatchObject({ handle: "justanswerus", source: "search" });
    expect(m.rows("competitor_handles").find((h) => h.competitor_id === "k2")).toMatchObject({ platform: "instagram", handle: "hearme.app", source: "search" });
    expect(round.reads.map((r) => r.handle).sort()).toEqual(["buzznow", "hearme.app", "justanswerus"]);
    expect(m.rows("social_profiles").find((p) => p.id === "fb")).toMatchObject({ active: false, searched_at: NOW.toISOString() });
    // Nothing is searched twice.
    const again = await planReadRound(m.db, new Date(NOW.getTime() + 86_400_000), { dryRun: false, findCompetitorProfiles: f.make });
    expect(again.searches).toEqual({ due: 0, run: 0, found: 0 });
    expect(f.calls).toHaveLength(3);
  });

  it("stops at CATCH_UP_SEARCHES a round", async () => {
    const m = db();
    for (let i = 0; i < CATCH_UP_SEARCHES + 2; i++) {
      m.rows("competitors").push({ id: `x${i}`, set_id: "set1", client_id: "c1", name: `Bare ${i}`, website_url: `https://bare${i}.com`, is_selected: true, profile_searched_at: null });
    }
    const f = finder();
    const round = await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: f.make });
    expect(round.searches.run).toBe(CATCH_UP_SEARCHES);
    expect(f.calls).toHaveLength(CATCH_UP_SEARCHES);
  });

  it("a search that fails never fails the round", async () => {
    const m = db();
    const make = () => vi.fn(async () => { throw new Error("Firecrawl is down"); });
    const round = await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: make });
    expect(round.searches).toMatchObject({ run: 3, found: 0 });
    expect(round.queued).toBeGreaterThan(0);
    expect(m.rows("social_profiles").find((p) => p.id === "fb")!.searched_at ?? null).toBeNull();
  });
});

// QA 1 Dec 2026 (suspected, D04): the catch-up searches ran before any read
// was queued, one after another, so one slow round could reach the function's
// time limit with nothing queued. The reads are queued first, and no search
// starts once the round's search time (CATCH_UP_BUDGET_MS) is used.
describe("planReadRound's catch-up never costs the reads", () => {
  const queuedReads = (m: ReturnType<typeof db>) => m.rows("scheduled_jobs").filter((j) => j.kind === "social_read").map((j) => (j.payload as { profile_id: string }).profile_id);

  it("queues the reads before any search starts, and a search that hangs is no longer waited for once the budget is used", async () => {
    const m = db();
    let queuedWhenSearched: string[] | null = null;
    const hang = () => vi.fn(() => {
      queuedWhenSearched ??= queuedReads(m);
      return new Promise<never>(() => {});
    });
    const round = await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: hang, searchBudgetMs: 30 });
    expect(queuedWhenSearched).toEqual(["own"]);
    expect(round.queued).toBe(1);
    expect(round.searches).toMatchObject({ due: 3, run: 1, found: 0 });
    // Nothing is recorded for the searches that did not finish: the next round tries them again.
    expect(m.rows("social_profiles").find((p) => p.id === "fb")!.searched_at ?? null).toBeNull();
    expect(m.rows("competitors").find((c) => c.id === "k2")!.profile_searched_at ?? null).toBeNull();
  });

  it("queues the reads when every search throws", async () => {
    const m = db();
    const round = await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: () => vi.fn(async () => { throw new Error("Firecrawl timed out"); }) });
    expect(queuedReads(m)).toEqual(["own"]);
    expect(round.queued).toBe(1);
  });

  it("starts no search once the budget is used; the rest wait, unsearched, for the next round", async () => {
    const m = db();
    let t = 0;
    const f = finder();
    // Each search takes a minute on this clock; the budget is CATCH_UP_BUDGET_MS (90 s).
    const slow = (client: string) => {
      const run = f.make(client);
      return async (brand: { name: string }, opts: { skip: string[] }) => { t += 60_000; return run(brand, opts); };
    };
    const round = await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: slow, clock: () => t });
    expect(CATCH_UP_BUDGET_MS).toBe(90_000);
    expect(f.calls).toHaveLength(2);
    expect(round.searches).toMatchObject({ due: 3, run: 2 });
    expect(round.queued).toBeGreaterThan(0);
    // The one not started is still owed and runs in the next round.
    const next = await planReadRound(m.db, new Date(NOW.getTime() + 86_400_000), { dryRun: false, findCompetitorProfiles: f.make });
    expect(next.searches).toMatchObject({ due: 1, run: 1 });
  });
});

describe("planReadRound's catch-up order", () => {
  it("searches a competitor with no readable profile first, from any client, before one that has others read", async () => {
    const m = db();
    // A second client whose competitor has one profile read and one owed a search, listed first in the round.
    m.rows("clients").unshift({ id: "c0", name: "BetterBee", website_url: "https://betterbee.com", archived_at: null, demo_job_id: null, exclude_from_reporting: false });
    m.rows("competitor_sets").unshift({ id: "set0", client_id: "c0", status: "confirmed" });
    m.rows("competitors").push({ id: "w1", set_id: "set0", client_id: "c0", name: "Woebot", website_url: "https://woebot.io", is_selected: true, profile_searched_at: null });
    m.rows("competitor_handles").push(
      { competitor_id: "w1", client_id: "c0", platform: "instagram", handle: "woebot", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
      { competitor_id: "w1", client_id: "c0", platform: "linkedin", handle: "woebot-x", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
    );
    m.rows("client_public_profiles").push({ client_id: "c0", platform: "instagram", handle: "betterbee", url: null, source: "person" });
    m.rows("social_profiles").push(
      { ...profile("own0", null, "instagram", "betterbee", { handle_source: "person", confirmed: true, confirmed_reason: "entered_by_person" }), client_id: "c0" },
      { ...profile("w-ig", "w1", "instagram", "woebot", { confirmed: true, confirmed_reason: "links_brand_site", last_read_status: "done" }), client_id: "c0" },
      { ...profile("w-li", "w1", "linkedin", "woebot-x"), client_id: "c0" },
    );
    // BetterBee comes first in the round, so the old order searched Woebot first.
    expect((await roundClients(m.db)).indexOf("c0")).toBeLessThan((await roundClients(m.db)).indexOf("c1"));
    const f = finder();
    await planReadRound(m.db, NOW, { dryRun: false, findCompetitorProfiles: f.make });
    const names = f.calls.map((c) => c.name);
    // Buzznow's JustAnswer and HearMe have nothing read: they are searched before Woebot, which has Instagram read.
    expect(names.indexOf("JustAnswer")).toBeLessThan(names.indexOf("Woebot"));
    expect(names.indexOf("HearMe")).toBeLessThan(names.indexOf("Woebot"));
    expect(names.indexOf("Woebot")).toBeGreaterThan(-1);
  });
});
