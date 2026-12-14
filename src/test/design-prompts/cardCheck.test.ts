// A person's designed card is read back after it is made (14 Dec 2026): Wendover's 24 Dec card came back reading
// "PRESERVING HOMES MATTERS AS MUCH | AS MUCH | MATTERS BUILDING" for "Preserving homes matters as much as building".
import { describe, expect, it, vi } from "vitest";
import { CARD_QUESTION, cardFaults, cardRetryNotes, cardWords, parseCardReading, rereadCard } from "../../../supabase/functions/generate-post-image/cardCheck";
import { FRAME_RETRY_BEFORE_MS } from "../../../supabase/functions/generate-post-image/frameCheck";

const HEADLINE = "Preserving homes matters as much as building";
const IMG = { b64: "first", mime: "image/png" };
const AGAIN = { b64: "second", mime: "image/png" };
const reading = (text: string, broken = false) => ({ text, broken, reason: broken ? "blocks float" : "fine" });

// Image models draw the nouns they are given (noInterfaceWords.test.ts): the notes say what the picture is.
const BANNED = /\bmargins?\b|\bborders?\b|\bposter\b|\bframe[sd]?\b|\binterface\b|\bbuttons?\b|linkedin|\bno\b|\bnot\b|\bnever\b|\bwithout\b|\bavoid\b/i;

describe("reading a card's words", () => {
  it("compares words in capitals, ignoring punctuation and line breaks", () => {
    expect(cardWords("Don't lose\nthe homes, we have!")).toEqual(["DONT", "LOSE", "THE", "HOMES", "WE", "HAVE"]);
    expect(cardFaults(reading("PRESERVING HOMES MATTERS | AS MUCH AS BUILDING"), HEADLINE)).toEqual({ words: false, broken: false });
  });

  it("finds the 24 Dec card's scrambled headline", () => {
    expect(cardFaults(reading("PRESERVING HOMES MATTERS AS MUCH | AS MUCH | MATTERS BUILDING"), HEADLINE).words).toBe(true);
  });

  it("finds a misspelling, a missing word and a repeated headline", () => {
    expect(cardFaults(reading("PRESERVNG HOMES MATTERS AS MUCH AS BUILDING"), HEADLINE).words).toBe(true);
    expect(cardFaults(reading("PRESERVING HOMES MATTERS AS BUILDING"), HEADLINE).words).toBe(true);
    expect(cardFaults(reading(`${HEADLINE} | ${HEADLINE}`), HEADLINE).words).toBe(true);
  });

  it("finds words on a card meant to carry none, and passes a clean one", () => {
    expect(cardFaults(reading("HOME"), null).words).toBe(true);
    expect(cardFaults(reading(""), null)).toEqual({ words: false, broken: false });
  });

  it("reads the checker's answer, and refuses one with no text", () => {
    expect(parseCardReading('Sure: {"text": "A | B", "broken": true, "reason": "fused"}')).toEqual({ text: "A | B", broken: true, reason: "fused" });
    expect(parseCardReading('{"broken": false}')).toBeNull();
    expect(parseCardReading("no json")).toBeNull();
  });

  it("asks for every word in reading order, repeats included, and for broken objects", () => {
    expect(CARD_QUESTION).toMatch(/every word/);
    expect(CARD_QUESTION).toMatch(/reading order/);
    expect(CARD_QUESTION).toMatch(/repeats included/);
    expect(CARD_QUESTION).toMatch(/broken/);
  });
});

describe("what the second card is told", () => {
  it("restates the headline once, or a picture alone, and whole objects, in positive words", () => {
    const words = cardRetryNotes({ words: true, broken: false }, HEADLINE);
    expect(words).toContain(`"${HEADLINE}"`);
    expect(words).toMatch(/exactly once/);
    expect(cardRetryNotes({ words: true, broken: false }, null)).toMatch(/illustration alone/);
    expect(cardRetryNotes({ words: false, broken: true }, HEADLINE)).toMatch(/whole and physically sound/);
    expect(cardRetryNotes({ words: false, broken: false }, HEADLINE)).toBe("");
    for (const n of [words, cardRetryNotes({ words: true, broken: true }, null)]) expect(n.replace(`"${HEADLINE}"`, "")).not.toMatch(BANNED);
  });
});

describe("rereadCard", () => {
  const run = (r: ReturnType<typeof reading> | null, elapsed = 10_000, again: typeof AGAIN | null = AGAIN) => {
    const rerender = vi.fn(async (_notes: string) => again);
    return { rerender, out: rereadCard({ image: IMG, headline: HEADLINE, elapsedMs: () => elapsed, read: async () => r, rerender }) };
  };

  it("keeps a card that reads right", async () => {
    const { rerender, out } = run(reading(HEADLINE));
    expect(await out).toMatchObject({ image: IMG, retried: false, faults: { words: false, broken: false } });
    expect(rerender).not.toHaveBeenCalled();
  });

  it("makes the scrambled card again, telling it the headline once", async () => {
    const { rerender, out } = run(reading("PRESERVING HOMES MATTERS AS MUCH | AS MUCH | MATTERS BUILDING"));
    const r = await out;
    expect(r).toMatchObject({ image: AGAIN, retried: true, faults: { words: true } });
    expect(r.reason).toContain("AS MUCH | MATTERS BUILDING");
    expect(rerender.mock.calls[0][0]).toContain(`"${HEADLINE}"`);
  });

  it("makes a card with broken objects again", async () => {
    const { rerender, out } = run(reading(HEADLINE, true));
    expect(await out).toMatchObject({ image: AGAIN, retried: true });
    expect(rerender.mock.calls[0][0]).toMatch(/physically sound/);
  });

  it("keeps the first card when there is no time left, the second fails, or the check cannot be read", async () => {
    expect(await run(reading("WRONG"), FRAME_RETRY_BEFORE_MS + 1).out).toMatchObject({ image: IMG, retried: false });
    expect(await run(reading("WRONG"), 10_000, null).out).toMatchObject({ image: IMG, retried: false });
    expect(await run(null).out).toMatchObject({ image: IMG, retried: false, faults: null });
    const thrown = await rereadCard({ image: IMG, headline: HEADLINE, elapsedMs: () => 0, read: async () => { throw new Error("429"); }, rerender: vi.fn() });
    expect(thrown).toMatchObject({ image: IMG, retried: false, reason: "check failed: 429" });
  });
});
