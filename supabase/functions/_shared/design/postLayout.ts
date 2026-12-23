// The reader returns a code only. Never feed lettering or model explanations back to the generator.
const corrections = {
  clipped: "Move the full text group inward. Leave all letters and punctuation comfortably inside the safe area.",
  overlap: "Separate the copy from the logo and subject. Give each line and each label more room.",
  misaligned: "Realign related lines to one guide and keep equal padding and baselines across repeated elements.",
  low_contrast: "Move the text onto an uncluttered area with strong light and dark separation.",
  too_small: "Enlarge the smallest words and simplify the illustration so the text fits.",
  bad_break: "Reflow whole phrases. Keep names, amounts and units together and balance the last line.",
};
export type Layout = "clear" | keyof typeof corrections;
export function isLayout(value: unknown): value is Layout {
  return typeof value === "string" && (value === "clear" || Object.prototype.hasOwnProperty.call(corrections, value));
}

export const layoutQuestion = 'For the post copy and labels, give the most serious visible issue in "layout". ' +
  'Use clipped for missing letter edges or text cut by the frame, overlap for colliding letters or objects obscuring text, ' +
  'misaligned for visibly drifting edges within one text block or uneven rows or padding in a repeated grid, ' +
  'low_contrast for text lost against the image, too_small for text unreadable at phone size, bad_break for a split word, amount or stranded connector. ' +
  'Allow intentional offsets, separate groups, display lettering and deliberate single-word emphasis. Use clear when none applies. ';

function correction(history: unknown): string {
  const last = Array.isArray(history) ? history[history.length - 1] : null;
  if (typeof last !== "string") return "";
  if (last.startsWith("layout: ")) {
    const [code, extra] = last.slice("layout: ".length).split(" + ");
    if (isLayout(code) && code !== "clear") {
      const other = extra === "empty" || extra === "scene" || extra === "words" ? correction([extra + ":"]) : "";
      return [corrections[code], other].filter(Boolean).join(" ");
    }
  }
  if (last.startsWith("ground:") || last.startsWith("logo's place:")) {
    return "Extend the canvas background color through the logo area and move all competing detail away from it.";
  }
  if (last.startsWith("words:")) return "Set each exact phrase once, including its punctuation, within the safe area. Simplify the artwork to leave more room.";
  if (last.startsWith("scene:")) return "Use plain objects without printed lettering.";
  if (last.startsWith("empty:")) return "Remove empty panels and placeholder lines. Use a simpler composition.";
  return "";
}

export function typeDirection(background?: string, history?: unknown): string {
  const ground = background && /^#[a-f0-9]{6}$/i.test(background) ? " (" + background + ")" : "";
  const fix = correction(history);
  return "Match the reference typography. Use one dominant headline, with supporting copy clearly legible at phone size. " +
    "Give related lines a common left edge or a shared center axis. Keep grid gutters, baselines and inner padding even. " +
    "Break lines at natural phrases, keeping names and amounts together. Keep all letters at least 6% inside the frame and within any stricter safe band. " +
    "Place copy on quiet, high-contrast areas. Carry the canvas background" + ground + " naturally through the logo area with breathing room, without a box or badge. " +
    (fix ? "Correction for this attempt. " + fix + " " : "");
}
