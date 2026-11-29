import { describe, expect, it } from "vitest";
import { readChoiceTimes } from "../../../functions/_shared/brand-references/learnStyle.ts";

// deno-lint-ignore no-explicit-any
const dbOf = (rows: any[]): any => ({
  from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: rows, error: null }) }) }),
});

describe("when each pick was chosen", () => {
  // Moburst, 29 Nov 2026: the 2 Nov conversion wrote its own run time on April uploads, so they read as chosen in November.
  it("reads a person's choice time and never the conversion's", async () => {
    const times = await readChoiceTimes(dbOf([
      { path: "c1/a.jpg", chosen_at: "2026-11-02T14:40:16Z", source: "conversion" },
      { path: "c1/b.jpg", chosen_at: "2026-11-27T13:17:39Z", source: "person" },
      { path: "c1/c.jpg", chosen_at: null, source: "person" },
    ]), "c1");
    expect(times).toEqual({ "c1/b.jpg": "2026-11-27T13:17:39Z" });
  });
});
