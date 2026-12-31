/* eslint-disable @typescript-eslint/no-explicit-any -- A recording double of the database client. */
import { describe, expect, it } from "vitest";
import {
  addSlot, candidatesFor, chosenAfterSave, clearHandle, editTarget, moveSlot, newSlot, ownershipPatch, planSave, profileStates,
  readTypedHandle, removeFromSet, removeSlot, replaceSlot, saveCompetitorEdits, saveHandle, slotsFrom, slotsDiffer, type EditRow, type Slot,
} from "@/lib/competitorEdit";

// Client setup's competitor editor (src/lib/competitorEdit.ts): a person
// changes the chosen three on the set reports use, in place. Every write on a
// confirmed set first marks it as the person's (confirmed_by, confirmed_at),
// so the automatic competitor swap leaves it alone, and none lands while a
// report runs on it.

const row = (id: string, over: Partial<EditRow> = {}): EditRow => ({
  id, name: id, website_url: `https://${id}.com`, similarity_score: null, is_selected: false, selected_rank: null, source: "ai", ...over,
});
const ROWS: EditRow[] = [
  row("toast", { is_selected: true, selected_rank: 1, similarity_score: 0.9 }),
  row("chownow", { is_selected: true, selected_rank: 2, similarity_score: 0.8 }),
  row("square", { is_selected: true, selected_rank: 3, similarity_score: 0.7 }),
  row("lightspeed", { similarity_score: 0.6 }),
  row("clover", { similarity_score: 0.75 }),
  row("unscored", { similarity_score: null }),
];
const ex = (id: string): Slot => ({ kind: "existing", id });
const NOW = new Date("2026-12-01T10:00:00.000Z");

/** A database double: records every call and answers from `answers` by table and verb. */
function fakeDb(answers: Record<string, any> = {}) {
  const calls: Array<{ table: string; verb: string; payload?: any; filters: Array<[string, string, unknown]>; opts?: any }> = [];
  const db = {
    from(table: string) {
      const call: any = { table, verb: "select", filters: [] };
      calls.push(call);
      const reply = () => {
        const a = answers[`${table}.${call.verb}`];
        return typeof a === "function" ? a(call) : a ?? { data: call.verb === "insert" ? (call.payload as any[]).map((_: any, i: number) => ({ id: `new-${i + 1}` })) : [{ id: "x" }], error: null };
      };
      const q: any = {
        update: (p: any) => { call.verb = "update"; call.payload = p; return q; },
        insert: (p: any) => { call.verb = "insert"; call.payload = p; return q; },
        upsert: (p: any, o: any) => { call.verb = "upsert"; call.payload = p; call.opts = o; return q; },
        delete: () => { call.verb = "delete"; return q; },
        select: () => q,
        limit: () => q,
        eq: (k: string, v: unknown) => { call.filters.push(["eq", k, v]); return q; },
        neq: (k: string, v: unknown) => { call.filters.push(["neq", k, v]); return q; },
        in: (k: string, v: unknown) => { call.filters.push(["in", k, v]); return q; },
        single: async () => { const r = reply(); return { ...r, data: Array.isArray(r.data) ? r.data[0] : r.data }; },
        then: (resolve: any, reject: any) => Promise.resolve(reply()).then(resolve, reject),
      };
      return q;
    },
  };
  return { db, calls };
}
const noWait = { waits: [] as number[] };

describe("which set the editor works on", () => {
  const set = (id: string, status: string, created_at: string, confirmed_at: string | null = null) => ({ id, status, created_at, confirmed_at });
  it("edits the set reports use, in place, whatever its report state", () => {
    for (const status of ["confirmed", "complete", "failed"]) {
      expect(editTarget([set("s1", status, "2026-11-01", "2026-11-01")])).toEqual({ set: expect.objectContaining({ id: "s1" }), mode: "edit" });
    }
  });
  it("is read-only while a report runs on the set", () => {
    expect(editTarget([set("s1", "analyzing", "2026-11-01", "2026-11-01")]).mode).toBe("readonly");
  });
  it("keeps to the set reports use when a newer draft waits beside it", () => {
    const t = editTarget([set("draft", "draft", "2026-11-05"), set("s1", "complete", "2026-11-01", "2026-11-01")]);
    expect(t).toEqual({ set: expect.objectContaining({ id: "s1" }), mode: "edit" });
  });
  it("offers the automatic pick or adding by hand on a draft, or with no set at all", () => {
    expect(editTarget([set("draft", "draft", "2026-11-05")])).toEqual({ set: expect.objectContaining({ id: "draft" }), mode: "pick" });
    expect(editTarget([])).toEqual({ set: null, mode: "pick" });
  });
});

describe("changing the chosen three", () => {
  it("starts from the selected competitors in rank order", () => {
    const shuffled = [ROWS[2], ROWS[0], ROWS[3], ROWS[1]];
    expect(slotsFrom(shuffled)).toEqual([ex("toast"), ex("chownow"), ex("square")]);
  });
  it("moves a competitor up and down, and leaves the ends as they are", () => {
    const s = slotsFrom(ROWS);
    expect(moveSlot(s, 1, -1)).toEqual([ex("chownow"), ex("toast"), ex("square")]);
    expect(moveSlot(s, 1, 1)).toEqual([ex("toast"), ex("square"), ex("chownow")]);
    expect(moveSlot(s, 0, -1)).toEqual(s);
    expect(moveSlot(s, 2, 1)).toEqual(s);
  });
  it("removes, replaces and adds, never past three and never the same company twice", () => {
    const s = slotsFrom(ROWS);
    expect(removeSlot(s, 1)).toEqual([ex("toast"), ex("square")]);
    expect(replaceSlot(s, 1, ex("clover"))).toEqual([ex("toast"), ex("clover"), ex("square")]);
    // Choosing one already in the three swaps the two places.
    expect(replaceSlot(s, 0, ex("square"))).toEqual([ex("square"), ex("chownow"), ex("toast")]);
    expect(addSlot(s, ex("clover"))).toEqual(s);
    expect(addSlot(removeSlot(s, 2), ex("toast"))).toEqual([ex("toast"), ex("chownow")]);
    expect(addSlot(removeSlot(s, 2), ex("clover"))).toEqual([ex("toast"), ex("chownow"), ex("clover")]);
  });
  it("offers the set's other candidates, closest first", () => {
    expect(candidatesFor(ROWS, slotsFrom(ROWS)).map((r) => r.id)).toEqual(["clover", "lightspeed", "unscored"]);
  });
  it("reads a typed company: a name is needed, a bare website gets https", () => {
    expect(newSlot("  ", "x.com")).toBeNull();
    expect(newSlot(" Olo ", "olo.com")).toEqual({ kind: "new", name: "Olo", website_url: "https://olo.com" });
    expect(newSlot("Olo", "")).toEqual({ kind: "new", name: "Olo", website_url: null });
    expect(newSlot("Olo", "http://olo.com/")).toEqual({ kind: "new", name: "Olo", website_url: "http://olo.com/" });
  });
  it("tells when the three differ from what is saved", () => {
    const s = slotsFrom(ROWS);
    expect(slotsDiffer(ROWS, s)).toBe(false);
    expect(slotsDiffer(ROWS, moveSlot(s, 0, 1))).toBe(true);
    expect(slotsDiffer(ROWS, removeSlot(s, 0))).toBe(true);
  });
});

describe("what a save writes", () => {
  it("writes nothing when nothing changed", () => {
    expect(planSave(ROWS, slotsFrom(ROWS))).toEqual({ clear: [], rank: [], insert: [] });
  });
  it("clears the rank of every row that moves or leaves before giving the new ranks (one competitor per rank)", () => {
    const plan = planSave(ROWS, [ex("chownow"), ex("clover"), ex("toast")]);
    expect(plan.clear.sort()).toEqual(["chownow", "square", "toast"]);
    expect(plan.rank).toEqual([{ id: "chownow", rank: 1 }, { id: "clover", rank: 2 }, { id: "toast", rank: 3 }]);
    expect(plan.insert).toEqual([]);
  });
  it("inserts a typed company, or uses the candidate it already is (same name or same website)", () => {
    const plan = planSave(ROWS, [ex("toast"), ex("chownow"), { kind: "new", name: "Olo", website_url: "https://olo.com" }]);
    expect(plan).toEqual({ clear: ["square"], rank: [], insert: [{ name: "Olo", website_url: "https://olo.com", rank: 3 }] });
    const known = planSave(ROWS, [ex("toast"), ex("chownow"), { kind: "new", name: "Clover POS", website_url: "https://www.clover.com/" }]);
    expect(known).toEqual({ clear: ["square"], rank: [{ id: "clover", rank: 3 }], insert: [] });
  });
  it("marks the set as a person's: their id and now", () => {
    expect(ownershipPatch("person-1", NOW)).toEqual({ confirmed_by: "person-1", confirmed_at: NOW.toISOString() });
  });
});

describe("saving on the set reports use", () => {
  const SET = { id: "s1", status: "complete" };
  it("marks the set as the person's first, guarded against a running report, then clears, inserts and ranks", async () => {
    const { db, calls } = fakeDb();
    const out = await saveCompetitorEdits(db, {
      set: SET, clientId: "c1", userId: "person-1", now: NOW, rows: ROWS,
      slots: [ex("chownow"), { kind: "new", name: "Olo", website_url: "https://olo.com" }, ex("toast")], ...noWait,
    });
    expect(out).toEqual({ saved: true, setId: "s1", newIds: ["new-1"] });
    // The ownership write comes before any competitor write.
    expect(calls[0]).toMatchObject({ table: "competitor_sets", verb: "update", payload: { confirmed_by: "person-1", confirmed_at: NOW.toISOString() } });
    expect(calls[0].filters).toEqual(expect.arrayContaining([["eq", "id", "s1"], ["neq", "status", "analyzing"]]));
    // The same set: no new set is made.
    expect(calls.filter((c) => c.table === "competitor_sets" && c.verb === "insert")).toEqual([]);
    const clear = calls[1];
    expect(clear).toMatchObject({ table: "competitors", verb: "update", payload: { is_selected: false, selected_rank: null } });
    expect(clear.filters).toEqual(expect.arrayContaining([["eq", "set_id", "s1"]]));
    expect((clear.filters.find((f) => f[1] === "id")![2] as string[]).sort()).toEqual(["chownow", "square", "toast"]);
    expect(calls[2]).toMatchObject({ table: "competitors", verb: "insert", payload: [{ set_id: "s1", client_id: "c1", name: "Olo", website_url: "https://olo.com", source: "manual", is_selected: true, selected_rank: 2 }] });
    const ranks = calls.slice(3).map((c) => [c.filters.find((f) => f[1] === "id")?.[2], c.payload]);
    expect(ranks).toEqual([["chownow", { is_selected: true, selected_rank: 1 }], ["toast", { is_selected: true, selected_rank: 3 }]]);
  });
  it("writes nothing to the competitors while a report runs on the set", async () => {
    const { db, calls } = fakeDb({ "competitor_sets.update": { data: [], error: null } });
    const out = await saveCompetitorEdits(db, { set: SET, clientId: "c1", userId: "person-1", now: NOW, rows: ROWS, slots: [ex("clover")], ...noWait });
    expect(out.saved).toBe(false);
    expect(calls.filter((c) => c.table === "competitors")).toEqual([]);
  });
  it("throws when the ownership write is refused, so the person's change stays on screen", async () => {
    const { db } = fakeDb({ "competitor_sets.update": { data: null, error: { code: "42501", message: "denied" } } });
    await expect(saveCompetitorEdits(db, { set: SET, clientId: "c1", userId: "person-1", now: NOW, rows: ROWS, slots: [ex("clover")], ...noWait })).rejects.toBeTruthy();
  });
  it("leaves a draft's ownership to its confirmation, and makes a draft set to hold a first competitor", async () => {
    const draft = fakeDb();
    await saveCompetitorEdits(draft.db, { set: { id: "d1", status: "draft" }, clientId: "c1", userId: "person-1", now: NOW, rows: [], slots: [{ kind: "new", name: "Olo", website_url: null }], ...noWait });
    expect(draft.calls.some((c) => c.table === "competitor_sets")).toBe(false);
    const none = fakeDb({ "competitor_sets.insert": { data: [{ id: "made" }], error: null } });
    const out = await saveCompetitorEdits(none.db, { set: null, clientId: "c1", userId: "person-1", now: NOW, rows: [], slots: [{ kind: "new", name: "Olo", website_url: null }], ...noWait });
    expect(out).toEqual({ saved: true, setId: "made", newIds: ["new-1"] });
    expect(none.calls[0]).toMatchObject({ table: "competitor_sets", verb: "insert", payload: { client_id: "c1" } });
    expect(none.calls[1]).toMatchObject({ table: "competitors", verb: "insert", payload: [expect.objectContaining({ set_id: "made", selected_rank: 1 })] });
  });
});

describe("a competitor's profiles", () => {
  const handles = [
    { id: "h1", competitor_id: "toast", platform: "instagram", handle: "@ToastTab", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
    { id: "h2", competitor_id: "toast", platform: "facebook", handle: "toasttab", profile_url: null, is_active: true, source: "auto", detection_confidence: 0.9 },
    { id: "h3", competitor_id: "toast", platform: "tiktok", handle: "toast", profile_url: null, is_active: true, source: "manual", detection_confidence: 1 },
    { id: "h4", competitor_id: "toast", platform: "linkedin", handle: "old", profile_url: null, is_active: false, source: "rejected", detection_confidence: 1 },
    { id: "h5", competitor_id: "toast", platform: "youtube", handle: "toast", profile_url: null, is_active: true, source: "auto", detection_confidence: 1 },
  ];
  const reads = [
    { competitor_id: "toast", platform: "instagram", handle: "toasttab", confirmed: true, confirmed_reason: null, last_read_at: "2026-11-30T00:00:00Z", last_read_status: "done" },
    { competitor_id: "toast", platform: "facebook", handle: "toasttab", confirmed: false, confirmed_reason: "profile_not_found", last_read_at: null, last_read_status: null },
  ];
  it("gives each read platform one state: read, not found or waiting for its first read", () => {
    const states = profileStates("toast", handles, reads);
    expect(states.map((s) => [s.platform, s.state])).toEqual([["instagram", "read"], ["facebook", "not_found"], ["tiktok", "waiting"], ["linkedin", "not_found"]]);
    expect(states[0].handle?.id).toBe("h1");
    expect(states[3].handle).toBeUndefined();
  });
  // QA 31 Dec 2026 (Bader Law): three Facebook pages read on Dec 28 said "Waiting", as a read keeps the page's number.
  it("finds the read of a Facebook page stored under the page's number", () => {
    const page = (profile_url: string | null) => [{ id: "h9", competitor_id: "toast", platform: "facebook", handle: "TopDogLaw", profile_url, is_active: true, source: "rivaliq" }];
    const read = [{ competitor_id: "toast", platform: "facebook", handle: "376730853080334", confirmed: true, last_read_at: "2026-12-28T03:12:09Z", last_read_status: "done" }];
    const state = (url: string | null) => profileStates("toast", page(url), read).find((s) => s.platform === "facebook")?.state;
    expect(state("https://facebook.com/376730853080334")).toBe("read");
    // A page a person has just changed is still waiting: the old read is not of it.
    expect(state("https://facebook.com/anotherpage")).toBe("waiting");
    expect(state(null)).toBe("waiting");
  });
  it("reads a typed handle or a pasted profile address, and refuses a post", () => {
    expect(readTypedHandle("@toasttab", "instagram")).toMatchObject({ platform: "instagram", handle: "toasttab" });
    expect(readTypedHandle("https://www.instagram.com/toasttab/", "facebook")).toMatchObject({ platform: "instagram", handle: "toasttab" });
    expect(readTypedHandle("https://www.instagram.com/p/abc123/", "instagram")).toBeNull();
    expect(readTypedHandle("  ", "instagram")).toBeNull();
  });
  it("saves a person's handle as manual, after marking the set as theirs", async () => {
    const { db, calls } = fakeDb();
    const ok = await saveHandle(db, { set: { id: "s1", status: "confirmed" }, clientId: "c1", userId: "person-1", now: NOW, competitorId: "toast", platform: "tiktok", raw: "@toast", ...noWait });
    expect(ok).toBe(true);
    expect(calls[0]).toMatchObject({ table: "competitor_sets", verb: "update", payload: { confirmed_by: "person-1" } });
    expect(calls[1]).toMatchObject({ table: "competitor_handles", verb: "upsert", payload: { competitor_id: "toast", client_id: "c1", platform: "tiktok", handle: "toast", is_active: true, source: "manual" }, opts: { onConflict: "competitor_id,platform" } });
  });
  it("keeps a removed handle as rejected, after marking the set as theirs, and does neither during a run", async () => {
    const { db, calls } = fakeDb();
    expect(await clearHandle(db, { set: { id: "s1", status: "complete" }, userId: "person-1", now: NOW, handleId: "h1", ...noWait })).toBe(true);
    expect(calls[0]).toMatchObject({ table: "competitor_sets", verb: "update", payload: { confirmed_by: "person-1" } });
    expect(calls[1]).toMatchObject({ table: "competitor_handles", verb: "update", payload: { is_active: false, source: "rejected" } });
    const busy = fakeDb({ "competitor_sets.update": { data: [], error: null } });
    expect(await saveHandle(busy.db, { set: { id: "s1", status: "complete" }, clientId: "c1", userId: "person-1", now: NOW, competitorId: "toast", platform: "tiktok", raw: "toast", ...noWait })).toBe(false);
    expect(busy.calls.filter((c) => c.table === "competitor_handles")).toEqual([]);
  });
});

// QA 1 Dec 2026 (D02): typing a company already among the three (same name or
// same website) showed three cards and Save was on, but the save mapped both
// onto the one competitor and left the set with two. A typed company that is
// in the set is that competitor in the slot, and Save is offered only when the
// save leaves three distinct competitors.
describe("a typed company that is already in the set", () => {
  const brand = (id: string, name: string, site: string, rank: number | null): EditRow => ({
    id, name, website_url: site, similarity_score: 0.8, is_selected: rank != null, selected_rank: rank, source: "ai",
  });
  const SHOES: EditRow[] = [
    brand("nike", "Nike", "https://www.nike.com", 1),
    brand("adidas", "Adidas", "https://adidas.com", 2),
    brand("puma", "Puma", "https://puma.com", 3),
    brand("asics", "ASICS", "https://www.asics.com", null),
  ];
  const typedNike: Slot = { kind: "new", name: "Nike", website_url: "https://nike.com" };

  it("is the chosen competitor: replacing #3 with it swaps places, and three are saved", async () => {
    const shown = replaceSlot(slotsFrom(SHOES), 2, typedNike, SHOES);
    expect(shown).toEqual([ex("puma"), ex("adidas"), ex("nike")]);
    expect(chosenAfterSave(SHOES, shown)).toBe(3);
    const { db, calls } = fakeDb();
    const out = await saveCompetitorEdits(db, { set: { id: "s1", status: "complete" }, clientId: "c1", userId: "person-1", now: NOW, rows: SHOES, slots: shown, ...noWait });
    expect(out.saved).toBe(true);
    expect(calls.some((c) => c.verb === "insert")).toBe(false);
    const ranks = calls.filter((c) => c.payload?.is_selected === true).map((c) => [c.filters.find((f) => f[1] === "id")?.[2], c.payload.selected_rank]);
    expect(ranks).toEqual([["puma", 1], ["nike", 3]]);
  });

  it("matches by website alone, and a set competitor not chosen takes the slot as itself", () => {
    expect(replaceSlot(slotsFrom(SHOES), 1, { kind: "new", name: "Nike Inc", website_url: "nike.com" }, SHOES)).toEqual([ex("adidas"), ex("nike"), ex("puma")]);
    expect(replaceSlot(slotsFrom(SHOES), 2, { kind: "new", name: "asics", website_url: null }, SHOES)).toEqual([ex("nike"), ex("adidas"), ex("asics")]);
    // Adding one already chosen adds nothing.
    expect(addSlot([ex("nike"), ex("adidas")], typedNike, SHOES)).toEqual([ex("nike"), ex("adidas")]);
  });

  it("leaves Save off and writes nothing when the slots come to fewer than three competitors", async () => {
    // Slots made before the rows were known: a typed Nike next to the chosen one.
    const shown = replaceSlot(slotsFrom(SHOES), 2, typedNike);
    expect(shown).toHaveLength(3);
    expect(chosenAfterSave(SHOES, shown)).toBe(2);
    const { db, calls } = fakeDb();
    const out = await saveCompetitorEdits(db, { set: { id: "s1", status: "complete" }, clientId: "c1", userId: "person-1", now: NOW, rows: SHOES, slots: shown, ...noWait });
    expect(out).toEqual({ saved: false, setId: "s1", newIds: [] });
    expect(calls).toEqual([]);
  });

  it("counts two typed companies with the same website once", () => {
    const twice: Slot[] = [ex("nike"), { kind: "new", name: "On", website_url: "https://on.com" }, { kind: "new", name: "On Running", website_url: "https://www.on.com" }];
    expect(chosenAfterSave(SHOES, twice)).toBe(2);
    expect(addSlot([ex("nike"), { kind: "new", name: "On", website_url: "https://on.com" }], { kind: "new", name: "On Running", website_url: "on.com" })).toHaveLength(2);
    expect(chosenAfterSave(SHOES, [ex("nike"), ex("adidas"), { kind: "new", name: "On", website_url: "https://on.com" }])).toBe(3);
  });
});

// QA 2 Dec 2026, K1-05: the Competitors page deleted a removed competitor, and
// the database then deleted its read profiles, posts, snapshots and read
// history with it (on delete cascade). A competitor Socialytics has read
// leaves the three and stays in the set as a candidate, as the editor does;
// only one never read is deleted.
describe("removing a competitor from the Competitors page", () => {
  it("keeps a read competitor: it leaves the three, nothing is deleted", async () => {
    const { db, calls } = fakeDb({ "social_profiles.select": { data: [{ id: "p1" }], error: null } });
    expect(await removeFromSet(db, { setId: "s1", competitorId: "toast", ...noWait })).toBe("kept");
    expect(calls.map((c) => `${c.table}.${c.verb}`)).toEqual(["social_profiles.select", "competitors.update"]);
    expect(calls[0].filters).toEqual([["eq", "competitor_id", "toast"]]);
    expect(calls[1]).toMatchObject({ payload: { is_selected: false, selected_rank: null } });
    expect(calls[1].filters).toEqual(expect.arrayContaining([["eq", "id", "toast"], ["eq", "set_id", "s1"]]));
  });
  it("keeps it without asking again when the page already knows it was read", async () => {
    const { db, calls } = fakeDb();
    expect(await removeFromSet(db, { setId: "s1", competitorId: "toast", keep: true, ...noWait })).toBe("kept");
    expect(calls.map((c) => `${c.table}.${c.verb}`)).toEqual(["competitors.update"]);
  });
  it("deletes a competitor never read", async () => {
    const { db, calls } = fakeDb({ "social_profiles.select": { data: [], error: null } });
    expect(await removeFromSet(db, { setId: "s1", competitorId: "olo", ...noWait })).toBe("deleted");
    expect(calls.map((c) => `${c.table}.${c.verb}`)).toEqual(["social_profiles.select", "competitors.delete"]);
    expect(calls[1].filters).toEqual(expect.arrayContaining([["eq", "id", "olo"], ["eq", "set_id", "s1"]]));
  });
  it("deletes nothing when the read history cannot be read, and throws", async () => {
    const { db, calls } = fakeDb({ "social_profiles.select": { data: null, error: { code: "42501", message: "denied" } } });
    await expect(removeFromSet(db, { setId: "s1", competitorId: "toast", ...noWait })).rejects.toBeTruthy();
    expect(calls.filter((c) => c.table === "competitors")).toEqual([]);
  });
  it("throws when the change lands on no row, so the page says it is not removed", async () => {
    const { db } = fakeDb({ "social_profiles.select": { data: [{ id: "p1" }], error: null }, "competitors.update": { data: [], error: null } });
    await expect(removeFromSet(db, { setId: "s1", competitorId: "toast", ...noWait })).rejects.toBeTruthy();
  });
});
