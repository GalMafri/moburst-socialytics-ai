// A person's designed card is read back after it is made (14 Dec 2026).
//
// The image model draws a card's words itself. The prompt gives the exact headline, spelled letter by letter, on at most
// two lines, yet Wendover's 24 Dec card came back as "PRESERVING HOMES MATTERS AS MUCH / AS MUCH / MATTERS BUILDING"
// for "Preserving homes matters as much as building", and the card before it had a house of blocks with pieces fused and
// floating. Nothing looked at a card after it was made: the frame check (frameCheck.ts) is for AI photos only.
//
// Each card is now read once (Claude Haiku, about $0.002, cost feature post.image_check): every word on it in reading
// order, and whether any object is broken. The words are compared in code with the headline (the same words, once, in
// order; none when the card has no headline). A card that is wrong is made once more with the fault restated, when there
// is still time, as a framed photo is.
//
// Kept free of Deno imports so the decision is tested in vitest; index.ts passes in the two calls.

import { FRAME_RETRY_BEFORE_MS, type Rendered } from "./frameCheck.ts";

/** What the vision check is asked. It reads the card; it draws nothing, so it may name anything. */
export const CARD_QUESTION =
  "Read this image.\n\n" +
  "1. Write out every word, letter and number drawn anywhere in it, exactly as drawn (misspellings and repeats included), in reading order: " +
  "top to bottom, then left to right. Separate blocks that are apart from each other with \" | \". Write \"\" when there is none.\n\n" +
  "2. Answer broken=true if any object is physically broken or impossible: parts fused together, pieces floating unsupported, " +
  "a hand with the wrong number of fingers, a shape that melts into another. Answer broken=false when every object is whole and sound.\n\n" +
  'Output exactly this JSON, nothing else:\n{"text": "...", "broken": true | false, "reason": "one short sentence"}';

export interface CardReading {
  text: string;
  broken: boolean;
  reason: string;
}

export function parseCardReading(answer: string): CardReading | null {
  const match = String(answer ?? "").match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const v = JSON.parse(match[0]) as { text?: unknown; broken?: unknown; reason?: unknown };
    if (typeof v.text !== "string") return null;
    return { text: v.text, broken: v.broken === true, reason: typeof v.reason === "string" ? v.reason : "" };
  } catch {
    return null;
  }
}

/** The words of a text for comparison: letters and digits only, in capitals. Apostrophes join ("don't" is one word). */
export function cardWords(text: string): string[] {
  return String(text ?? "").toUpperCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export interface CardFaults {
  /** The words on the card are not the headline's, once and in order (or there are words on a card that has none). */
  words: boolean;
  broken: boolean;
}

export function cardFaults(reading: CardReading, headline: string | null): CardFaults {
  const want = cardWords(headline ?? "");
  const got = cardWords(reading.text);
  return { words: want.join(" ") !== got.join(" "), broken: reading.broken };
}

/**
 * Said to the image model on the second try. Positive only: it says what the picture is, never what to leave out
 * (image models draw the nouns they are given, noInterfaceWords.test.ts).
 */
export function cardRetryNotes(faults: CardFaults, headline: string | null): string {
  const notes: string[] = [];
  if (faults.words) {
    notes.push(headline
      ? `## The headline, once\nThe headline "${headline}" appears exactly once, as a single block of type on one or two lines, read in order from its first word to its last. It is the whole of the type in the picture.`
      : "## A picture alone\nThe picture is the illustration alone: shapes, colour and surfaces, as clean and unmarked as freshly painted wood.");
  }
  if (faults.broken) {
    notes.push("## Whole, sound objects\nEvery object is whole and physically sound: each part rests on or joins another the way it would in life, with clean edges where things meet.");
  }
  return notes.join("\n\n");
}

export interface CardCheckResult {
  image: Rendered;
  faults: CardFaults | null;
  retried: boolean;
  reason: string;
}

/** Reads the card and, when its words or objects are wrong and there is time, makes it once more. Never throws. */
export async function rereadCard(a: {
  image: Rendered;
  headline: string | null;
  elapsedMs: () => number;
  read: (image: Rendered) => Promise<CardReading | null>;
  rerender: (notes: string) => Promise<Rendered | null>;
}): Promise<CardCheckResult> {
  let reading: CardReading | null;
  try {
    reading = await a.read(a.image);
  } catch (e) {
    return { image: a.image, faults: null, retried: false, reason: `check failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!reading) return { image: a.image, faults: null, retried: false, reason: "check failed: unreadable answer" };
  const faults = cardFaults(reading, a.headline);
  const reason = faults.words ? `reads "${reading.text}"${reading.broken ? `; ${reading.reason}` : ""}` : reading.reason;
  const kept = { image: a.image, faults, retried: false, reason };
  if ((!faults.words && !faults.broken) || a.elapsedMs() > FRAME_RETRY_BEFORE_MS) return kept;
  try {
    const again = await a.rerender(cardRetryNotes(faults, a.headline));
    if (again?.b64 && again.mime) return { ...kept, image: again, retried: true };
  } catch (e) {
    console.warn("[generate-post-image] second card failed, keeping the first:", e instanceof Error ? e.message : String(e));
  }
  return kept;
}
