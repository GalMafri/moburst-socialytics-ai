// @vitest-environment node
// Extend the plan on the person's page is offered only when the plan job
// would find an open date (2 Dec 2026: with the next four weeks planned, the
// press queued a job that ended "No open dates in the next four weeks." and
// the screen showed nothing). The screen counts the open dates with its own
// copy of the job's rule (src/lib/thoughtLeadership.ts, openPlanDates); this
// pins that copy to the job's: the stale pieces it puts aside first, then its
// open slots.
import { describe, expect, it } from "vitest";
import { openSlots, STALE_DAYS } from "../../functions/thought-leadership-jobs/plan/prompt.ts";
import { openPlanDates } from "@/lib/thoughtLeadership";

const DAY = 86_400_000;
type P = { kind: string; status: string; planned_for: string | null; date_passed: boolean };

/** What the plan job does before it counts: an idea or draft dated more than a week back is set aside. */
function serverOpen(cadence: unknown, pieces: P[], now: Date): number {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - STALE_DAYS * DAY).toISOString().slice(0, 10);
  const after = pieces.map((p) => (!p.date_passed && ["idea", "draft"].includes(p.status) && p.planned_for && p.planned_for < cutoff ? { ...p, date_passed: true } : p));
  return openSlots({ cadence }, after, now).length;
}

/** A small seeded random source, so a failure can be repeated. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe("the open dates Extend the plan looks for", () => {
  it("are none when every date in the next four weeks is planned", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    const cadence = { posts_per_week: 2, articles_per_month: 1 };
    const full = openSlots({ cadence }, [], now).map((s) => ({ kind: s.kind, status: "idea", planned_for: s.date, date_passed: false }));
    expect(full.length).toBeGreaterThan(0);
    expect(openPlanDates({ cadence }, full, now)).toBe(0);
    expect(openPlanDates({ cadence }, full.slice(1), now)).toBe(1);
    expect(openPlanDates({ cadence }, [], now)).toBe(full.length);
  });

  it("match the plan job's for any cadence, plan and day", () => {
    const rand = rng(20261202);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
    const STATUSES = ["idea", "drafting", "draft", "waiting_approval", "approved", "published", "discarded"] as const;
    for (let run = 0; run < 400; run++) {
      const now = new Date(Date.UTC(2026, 10, 1) + Math.floor(rand() * 120) * DAY + Math.floor(rand() * DAY));
      const cadence = rand() < 0.1 ? null : { posts_per_week: Math.floor(rand() * 8), articles_per_month: Math.floor(rand() * 5) };
      const pieces: P[] = Array.from({ length: Math.floor(rand() * 14) }, () => ({
        kind: rand() < 0.75 ? "post" : "article",
        status: pick(STATUSES),
        planned_for: rand() < 0.05 ? null : new Date(now.getTime() + (Math.floor(rand() * 45) - 15) * DAY).toISOString().slice(0, 10),
        date_passed: rand() < 0.1,
      }));
      expect(openPlanDates({ cadence }, pieces, now), JSON.stringify({ now, cadence, pieces })).toBe(serverOpen(cadence, pieces, now));
    }
  });
});
