// supabase/functions/_shared/design/logoSpot.ts
//
// A logo spot chosen for one design on Regenerate (team sync, 2 Dec 2026,
// Sinéad: moving the logo on one design, from the bottom to the top, by
// asking for it on Regenerate did nothing). The request keeps the spot
// (design_requests.logo_spot); each of its design jobs puts the logo there in
// place of the client's own spot (canva/jobs.ts startOption, through
// lifecycle/designSettings.ts placementAt), so the canvas, the search for the
// drawn logo and the stamp all follow it. Client setup's own spot is never
// changed. Free of Deno and network imports: the functions and the screen
// import it alike.

/** The six spots, as the design settings name them (canva/options.ts LOGO_SPOTS; a test keeps the two equal). */
export const SPOTS = ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"] as const;
export type ChosenSpot = typeof SPOTS[number];

const WORDS: Record<ChosenSpot, string> = {
  "top-left": "top left", "top-center": "top centre", "top-right": "top right",
  "bottom-left": "bottom left", "bottom-center": "bottom centre", "bottom-right": "bottom right",
};

/** A spot in plain words: "top centre". */
export function spotWords(spot: ChosenSpot): string {
  return WORDS[spot];
}

/** One of the six spots, or null for anything else (no choice: the client's own spot). */
export function cleanLogoSpot(value: unknown): ChosenSpot | null {
  return typeof value === "string" && (SPOTS as readonly string[]).includes(value) ? value as ChosenSpot : null;
}

/**
 * The spot a note clearly names for the logo, or null. Only a sentence that
 * names the logo is read; where it says where the logo comes from ("from the
 * bottom"), that place is left out. It must name one height (top or bottom)
 * and at most one side; a height alone is the centre. A sentence that says
 * where the logo should not go names nothing.
 */
export function spotFromNote(note: string | null | undefined): ChosenSpot | null {
  const sentences = String(note ?? "").toLowerCase().split(/[.!?;\n]+/).filter((s) => /\blogo\b/.test(s));
  const found = new Set<ChosenSpot>();
  for (const sentence of sentences) {
    if (/\b(not|no|never|don'?t|doesn'?t|avoid|instead)\b/.test(sentence)) return null;
    // "from the bottom" and "from the top-right" name where the logo is now, not where it goes.
    const s = sentence.replace(/\bfrom (?:the )?(?:top|bottom|upper|lower)?[\s-]*(?:left|right|cent(?:er|re)|middle)?(?:[\s-]*(?:hand )?(?:side|corner))?/g, " ");
    const heights = new Set<string>();
    if (/\b(top|upper)\b/.test(s)) heights.add("top");
    if (/\b(bottom|lower)\b/.test(s)) heights.add("bottom");
    const sides = new Set<string>();
    if (/\bleft\b/.test(s)) sides.add("left");
    if (/\bright\b/.test(s)) sides.add("right");
    if (/\b(cent(er|re)|middle)\b/.test(s)) sides.add("center");
    if (heights.size !== 1 || sides.size > 1) continue;
    found.add(`${[...heights][0]}-${[...sides][0] ?? "center"}` as ChosenSpot);
  }
  return found.size === 1 ? [...found][0] : null;
}
