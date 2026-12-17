import { describe, expect, it } from "vitest";
import * as card from "@/lib/logoRule";
import * as house from "../../../supabase/functions/_shared/lifecycle/designSettings";

// 17 Dec 2026: the design settings card offers only what designs will show. The card and the designs share one rule.
describe("the logo rule on the design settings card", () => {
  it("is the rule every design is held to", () => {
    expect(card.LOGO_MAX_WIDTH).toBe(house.LOGO_MAX_WIDTH);
    expect(card.LOGO_MAX_HEIGHT).toBe(house.LOGO_MAX_HEIGHT);
    expect(card.LOGO_MIN_EDGE).toBe(house.LOGO_MIN_EDGE);
  });
  it("offers the widths a design keeps, for a wide and a compact logo", () => {
    for (const aspect of [701 / 251, 4.4, 1, 0.6]) {
      const { min, max } = card.logoWidthRange(aspect);
      const big = house.houseLogoPlacement({ anchor: "center", width: 0.9, top: 0.1 }, aspect);
      const small = house.houseLogoPlacement({ anchor: "center", width: 0.01, top: 0.1 }, aspect);
      expect(max).toBeCloseTo(big.width * 100, 0);
      expect(min).toBeCloseTo(small.width * 100, 0);
    }
  });
});
