// @vitest-environment node
// The "needs tracking" note on a competitive schedule (report_schedules.
// last_result), left from the RivalIQ days: every set is reported from
// Socialytics' own profile reads since 1 Dec 2026, so the scheduled-jobs
// worker's pass clears the note on every active competitive schedule and
// writes none.
import { describe, expect, it } from "vitest";
import { NEEDS_TRACKING, noteSchedulesTracking } from "../../../functions/run-scheduled-jobs/lifecycle/trackingNote";
import { fakeDb } from "../../support/lifecycleFakeDb";

const WAIT = `${NEEDS_TRACKING}: Tracking for the confirmed competitors has not started.`;
const schedule = (client: string, over: Record<string, unknown> = {}) => ({ id: `sched-${client}`, client_id: client, report_kind: "competitive", is_active: true, next_run_at: "2026-12-07T07:15:00.000Z", last_result: null, ...over });
const noteOf = (db: ReturnType<typeof fakeDb>, id: string) => db.tables.report_schedules.find((s) => s.id === id)!.last_result;

describe("noteSchedulesTracking: the old tracking note, cleared", () => {
  it("clears the note on every active competitive schedule, and touches nothing else", async () => {
    const db = fakeDb({
      report_schedules: [
        schedule("waiting", { last_result: WAIT }),
        schedule("not-covered", { last_result: `${NEEDS_TRACKING}: The RivalIQ landscape linked to X does not hold the confirmed selection.` }),
        schedule("ran", { last_result: "The report ran." }),
        schedule("error", { last_result: "error: Fixture failure" }),
        schedule("none"),
        schedule("paused", { is_active: false, last_result: WAIT }),
        { ...schedule("social"), report_kind: "social", last_result: WAIT },
      ],
    });
    expect(await noteSchedulesTracking(db)).toEqual({ written: 2 });
    expect(noteOf(db, "sched-waiting")).toBeNull();
    expect(noteOf(db, "sched-not-covered")).toBeNull();
    expect(noteOf(db, "sched-ran")).toBe("The report ran.");
    expect(noteOf(db, "sched-error")).toBe("error: Fixture failure");
    expect(noteOf(db, "sched-none")).toBeNull();
    // A paused schedule and a social one are not this pass's.
    expect(noteOf(db, "sched-paused")).toBe(WAIT);
    expect(noteOf(db, "sched-social")).toBe(WAIT);
    // No date is ever moved, and the next pass writes nothing.
    expect(db.tables.report_schedules.every((s) => s.next_run_at === "2026-12-07T07:15:00.000Z")).toBe(true);
    expect(await noteSchedulesTracking(db)).toEqual({ written: 0 });
  });

  it("never writes a note, and never throws when the read fails", async () => {
    const db = fakeDb({ report_schedules: [schedule("a")] });
    expect(await noteSchedulesTracking(db)).toEqual({ written: 0 });
    expect(noteOf(db, "sched-a")).toBeNull();
    const broken = { from: () => { throw new Error("offline"); } };
    expect(await noteSchedulesTracking(broken)).toBeNull();
  });
});
