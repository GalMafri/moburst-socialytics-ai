/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-01: on the 7th the scheduled monthly social dispatch can wait for the paired competitive
// analysis (dispatch.ts, status "waiting") before it makes its reports row. A person who presses "Run monthly
// report" in that window is answered by that scheduled run: nothing new is queued, so the month is never made
// (and paid for) twice. A scheduled job carries no kind of its own: it is its schedule's report_kind.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, inserted: [] as any[] }));
vi.mock("../../functions/_shared/supabase.ts", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    rpc: async (name: string) => ({ data: name !== "client_strategy_only", error: null }),
    from: (table: string) => {
      const tests: Array<(r: any) => boolean> = [];
      // "payload->>kind" reads a JSON field; "report_schedules.report_kind" an embedded row's column.
      const get = (r: any, k: string) => (k.includes("->>") ? r[k.split("->>")[0]]?.[k.split("->>")[1]]
        : k.includes(".") ? r[k.split(".")[0]]?.[k.split(".")[1]] : r[k]);
      const rows = () => (db.tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
      const q: any = {
        select: () => q, order: () => q, limit: () => q, gt: () => q,
        eq: (k: string, v: unknown) => { tests.push((r) => String(get(r, k)) === String(v)); return q; },
        is: (k: string, v: unknown) => { tests.push((r) => (get(r, k) ?? null) === v); return q; },
        in: (k: string, vs: unknown[]) => { tests.push((r) => vs.includes(get(r, k))); return q; },
        insert: (row: any) => { db.inserted.push(row); return q; },
        single: async () => ({ data: { id: "manual-job", created_at: "2026-12-07T07:30:00Z" }, error: null }),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      };
      return q;
    },
  }),
}));

let handler: (req: Request) => Promise<Response>;
const scheduled = (kind: string) => ({
  id: "sched-social", kind: "dispatch", client_id: "c1", schedule_id: "s-social", occurrence: "2026-12-07T07:15:00Z",
  status: "waiting", payload: {}, result: null, report_id: null, created_at: "2026-12-07T07:15:02Z",
  report_schedules: { report_kind: kind, range_mode: "previous_month" },
});
beforeEach(async () => {
  db.inserted = [];
  db.tables = {
    clients: [{ id: "c1", name: "Acme", archived_at: null, timezone: "Asia/Jerusalem" }],
    // The 7 Dec scheduled social run: claimed, waiting for the competitive analysis, no reports row yet.
    scheduled_jobs: [scheduled("social")],
    reports: [],
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T07:30:00Z"));
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "https://p.supabase.co" : k === "SOCIALYTICS_N8N_SECRET" ? undefined : "k") }, serve: (h: typeof handler) => { handler = h; } });
  vi.resetModules();
  await import("../../functions/run-report/index.ts");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const ask = (kind = "social", range = { date_range_start: "2026-11-01", date_range_end: "2026-11-30" }) =>
  handler(new Request("https://f/run-report", { method: "POST", headers: { Authorization: "Bearer abc.def.ghi" },
    body: JSON.stringify({ client_id: "c1", kind, ...range }) }));

it("a manual monthly run is not queued beside the client's scheduled run that is waiting to start", async () => {
  const res = await ask();
  expect(res.status).toBe(200);
  expect(db.inserted).toEqual([]);
  const body = await res.json();
  expect(body).toMatchObject({ job_id: "sched-social", scheduled: true, range: { start: "2026-11-01", end: "2026-11-30" } });
});

it("a scheduled run of the other kind does not answer the request", async () => {
  db.tables.scheduled_jobs = [scheduled("competitive")];
  const res = await ask();
  expect(res.status).toBe(200);
  expect(db.inserted).toHaveLength(1);
});
