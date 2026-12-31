import { describe, expect, it } from "vitest";
import { decide, retryAfterMinutes, rowAfter, type StepRow } from "../../../functions/_shared/lifecycle/policy";

const NOW = new Date("2026-10-20T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const row = (patch: Partial<StepRow>): StepRow => ({
  client_id: "c", step: "design_refs", inputs_key: "k1", status: "done", attempts: 0,
  attempted_at: hoursAgo(1), done_at: hoursAgo(1), next_attempt_at: null, result: null, error: null, ...patch,
});
const policy = { refreshDays: 90, recheckDays: 30 };

describe("decide", () => {
  it("waits quietly while the input does not exist", () => {
    expect(decide(null, null, policy, NOW)).toMatchObject({ due: false, why: "no_input" });
  });
  it("runs a new step, and again when its inputs change", () => {
    expect(decide(null, "k1", policy, NOW)).toMatchObject({ due: true, force: false, why: "new" });
    expect(decide(row({}), "k2", policy, NOW)).toMatchObject({ due: true, why: "inputs_changed" });
  });
  it("leaves a current result alone, and refreshes it after its period", () => {
    expect(decide(row({}), "k1", policy, NOW)).toMatchObject({ due: false, why: "current" });
    expect(decide(row({ done_at: hoursAgo(24 * 91) }), "k1", policy, NOW)).toMatchObject({ due: true, force: true, why: "refresh" });
  });
  // 16 Dec 2026: the daily lifecycle run is at 07:15 UTC and Moburst's weekly check finished on 9 Dec at 07:18:02.
  // Asking for a full seven days left the 16 Dec run three minutes short, so the "weekly" check waited an eighth day.
  it("takes a weekly refresh at the daily run closest to its mark (Moburst, 16 Dec 2026)", () => {
    const weekly = { refreshDays: 7, recheckDays: 7 };
    const done = row({ done_at: "2026-12-09T07:18:02Z", attempted_at: "2026-12-09T07:18:02Z" });
    expect(decide(done, "k1", weekly, new Date("2026-12-16T07:15:00Z"))).toMatchObject({ due: true, force: true, why: "refresh" });
    expect(decide(done, "k1", weekly, new Date("2026-12-15T07:15:00Z"))).toMatchObject({ due: false, why: "current" });
  });
  it("never runs a half-day step hours early", () => {
    const halfDay = { refreshDays: 0.5 };
    expect(decide(row({ done_at: hoursAgo(10) }), "k1", halfDay, NOW)).toMatchObject({ due: false, why: "current" });
    expect(decide(row({ done_at: hoursAgo(11) }), "k1", halfDay, NOW)).toMatchObject({ due: true, why: "refresh" });
  });
  it("takes a weekly recheck at the daily run closest to its time, and never retries a failure much early", () => {
    const waiting = row({ status: "waiting", attempted_at: "2026-12-09T07:18:02Z", next_attempt_at: "2026-12-16T07:18:02Z" });
    expect(decide(waiting, "k1", policy, new Date("2026-12-16T07:15:00Z"))).toMatchObject({ due: true, force: true, why: "recheck" });
    expect(decide(waiting, "k1", policy, new Date("2026-12-15T07:15:00Z"))).toMatchObject({ due: false, why: "later" });
    const failed = row({ status: "failed", attempted_at: "2026-12-16T07:00:00Z", next_attempt_at: "2026-12-16T08:00:00Z" });
    expect(decide(failed, "k1", policy, new Date("2026-12-16T07:10:00Z"))).toMatchObject({ due: false, why: "later" });
  });
  it("retries a failure when its time comes, never before", () => {
    expect(decide(row({ status: "failed", next_attempt_at: hoursAgo(-1) }), "k1", policy, NOW)).toMatchObject({ due: false, why: "later" });
    expect(decide(row({ status: "failed", next_attempt_at: hoursAgo(0.1) }), "k1", policy, NOW)).toMatchObject({ due: true, force: true, why: "retry" });
  });
  it("rechecks a wait for more data, and leaves a wait for an input to the input", () => {
    expect(decide(row({ status: "waiting", next_attempt_at: hoursAgo(1) }), "k1", policy, NOW)).toMatchObject({ due: true, why: "recheck" });
    expect(decide(row({ status: "waiting", next_attempt_at: null }), "k1", policy, NOW)).toMatchObject({ due: false, why: "later" });
  });
  it("never doubles a live run, and restarts one that died", () => {
    expect(decide(row({ status: "running", attempted_at: hoursAgo(0.1) }), "k1", policy, NOW)).toMatchObject({ due: false, why: "running" });
    expect(decide(row({ status: "running", attempted_at: hoursAgo(1) }), "k1", policy, NOW)).toMatchObject({ due: true, why: "stale_run" });
  });
});

describe("rowAfter", () => {
  const base = { client_id: "c", step: "design_refs", inputs_key: "k1" };
  it("keeps the earlier work on a failure, but never what the earlier wait waited for", () => {
    // QA 22 Nov 2026 (P39-01): a failed tracking row kept saying it waited for a free plan place.
    const waited = row({ status: "running", result: { set_id: "s1", waiting_for: "rivaliq_full" } });
    const failed = rowAfter(waited, base, { status: "failed", error: "down" }, NOW);
    expect(failed.result).toEqual({ set_id: "s1" });
    expect(rowAfter(waited, base, { status: "failed", error: "down", result: { set_id: "s1", waiting_for: "x" } }, NOW).result).toEqual({ set_id: "s1" });
  });
  it("backs off on repeated failures with the same inputs, through the running mark", () => {
    const first = rowAfter(null, base, { status: "failed", error: "down" }, NOW);
    expect(first.attempts).toBe(1);
    expect(Date.parse(first.next_attempt_at!) - NOW.getTime()).toBe(retryAfterMinutes(1) * 60_000);
    const marked = { ...first, status: "running" as const };
    const second = rowAfter(marked, base, { status: "failed", error: "down" }, NOW);
    expect(second.attempts).toBe(2);
    expect(Date.parse(second.next_attempt_at!) - NOW.getTime()).toBe(retryAfterMinutes(2) * 60_000);
  });
  it("keeps backing off when each try runs in stages (Moburst and Bader Law, Dec 2026: a strategy that failed was written again every hour)", () => {
    // write -> check -> fix are waits a minute apart; the failure that ends them is still the next one in a row.
    const staged = (from: StepRow | null) => {
      const writing = rowAfter(from, base, { status: "waiting", reason: "in_progress", recheckMinutes: 1, result: { phase: "check" } }, NOW);
      expect(writing.error).toBeNull();
      return rowAfter({ ...writing, status: "running" }, base, { status: "failed", error: "did not meet the rules" }, NOW);
    };
    const first = staged(null);
    const second = staged(first);
    const third = staged(second);
    const fourth = staged(third);
    expect([first, second, third, fourth].map((r) => r.attempts)).toEqual([1, 2, 3, 4]);
    expect(Date.parse(fourth.next_attempt_at!) - NOW.getTime()).toBe(7 * 24 * 60 * 60_000);
  });
  it("starts counting again after a wait for data that was not there", () => {
    const failed = rowAfter(null, base, { status: "failed", error: "down" }, NOW);
    const waited = rowAfter(failed, base, { status: "waiting", reason: "posts", recheckDays: 7 }, NOW);
    expect(rowAfter(waited, base, { status: "failed", error: "down" }, NOW).attempts).toBe(1);
  });
  it("keeps retrying weekly, never gives up", () => {
    expect(retryAfterMinutes(9)).toBe(7 * 24 * 60);
  });
  it("starts counting again when the inputs change, and clears on success", () => {
    const failed = rowAfter(null, base, { status: "failed", error: "down" }, NOW);
    expect(rowAfter(failed, { ...base, inputs_key: "k2" }, { status: "failed", error: "down" }, NOW).attempts).toBe(1);
    const ok = rowAfter(failed, base, { status: "done", result: { references: 8 } }, NOW);
    expect(ok).toMatchObject({ status: "done", attempts: 0, error: null, next_attempt_at: null });
  });
  it("keeps the result a failure hands back, whatever inputs it was made on, and loses it otherwise when the inputs changed", () => {
    const ok = rowAfter(null, base, { status: "done", result: { references: 8 } }, NOW);
    const moved = { ...base, inputs_key: "k2" };
    // The lifecycle's own rule: a failure under changed inputs starts with nothing.
    expect(rowAfter(ok, moved, { status: "failed", error: "down" }, NOW).result).toBeNull();
    // A step whose failure came before any work of its own hands the row's work back, and it stays.
    const kept = rowAfter(ok, moved, { status: "failed", error: "down", result: { references: 8, carried_over: true } }, NOW);
    expect(kept).toMatchObject({ status: "failed", inputs_key: "k2", attempts: 1, done_at: null, result: { references: 8, carried_over: true } });
    expect(Date.parse(kept.next_attempt_at!) - NOW.getTime()).toBe(retryAfterMinutes(1) * 60_000);
    // The count of failures goes on from it as from any failure.
    expect(rowAfter(kept, moved, { status: "failed", error: "down", result: kept.result! }, NOW)).toMatchObject({ attempts: 2, result: { references: 8 } });
  });
  it("keeps the last good result while waiting or failing on the same inputs", () => {
    const ok = rowAfter(null, base, { status: "done", result: { references: 8 } }, NOW);
    expect(rowAfter(ok, base, { status: "waiting", reason: "designed_posts", recheckDays: 30 }, NOW).result).toMatchObject({ references: 8, waiting_for: "designed_posts" });
    expect(rowAfter(ok, base, { status: "failed", error: "down" }, NOW).result).toMatchObject({ references: 8 });
  });
  it("dates a reused result by when it was produced, never in the future", () => {
    expect(rowAfter(null, base, { status: "done", result: {}, doneAt: "2026-10-13T11:35:30.496Z" }, NOW).done_at).toBe("2026-10-13T11:35:30.496Z");
    expect(rowAfter(null, base, { status: "done", result: {}, doneAt: "2027-01-01T00:00:00Z" }, NOW).done_at).toBe(NOW.toISOString());
  });
});

describe("rechecks in minutes", () => {
  it("looks again in minutes at work under way elsewhere, and keeps what the run stored so far", () => {
    const base = { client_id: "c", step: "competitors", inputs_key: "k1" };
    const w = rowAfter(null, base, { status: "waiting", reason: "in_progress", recheckMinutes: 1, result: { draft_set_id: "d1" } }, NOW);
    expect(Date.parse(w.next_attempt_at!) - NOW.getTime()).toBe(60_000);
    expect(w.result).toEqual({ draft_set_id: "d1", waiting_for: "in_progress" });
    expect(decide(w, "k1", { }, new Date(NOW.getTime() + 61_000))).toMatchObject({ due: true, why: "recheck" });
  });
});
