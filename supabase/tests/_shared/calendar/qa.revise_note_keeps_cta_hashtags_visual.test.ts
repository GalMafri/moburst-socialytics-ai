// QA 2 Dec 2026, C2-03: "Revise this week" with a note (scope "untouched") rewrites each untouched post's copy.
// The prompt shows each post's hashtags, CTA and Visual line as they stand, and a field the reply leaves out keeps
// its stored value: a note like "less formal" never blanks a post's hashtags, CTA or the Visual line a design is
// made from.
import { afterAll, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ anthropic: vi.fn() }));
vi.mock("../../../functions/_shared/anthropic.ts", () => ({ anthropicMessages: m.anthropic }));
vi.mock("../../../functions/_shared/voice/load.ts", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/voice/load.ts")>()),
  loadClientVoice: async () => ({ brand: "Pay The Pyper", preferences: [], social: null, briefTone: null }),
}));

import { runWeekRevise, type WeekJob } from "../../../functions/_shared/calendar/runWeek";

vi.stubGlobal("Deno", { env: { get: (n: string) => (n === "ANTHROPIC_API_KEY" ? "test" : undefined) } });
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
      q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: rows, error: null, count: rows.length }).then(ok, bad);
      return q;
    },
  };
}

const NOW = new Date("2026-10-19T07:15:00Z");
const CLIENT = { id: "ptp", name: "Pay The Pyper", timezone: "America/New_York", primary_platforms: ["Instagram"], posting_rhythm: null, content_pillars: [], geo: "US", language: "en" };
const plan = { id: "plan-1", client_id: "ptp", week_start: "2026-10-26", status: "ready", revisions: [], moments: { kept: [], dropped: [] }, pending_revision: { note: "Less formal", by: "u1", at: "2026-10-19T07:00:00Z", scope: "untouched" } };
const post = { id: "p1", post_key: "post:p1", plan_id: "plan-1", client_id: "ptp", post_date: "2026-10-27", platform: "Instagram", format: "image", pillar: null, copy: "Join our league this fall.", hashtags: ["#beerleague", "#hockey"], cta: "Book a tryout", visual_direction: "A captain lifting the cup on a dark rink", reasons: [], touched_at: null, story_of: null };
const job: WeekJob = { id: "j", kind: "week_revise", client_id: "ptp", occurrence: "2026-10-26T00:00:00Z", attempts: 1, max_attempts: 3 };

it("a note that only changes the tone keeps the post's hashtags, CTA and Visual line", async () => {
  m.anthropic.mockResolvedValue({ text: JSON.stringify({ posts: [{ id: "p1", copy: "Hey captains, the fall league is calling." }] }), raw: {} });
  const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], calendar_posts: [post] });
  expect((await runWeekRevise(db, job, NOW)).status).toBe("done");
  const patch = db.writes.find((w) => w.table === "calendar_posts" && w.op === "update")?.value as Record<string, unknown>;
  expect(patch.copy).toBe("Hey captains, the fall league is calling.");
  expect(patch).toMatchObject({ hashtags: ["#beerleague", "#hockey"], cta: "Book a tryout", visual_direction: "A captain lifting the cup on a dark rink" });
});
