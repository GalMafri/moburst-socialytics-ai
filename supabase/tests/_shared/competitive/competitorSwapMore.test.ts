// @vitest-environment node
// When every company proposed for an automatically chosen set is used up and
// a chosen competitor still has no readable profile, its place used to stay
// blank for good: the swap recorded "no_candidate" and nothing else happened.
// Now more companies are proposed for that client (the same identification,
// paid through the desk), leaving out every company already in the set or
// swapped out of it, added to the same set unselected, and the swap goes on
// with them. At most once in MORE_CANDIDATES_DAYS per set, and never for a set
// a person owns.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MORE_CANDIDATES_DAYS, swapUnreadableCompetitors, type SwapCompetitor } from "../../../functions/_shared/competitive/competitorSwap";
import { deps, STEPS } from "../../../functions/_shared/lifecycle/steps";
import { memDb } from "../../social-read/memDb";
import type { StepRow } from "../../../functions/_shared/lifecycle/policy";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const DAY = 86_400_000;

const comp = (id: string, o: Partial<SwapCompetitor> = {}) => ({
  id, client_id: "c1", set_id: "set1", name: id, website_url: `https://${id}.com`, similarity_score: 0.5, is_selected: false, selected_rank: null,
  profile_searched_at: null, swapped_out_at: null, replaces: null, ...o,
});
const searched = "2026-11-30T03:00:00.000Z";

// Pearl reads fine. JustAnswer (rank 3) has no readable profile after its search, and the only candidates left
// were swapped out before (or have no website): no proposed company is left for its place.
function setDb(confirmedBy: string | null = null) {
  return memDb({
    competitor_sets: [{ id: "set1", client_id: "c1", status: "confirmed", confirmed_by: confirmedBy, confirmed_at: "2026-11-20T00:00:00.000Z" }],
    competitors: [
      comp("hearme", { swapped_out_at: "2026-11-25T00:00:00.000Z", replaced_by: "talkspace" }),
      comp("talkspace", { is_selected: true, selected_rank: 1, replaces: "hearme" }),
      comp("pearl", { is_selected: true, selected_rank: 2 }),
      comp("justanswer", { is_selected: true, selected_rank: 3, profile_searched_at: searched }),
      comp("nosite", { website_url: null, similarity_score: 0.9 }),
    ],
    competitor_handles: [
      { competitor_id: "talkspace", client_id: "c1", platform: "instagram", handle: "talkspace", is_active: true, source: "auto" },
      { competitor_id: "pearl", client_id: "c1", platform: "instagram", handle: "pearl", is_active: true, source: "auto" },
    ],
    social_profiles: [
      { client_id: "c1", competitor_id: "talkspace", platform: "instagram", handle: "talkspace", active: true, confirmed: true, confirmed_reason: "links_brand_site", searched_at: null },
      { client_id: "c1", competitor_id: "pearl", platform: "instagram", handle: "pearl", active: true, confirmed: true, confirmed_reason: "links_brand_site", searched_at: null },
    ],
  });
}

/** An identification that proposes the given companies and adds them to the set unselected, as the real one does. */
function asker(m: ReturnType<typeof setDb>, names: string[]) {
  const calls: Array<{ setId: string; exclude: string[] }> = [];
  const ask = vi.fn(async (setId: string, exclude: Array<{ name: string; website_url: string | null }>) => {
    calls.push({ setId, exclude: exclude.map((e) => e.name).sort() });
    for (const [i, n] of names.entries()) m.rows("competitors").push(comp(n, { similarity_score: 0.8 - i * 0.1 }));
    return names.length;
  });
  return { ask, calls };
}

describe("a place no proposed company is left for", () => {
  it("has more companies proposed for the client, leaving out every company the set holds, and the swap goes on with them", async () => {
    const m = setDb();
    const { ask, calls } = asker(m, ["wellnest", "calmly"]);
    const detect = vi.fn(async () => undefined);
    const out = await swapUnreadableCompetitors(m.db, "c1", NOW, detect, { last: null, ask });
    expect(calls).toEqual([{ setId: "set1", exclude: ["hearme", "justanswer", "nosite", "pearl", "talkspace"] }]);
    expect(out.swapped).toEqual([{ out: "justanswer", in: "wellnest", rank: 3 }]);
    expect(out.left).toEqual([]);
    expect(out.more).toEqual({ set_id: "set1", at: NOW.toISOString(), added: 2 });
    const byId = (id: string) => m.rows("competitors").find((c) => c.id === id)!;
    expect(byId("wellnest")).toMatchObject({ set_id: "set1", is_selected: true, selected_rank: 3, replaces: "justanswer" });
    expect(byId("calmly")).toMatchObject({ set_id: "set1", is_selected: false });
    expect(detect).toHaveBeenCalledWith({ id: "wellnest", client_id: "c1", name: "wellnest", website_url: "https://wellnest.com" });
  });

  it("asks at most once in 30 days per set, whatever the last answer was", async () => {
    const m = setDb();
    const { ask } = asker(m, ["wellnest"]);
    const recent = { set_id: "set1", at: new Date(NOW.getTime() - (MORE_CANDIDATES_DAYS - 1) * DAY).toISOString(), added: 0 };
    const out = await swapUnreadableCompetitors(m.db, "c1", NOW, async () => undefined, { last: recent, ask });
    expect(ask).not.toHaveBeenCalled();
    expect(out.left).toEqual([{ name: "justanswer", why: "no_candidate" }]);
    expect(out.more).toBeUndefined();
    // Another set's record, or one older than 30 days, does not hold it back.
    expect((await swapUnreadableCompetitors(m.db, "c1", NOW, async () => undefined, { last: { ...recent, set_id: "old-set" }, ask })).more?.added).toBe(1);
  });

  it("keeps a failed identification's attempt, so it is not paid for again the next day", async () => {
    const m = setDb();
    const out = await swapUnreadableCompetitors(m.db, "c1", NOW, async () => undefined, { last: null, ask: async () => { throw new Error("The AI connection is not configured."); } });
    expect(out.more).toEqual({ set_id: "set1", at: NOW.toISOString(), added: 0, error: "The AI connection is not configured." });
    expect(out.left).toEqual([{ name: "justanswer", why: "no_candidate" }]);
  });

  it("never asks while a place waits for its read or search, nor for a set a person owns", async () => {
    const waiting = setDb();
    waiting.rows("competitors").find((c) => c.id === "justanswer")!.profile_searched_at = null;
    const a = asker(waiting, ["wellnest"]);
    expect((await swapUnreadableCompetitors(waiting.db, "c1", NOW, async () => undefined, { last: null, ask: a.ask })).left).toEqual([{ name: "justanswer", why: "search_pending" }]);
    expect(a.ask).not.toHaveBeenCalled();

    const person = setDb("user-1");
    const b = asker(person, ["wellnest"]);
    expect(await swapUnreadableCompetitors(person.db, "c1", NOW, async () => undefined, { last: null, ask: b.ask })).toEqual({ set_id: "set1", owner: "person", swapped: [], left: [] });
    expect(b.ask).not.toHaveBeenCalled();
    expect(person.writes).toEqual([]);
  });
});

describe("the competitor_swap step asks for more through the identification", () => {
  const original = { ...deps };
  afterEach(() => { Object.assign(deps, original); });
  const client = { id: "c1", name: "Buzznow", website_url: "https://buzznow.com", geo: "US" };

  it("charges the identification to the client as competitors.identify, and keeps when it asked across runs", async () => {
    const m = setDb();
    deps.now = () => NOW;
    deps.detectCompetitorHandles = (async () => ({ results: [], writeErrors: [] })) as never;
    const asked: Array<{ setId: string; feature: string; clientId: string | null; exclude: number }> = [];
    deps.proposeMoreCompetitors = (async (_db: unknown, c: { id: string }, setId: string, cost: { feature: string; clientId: string | null }, o: { exclude: unknown[] }) => {
      asked.push({ setId, feature: cost.feature, clientId: cost.clientId, exclude: o.exclude.length });
      m.rows("competitors").push(comp("wellnest", { client_id: c.id, similarity_score: 0.7 }));
      return { added: 1, rejected: [] };
    }) as never;
    const first = await STEPS.competitor_swap.run(m.db, client, { force: false, previous: null, rows: new Map(), by: { actor: "schedule", executionId: "job-1" } });
    expect(asked).toEqual([{ setId: "set1", feature: "competitors.identify", clientId: "c1", exclude: 5 }]);
    expect(first).toMatchObject({ status: "done", result: { swapped: [{ out: "justanswer", in: "wellnest", rank: 3 }], more: { set_id: "set1", added: 1 } } });

    // The next day: Wellnest cannot be read either and nothing is left; within 30 days nothing more is asked, and the record stays.
    const row = { step: "competitor_swap", status: "done", result: (first as { result: Record<string, unknown> }).result } as unknown as StepRow;
    m.rows("competitors").find((c) => c.id === "wellnest")!.profile_searched_at = searched;
    const next = await STEPS.competitor_swap.run(m.db, client, { force: false, previous: row, rows: new Map([["competitor_swap", row]]) });
    expect(asked).toHaveLength(1);
    expect(next).toMatchObject({ status: "done", result: { left: [{ name: "wellnest", why: "no_candidate" }], more: { set_id: "set1", at: NOW.toISOString(), added: 1 } } });
  });
});
