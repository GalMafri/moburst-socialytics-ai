// @vitest-environment node
// Lital, 1 Dec 2026: the weekly plan's rhythm follows the content strategy
// (evidence.ts resolveRhythm). The strategy's writer reads the same gather for
// its cadence, so it must leave the strategy out: a strategy written from the
// rhythm the last strategy set would only ever repeat itself.
import { describe, expect, it, vi } from "vitest";

const gatherEvidence = vi.fn(async () => ({ own: [] }));
vi.mock("../../../functions/_shared/calendar/runWeek.ts", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/calendar/runWeek.ts")>()),
  gatherEvidence,
}));

const { liveStrategyIO } = await import("../../../functions/_shared/strategy/write");

describe("the strategy's writer", () => {
  it("gathers the calendar's evidence with the strategy left out", async () => {
    const now = new Date("2026-12-01T07:00:00Z");
    await liveStrategyIO(async () => "").gather({}, { id: "epic" }, now);
    expect(gatherEvidence).toHaveBeenCalledWith({}, { id: "epic" }, now, { strategy: false });
  });
});
