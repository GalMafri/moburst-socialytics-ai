// @vitest-environment node
// Extend the plan on the person's page is offered only when the plan job
// would plan a date (2 Dec 2026: with the next four weeks planned, the press
// queued a job that ended "No open dates in the next four weeks." and the
// screen showed nothing). The screen works the dates out with its own copy of
// the job's rule (src/lib/thoughtLeadership.ts, planDates); this pins that copy
// to the job's (planJob.ts): the stale pieces it puts aside first, its open
// slots, and for a short posting history (fewer than THIN_POSTS posts with
// text) at most THIN_PIECES pieces in the window.
import { describe, expect, it } from "vitest";
import { openSlots, piecesInWindow, spreadSlots, STALE_DAYS, THIN_PIECES, THIN_POSTS } from "../../functions/thought-leadership-jobs/plan/prompt.ts";
import { planDates, THIN_PIECES as SCREEN_THIN_PIECES, THIN_POSTS as SCREEN_THIN_POSTS } from "@/lib/thoughtLeadership";

const DAY = 86_400_000;
type P = { kind: string; status: string; planned_for: string | null; date_passed: boolean };

/** What the plan job does (planJob.ts, runTlPlan): set aside stale pieces, find the open slots, cap a thin history. */
function job(cadence: unknown, pieces: P[], posts: number, now: Date): { open: number; dates: number } {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - STALE_DAYS * DAY).toISOString().slice(0, 10);
  const mine = pieces.map((p) => (!p.date_passed && ["idea", "draft"].includes(p.status) && p.planned_for && p.planned_for < cutoff ? { ...p, date_passed: true } : p));
  const open = openSlots({ cadence }, mine, now);
  const slots = posts < THIN_POSTS ? spreadSlots(open, THIN_PIECES - piecesInWindow(mine, now)) : open;
  return { open: open.length, dates: slots.length };
}

/** A small seeded random source, so a failure can be repeated. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe("the dates Extend the plan would plan", () => {
  it("use the job's own thresholds", () => {
    expect(SCREEN_THIN_POSTS).toBe(THIN_POSTS);
    expect(SCREEN_THIN_PIECES).toBe(THIN_PIECES);
  });

  it("are none when every date in the next four weeks is planned", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    const cadence = { posts_per_week: 2, articles_per_month: 1 };
    const full = openSlots({ cadence }, [], now).map((s) => ({ kind: s.kind, status: "idea", planned_for: s.date, date_passed: false }));
    expect(full.length).toBeGreaterThan(0);
    expect(planDates({ cadence }, full, 40, now)).toEqual({ open: 0, dates: 0 });
    expect(planDates({ cadence }, full.slice(1), 40, now)).toEqual({ open: 1, dates: 1 });
    expect(planDates({ cadence }, [], 40, now)).toEqual({ open: full.length, dates: full.length });
  });

  it("are none for a short history whose window already holds its pieces, though dates are open (Neria: 3 posts, 9 pieces)", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    const cadence = { posts_per_week: 2, articles_per_month: 1 };
    const slots = openSlots({ cadence }, [], now);
    // Nine pieces, one of them past, and one date still open in the window.
    const nine: P[] = [
      { kind: "post", status: "draft", planned_for: "2026-11-30", date_passed: false },
      ...slots.slice(1).map((s) => ({ kind: s.kind, status: "idea", planned_for: s.date, date_passed: false })),
    ];
    expect(nine).toHaveLength(9);
    expect(job(cadence, nine, 3, now)).toEqual({ open: 1, dates: 0 });
    expect(planDates({ cadence }, nine, 3, now)).toEqual({ open: 1, dates: 0 });
    // With a full history the open date is planned.
    expect(planDates({ cadence }, nine, THIN_POSTS, now)).toEqual({ open: 1, dates: 1 });
    // A short history with room: up to THIN_PIECES in the window.
    expect(planDates({ cadence }, nine.slice(0, 3), 3, now)).toEqual(job(cadence, nine.slice(0, 3), 3, now));
  });

  // QA 2 Dec 2026, T2-01: a week already holding the cadence's posts has no open date, on screen as in the job.
  it("are none after the cadence is lowered below what each week holds", () => {
    const now = new Date("2026-11-30T09:00:00.000Z");
    const mwf: P[] = ["2026-12-02", "2026-12-04", "2026-12-07", "2026-12-09", "2026-12-11", "2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21", "2026-12-23", "2026-12-25", "2026-12-28"]
      .map((d) => ({ kind: "post", status: "idea", planned_for: d, date_passed: false }));
    expect(planDates({ cadence: { posts_per_week: 2, articles_per_month: 0 } }, mwf, 40, now)).toEqual({ open: 0, dates: 0 });
  });

  it("match the plan job's for any cadence, plan, posting history and day", () => {
    const rand = rng(20261202);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
    const STATUSES = ["idea", "drafting", "draft", "waiting_approval", "approved", "published", "discarded"] as const;
    for (let run = 0; run < 600; run++) {
      const now = new Date(Date.UTC(2026, 10, 1) + Math.floor(rand() * 120) * DAY + Math.floor(rand() * DAY));
      const cadence = rand() < 0.1 ? null : { posts_per_week: Math.floor(rand() * 8), articles_per_month: Math.floor(rand() * 5) };
      const posts = Math.floor(rand() * (THIN_POSTS * 2));
      const pieces: P[] = Array.from({ length: Math.floor(rand() * 14) }, () => ({
        kind: rand() < 0.75 ? "post" : "article",
        status: pick(STATUSES),
        planned_for: rand() < 0.05 ? null : new Date(now.getTime() + (Math.floor(rand() * 45) - 15) * DAY).toISOString().slice(0, 10),
        date_passed: rand() < 0.1,
      }));
      expect(planDates({ cadence }, pieces, posts, now), JSON.stringify({ now, cadence, posts, pieces })).toEqual(job(cadence, pieces, posts, now));
    }
  });
});
