/**
 * The house logo rule as the design settings card shows it (17 Dec 2026, Lital): the same limits every
 * design's logo is held to (supabase/functions/_shared/lifecycle/designSettings.ts, houseLogoPlacement).
 * src/test/onboarding/logoRule.test.ts fails when the two differ.
 */
export const LOGO_MAX_WIDTH = 0.24;
export const LOGO_MAX_HEIGHT = 0.08;
export const LOGO_MIN_EDGE = 0.06;
const FRAME = { w: 1088, h: 1360 };

/** The logo widths the card offers for a logo of these proportions, in percent of the post's width. */
export function logoWidthRange(logoAspect: number): { min: number; max: number } {
  const aspect = Math.max(0.05, Number.isFinite(logoAspect) ? logoAspect : 1);
  const most = Math.min(LOGO_MAX_WIDTH, (LOGO_MAX_HEIGHT * FRAME.h * aspect) / FRAME.w);
  return { min: Math.round(most * 75 * 10) / 10, max: Math.round(most * 100 * 10) / 10 };
}

/** The smallest distance from the edge the card offers, in percent. */
export const MIN_EDGE_PCT = LOGO_MIN_EDGE * 100;
