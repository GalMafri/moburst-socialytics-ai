// QA 2 Dec 2026, C2-01: a post a person moved (Move updates only post_date and touched_at) from one week into
// the next keeps the plan_id of the week it was planned in. When the next week is planned, that post is on the
// calendar: it is shown to the planner as already there and counts toward its platform's posts, so the week
// keeps its rhythm. Harness copied from runWeek.test.ts.
import { afterAll, afterEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ anthropic: vi.fn(), owned: vi.fn() }));
vi.mock("../../../functions/_shared/anthropic.ts", () => ({ anthropicMessages: m.anthropic }));
vi.mock("../../../functions/_shared/competitive/ownedSource.ts", () => ({ collectOwnedCompetitive: m.owned }));
vi.mock("../../../functions/_shared/voice/load.ts", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/voice/load.ts")>()),
  loadClientVoice: async () => ({ brand: "Pay The Pyper", preferences: [], social: null, briefTone: null }),
}));

import { runWeekPlan, type WeekJob } from "../../../functions/_shared/calendar/runWeek";

vi.stubGlobal("Deno", { env: { get: (n: string) => (n === "ANTHROPIC_API_KEY" ? "test" : undefined) } });
afterEach(() => vi.clearAllMocks());
afterAll(() => vi.unstubAllGlobals());

function fakeDb(tables: Record<string, unknown[]>) {
  const writes: Array<{ table: string; op: string; value: unknown }> = [];
  return {
    writes,
    rpc: async () => ({ data: false, error: null }),
    from(table: string) {
      let rows = tables[table] ?? [];
      // deno-lint-ignore no-explicit-any
      const q: any = {};
      for (const n of ["select", "neq", "in", "gte", "lte", "lt", "order", "limit", "not", "or", "range", "contains"]) q[n] = () => q;
      q.eq = (c: string, v: unknown) => { rows = rows.filter((r) => !(c in (r as object)) || (r as Record<string, unknown>)[c] === v); return q; };
      q.is = (c: string, v: unknown) => { if (v === null) rows = rows.filter((r) => (r as Record<string, unknown>)[c] == null); return q; };
      for (const op of ["update", "insert", "upsert", "delete"]) q[op] = (value: unknown) => { writes.push({ table, op, value }); return q; };
      q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      q.single = q.maybeSingle;
      q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: rows, error: null, count: rows.length }).then(ok, bad);
      return q;
    },
  };
}

const NOW = new Date("2026-10-19T07:15:00Z");
// Staff set Instagram to 2 posts a week.
const CLIENT = { id: "ptp", name: "Pay The Pyper", timezone: "America/New_York", primary_platforms: ["Instagram"], posting_rhythm: { instagram: 2 }, content_pillars: [], geo: "US", language: "en" };
const job: WeekJob = { id: "j", kind: "week_plan", client_id: "ptp", occurrence: "2026-10-26T00:00:00Z", attempts: 1, max_attempts: 3 };
const plan = { id: "plan-1", client_id: "ptp", week_start: "2026-10-26", status: "queued", requested_by: null, moments: { kept: [], dropped: [] } };
// Planned for the week of 19 Oct (plan-0), moved by a person to Wednesday 28 Oct.
const moved = { id: "mv", client_id: "ptp", post_key: "post:mv", plan_id: "plan-0", post_date: "2026-10-28", platform: "Instagram", format: "image", copy: "Moved here by the team: our league night recap.", touched_at: "2026-10-18T12:00:00Z" };

it("a post moved into the week counts toward Instagram's 2 posts and is shown to the planner", async () => {
  m.owned.mockResolvedValue({ coverage: "not_connected", profiles: [], posts: [] });
  m.anthropic.mockResolvedValue({ text: JSON.stringify({ posts: [
    { date: "2026-10-27", platform: "Instagram", copy: "Tuesday captains post.", reason_type: "performance", evidence_ids: [] },
    { date: "2026-10-30", platform: "Instagram", copy: "Friday captains post.", reason_type: "performance", evidence_ids: [] },
  ] }), raw: {} });
  const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], calendar_posts: [moved] });
  expect((await runWeekPlan(db, job, NOW)).status).toBe("done");
  const rows = (db.writes.find((w) => w.table === "calendar_posts" && w.op === "insert")?.value ?? []) as Array<Record<string, unknown>>;
  // 2 a week on Instagram, 1 already there: 1 new feed post.
  expect(rows.filter((r) => r.format !== "Story")).toHaveLength(1);
  expect(m.anthropic.mock.calls[0][0].body.messages[0].content).toContain("Moved here by the team");
});
