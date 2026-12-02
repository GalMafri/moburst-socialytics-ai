/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, R1-04: the monthly report is built on the newest competitive analysis that passed its checks,
// however many held (complete, not ready) runs are newer, paging as fetchNewestReadyCompetitive does.
import { expect, it } from "vitest";
import { buildSocialPayload } from "../../../functions/_shared/reports/payloads";

const held = (i: number) => ({ id: `held-${i}`, created_at: `2026-11-${String(28 - i).padStart(2, "0")}T00:00:00Z`, report_data: { provider_status: 0, aggregates: { companies: [] } } });
const ready = { id: "ready-sep", created_at: "2026-10-07T00:00:00Z", report_data: { aggregates: { companies: [] } } };
const competitive = [...Array.from({ length: 13 }, (_, i) => held(i)), ready];

function db() {
  return {
    from: (table: string) => {
      let win: [number, number] = [0, Infinity];
      let single = false;
      const q: any = {
        select: () => q, eq: () => q, neq: () => q, order: () => q, in: () => q,
        limit: (n: number) => { win = [0, n - 1]; return q; },
        range: (from: number, to: number) => { win = [from, to]; return q; },
        maybeSingle: () => { single = true; return q; },
        then: (resolve: any, reject: any) => {
          const rows = table === "competitive_reports" ? competitive.slice(win[0], win[1] + 1) : [];
          return Promise.resolve({ data: single ? null : rows, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
}

it("builds the monthly report on the newest ready analysis, however many held runs are newer", async () => {
  const payload = await buildSocialPayload({ supabase: db(), client: { id: "c1", name: "Acme" }, reportId: "r1", range: { start: "2026-11-01", end: "2026-11-30" } });
  expect(payload.competitive_report_id).toBe("ready-sep");
});
