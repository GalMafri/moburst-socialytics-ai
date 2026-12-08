import { describe, expect, it } from "vitest";
import { rangeLabel } from "@/lib/calendarExport";

// Hypothesis: "Choose dates" with the same day in From and To (a one-day export) prints the cover's range as
// "Dec 8 to 8, 2026" (rangeLabel keeps only the end day's number when the month matches).
describe("rangeLabel", () => {
  it("names a one-day export as one day", () => {
    expect(rangeLabel("2026-12-08", "2026-12-08")).toBe("Dec 8, 2026");
  });
});
