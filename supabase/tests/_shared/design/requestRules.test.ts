import { describe, it, expect } from "vitest";
import { FAILED_PLAN_MINUTES, REQUEST_MAX_MINUTES, canFilm, filmingOutcome, planningStalled, postInstant, requestOverdue, weekDecision } from "../../../functions/_shared/design/requestRules";

const NOW = new Date("2026-10-19T12:00:00Z");
const h = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

describe("postInstant", () => {
  it("reads the posting time in the client's time zone", () => {
    expect(postInstant("2026-10-12", "6:00 PM", "UTC")!.toISOString()).toBe("2026-10-12T18:00:00.000Z");
    expect(postInstant("2026-10-14", "7:15 AM", "UTC")!.toISOString()).toBe("2026-10-14T07:15:00.000Z");
    expect(postInstant("2026-10-14", "12:00 AM", "UTC")!.toISOString()).toBe("2026-10-14T00:00:00.000Z");
    expect(postInstant("2026-10-14", "18:30", "UTC")!.toISOString()).toBe("2026-10-14T18:30:00.000Z");
    // New York is four hours behind UTC in October, five after the clocks change.
    expect(postInstant("2026-10-20", "9:00 AM", "America/New_York")!.toISOString()).toBe("2026-10-20T13:00:00.000Z");
    expect(postInstant("2026-11-10", "9:00 AM", "America/New_York")!.toISOString()).toBe("2026-11-10T14:00:00.000Z");
  });
  it("counts from the start of the day when the time cannot be read, and UTC when the zone is unknown", () => {
    expect(postInstant("2026-10-20", "", "UTC")!.toISOString()).toBe("2026-10-20T00:00:00.000Z");
    expect(postInstant("2026-10-20", "evening", "Not/AZone")!.toISOString()).toBe("2026-10-20T00:00:00.000Z");
    expect(postInstant(null, "9:00 AM", "UTC")).toBeNull();
  });
});

describe("filmingOutcome", () => {
  it("keeps waiting for footage until a day before the post", () => {
    expect(filmingOutcome(h(30), NOW, false)).toBe("keep");
    expect(filmingOutcome(h(23), NOW, false)).toBe("no_footage");
  });
  it("closes once footage arrived, the post passed or the post is gone", () => {
    expect(filmingOutcome(h(30), NOW, true)).toBe("filmed");
    expect(filmingOutcome(h(-1), NOW, false)).toBe("post_passed");
    expect(filmingOutcome(null, NOW, false)).toBe("post_removed");
  });
});

describe("planningStalled", () => {
  it("is true only for a request still planning with nothing new for 30 minutes", () => {
    const at = (m: number) => new Date(NOW.getTime() - m * 60000).toISOString();
    expect(planningStalled({ status: "preparing", stage: "planning", updated_at: at(31) }, NOW)).toBe(true);
    expect(planningStalled({ status: "preparing", stage: "planning", updated_at: at(10) }, NOW)).toBe(false);
    expect(planningStalled({ status: "preparing", stage: "designing", updated_at: at(90) }, NOW)).toBe(false);
    expect(planningStalled({ status: "ready", stage: "planning", updated_at: at(90) }, NOW)).toBe(false);
  });
});

describe("planningStalled after a plan that failed", () => {
  const at = (m: number) => new Date(NOW.getTime() - m * 60000).toISOString();
  const planning = (m: number, error: string | null) => ({ status: "preparing", stage: "planning", updated_at: at(m), error });
  it("plans again 10 minutes after the plan reported its failure", () => {
    expect(FAILED_PLAN_MINUTES).toBe(10);
    expect(planningStalled(planning(11, "The options could not be planned."), NOW)).toBe(true);
    expect(planningStalled(planning(9, "The options could not be planned."), NOW)).toBe(false);
  });
  it("still waits 30 minutes for a plan that has not reported anything, so a slow plan is not paid for twice", () => {
    expect(planningStalled(planning(11, null), NOW)).toBe(false);
    expect(planningStalled(planning(29, null), NOW)).toBe(false);
    expect(planningStalled(planning(31, null), NOW)).toBe(true);
    expect(planningStalled(planning(11, ""), NOW)).toBe(false);
  });
  it("leaves a request that is past planning alone, whatever its error says", () => {
    expect(planningStalled({ status: "preparing", stage: "designing", updated_at: at(90), error: "x" }, NOW)).toBe(false);
    expect(planningStalled({ status: "ready", stage: "planning", updated_at: at(90), error: "x" }, NOW)).toBe(false);
  });
});

describe("requestOverdue", () => {
  const started = (m: number) => new Date(NOW.getTime() - m * 60000).toISOString();
  it("ends a request still being prepared 90 minutes after its preparation began, whatever stage it is in", () => {
    expect(REQUEST_MAX_MINUTES).toBe(90);
    for (const stage of ["planning", "designing", "finishing"]) {
      expect(requestOverdue({ status: "preparing", stage, started_at: started(89), created_at: started(89) }, NOW)).toBe(false);
      expect(requestOverdue({ status: "preparing", stage, started_at: started(90), created_at: started(90) }, NOW)).toBe(true);
      expect(requestOverdue({ status: "preparing", stage, started_at: started(8270), created_at: started(8270) }, NOW)).toBe(true);
    }
  });
  it("counts from when the current preparation began, so a request prepared again gets its own 90 minutes", () => {
    expect(requestOverdue({ status: "preparing", stage: "designing", started_at: started(5), created_at: started(3000) }, NOW)).toBe(false);
  });
  it("leaves every other status alone, however old: a design made, a filming wait, a closed or canceled request", () => {
    for (const status of ["ready", "needs_filming", "closed", "canceled"]) {
      expect(requestOverdue({ status, stage: "ready", started_at: started(5000), created_at: started(5000) }, NOW)).toBe(false);
    }
  });
  it("counts from the creation time when the start time is missing, and ignores a time that cannot be read", () => {
    expect(requestOverdue({ status: "preparing", stage: "designing", started_at: null, created_at: started(120) }, NOW)).toBe(true);
    expect(requestOverdue({ status: "preparing", stage: "designing", started_at: "not a time", created_at: "also not" }, NOW)).toBe(false);
  });
});

describe("weekDecision", () => {
  const created =(hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString();
  it("starts a post never designed, asking first whether a video needs filming", () => {
    expect(weekDecision([], false)).toEqual({ start: true, route: null, askFilming: true });
  });
  it("leaves a post alone while a request is being prepared or waits for footage, and once a design was made", () => {
    expect(weekDecision([{ status: "preparing", created_at: created(1) }], true)).toEqual({ start: false, why: "preparing" });
    expect(weekDecision([{ status: "needs_filming", created_at: created(1) }], true)).toEqual({ start: false, why: "filming" });
    expect(weekDecision([{ status: "ready", created_at: created(1) }], true)).toEqual({ start: false, why: "ready" });
  });
  it("makes a post again at once when its last request ended without a design, the way it was made: no retry timer, a person asked", () => {
    for (const end_reason of ["no_design", "no_progress"]) {
      const ended = { status: "closed", end_reason, ended_at: created(0.1), created_at: created(1), video_route: "posts" };
      expect(weekDecision([ended], false)).toEqual({ start: true, route: "posts", askFilming: false });
    }
  });
  it("makes a post again when its last request is ready but every design it made was deleted or turned down", () => {
    expect(weekDecision([{ status: "ready", created_at: created(1), video_route: "posts" }], false)).toEqual({ start: true, route: "posts", askFilming: false });
  });
  it("makes a post a person stopped, the way it was made", () => {
    expect(weekDecision([{ status: "canceled", created_at: created(1), video_route: null }], true)).toEqual({ start: true, route: null, askFilming: false });
  });
  it("designs a filmed post from the client's posts once its footage did not arrive", () => {
    expect(weekDecision([{ status: "closed", end_reason: "no_footage", ended_at: created(0), created_at: created(48) }], true)).toEqual({ start: true, route: "posts", askFilming: false });
  });
  it("leaves a request that ended for another reason alone", () => {
    for (const end_reason of ["filmed", "post_passed", "post_removed"]) {
      expect(weekDecision([{ status: "closed", end_reason, ended_at: created(0), created_at: created(48) }], true)).toEqual({ start: false, why: "ended" });
    }
  });
  it("goes by the newest request", () => {
    const older = { status: "closed", end_reason: "no_footage", ended_at: created(30), created_at: created(40) };
    const newer = { status: "ready", created_at: created(2) };
    expect(weekDecision([older, newer], true)).toEqual({ start: false, why: "ready" });
    expect(weekDecision([newer, { ...older, created_at: created(1) }], true)).toEqual({ start: true, route: "posts", askFilming: false });
  });
});

describe("canFilm", () => {
  const now = new Date("2026-11-12T10:00:00Z");
  it("lets a video wait for footage while its post is more than a day away", () => {
    expect(canFilm(new Date("2026-11-14T10:00:00Z"), now)).toBe(true);
  });
  it("does not park a video whose post is less than a day away, or already passed", () => {
    expect(canFilm(new Date("2026-11-13T09:00:00Z"), now)).toBe(false);
    expect(canFilm(new Date("2026-11-10T10:00:00Z"), now)).toBe(false);
  });
  it("holds a post whose time is unknown to no date", () => {
    expect(canFilm(null, now)).toBe(true);
  });
});
