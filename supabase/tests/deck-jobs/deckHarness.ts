// A planned deck put on the drawn template, as the job does it: what a person opening it would see.
import { templateRequests } from "../../functions/deck-jobs/deck/template";
import { deckRequests, findArchetypes, unfilled, type DeckPlan } from "../../functions/deck-jobs/deck/fill";
import type { Measure } from "../../functions/deck-jobs/deck/builder";
import { fakePresentation, type FakeSlide } from "../support/fakeSlides";

/** Geist at about half an em a character. */
export const measure: Measure = (text, size) => text.length * 0.5 * size;

export function drawnTemplate(): FakeSlide[] {
  const p = fakePresentation();
  p.apply([...templateRequests((f) => `https://app.example/deck/${f}`), { deleteObject: { objectId: "first" } }]);
  return p.slides;
}

/** The deck's finished slides. Throws when a request is refused or a token is not found. */
export function finished(plan: DeckPlan): FakeSlide[] {
  const p = fakePresentation(drawnTemplate());
  const images = Object.fromEntries(Object.keys(plan.charts).map((k) => [k, `https://signed.example/${k}.png`]));
  const { requests, required } = deckRequests(plan, findArchetypes(p.read()), images);
  const missing = unfilled(required, p.apply(requests));
  if (missing.length) throw new Error(`Not filled: ${missing.join("; ")}`);
  return p.slides;
}

export const textsOf = (s: FakeSlide): string[] => s.elements.filter((e) => e.kind === "text").map((e) => e.text);
/** The titles after the cover, whose title is the client and the kind of deck. */
export const titles = (plan: DeckPlan): string[] => plan.slides.slice(1).map((s) => s.text.title).filter(Boolean);
export const slidesOf = (plan: DeckPlan, title: string) => plan.slides.filter((s) => s.text.title === title);
/** Every text of the slides with a title, in order. */
export const wordsOf = (plan: DeckPlan, title: string): string => slidesOf(plan, title).flatMap((s) => Object.values(s.text)).join("\n");
