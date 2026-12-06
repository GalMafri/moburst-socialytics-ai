// supabase/functions/_shared/design-prompts/personLook.ts
//
// generate-post-image's opt-in person look (spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.7). A
// call with person_id makes an image for a thought leadership person: the
// function loads the person itself (a caller never passes reference paths),
// checks the person belongs to the call's client, and uses the graphic style
// the person's learning stored (tl_people.look, written by
// thought-leadership/learn/learnJob.ts) in place of the client's. A person
// with no look uses the company's look. Either way the image shows no
// realistic people, faces or events.

import type { DesignStyleSynthesis } from "./flattenSynthesis.ts";

/** What resolveBrandContext takes in place of the client's synthesis and references. */
export interface PersonLookInput {
  synthesis: DesignStyleSynthesis;
  /** Only the images the learning kept as graphics, in the design-references bucket. */
  referencePaths: string[];
}

/** The stable code of the refusal of a client whose synthesis is from the first reference pipeline. */
export const REFERENCE_PIPELINE_V1 = "reference_pipeline_v1";

/** Added to every person image's prompt. */
export const NO_PEOPLE_RULE =
  "This image shows no realistic people, faces or events: no photographs or lifelike renderings of anyone, real or invented. " +
  "Show the idea through objects, shapes, space and light, in the person's own medium.";

/**
 * What a person's reference images are, said before them (in place of the
 * calendar's "the client's own published designs"): the person's own posts,
 * whose design language the image keeps, while this post's idea decides what
 * is shown, so the person's images differ from post to post.
 */
export const PERSON_REFERENCES_NOTE =
  "These are images from this person's own LinkedIn posts: they are the brand here. Keep their design language (typography, colour, " +
  "surfaces, how type and image share the canvas) so the new image looks like it came from the same person. Do not repeat their objects, " +
  "scenes, metaphors or words: this post has its own idea, and the image shows THAT idea with a visual made for it. " +
  "Ignore any logo, monogram, watermark or lockup you see in them: this image has none.";

/** The style of a person's image while the person has no look of their own: neutral, and never the company's. */
export const NEUTRAL_PERSON_STYLE =
  "## Style\nThis person has no visual history yet. Use a clean, neutral editorial style: a light or soft-toned ground, one restrained accent colour, " +
  "a simple sans-serif, generous space and one clear visual for this post's idea. Do not imitate any company's branding.";

/** How many of the person's reference images go with one image. All of them anchored every image to the same few pictures (QA 2 Dec 2026, TL images). */
export const PERSON_REFERENCES_PER_IMAGE = 3;

/**
 * The references for one piece's image: a window of the person's references that
 * moves by one with each seed (the piece's place in the plan plus its earlier
 * images), so neighbouring pieces see different pictures and each sees fewer,
 * which also sends less to the model.
 */
export function rotateReferences(paths: string[], seed: number, n = PERSON_REFERENCES_PER_IMAGE): string[] {
  if (paths.length <= n) return [...paths];
  const start = ((Math.trunc(seed) % paths.length) + paths.length) % paths.length;
  return Array.from({ length: n }, (_, k) => paths[(start + k) % paths.length]);
}

export function withNoPeopleRule(prompt: string): string {
  return `${prompt}\n\n## People\n${NO_PEOPLE_RULE}`;
}

const asPaths = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && p.length > 0) : []);

/**
 * The person's look, read with the service role. An error (answered 400 by
 * the function) when the call names no client, the person is unknown, or the
 * person belongs to another client. { look: null } for a person with no look
 * of their own.
 */
// deno-lint-ignore no-explicit-any
export async function loadPersonLook(db: any, personId: string, clientId: string | null): Promise<{ look: PersonLookInput | null } | { error: string }> {
  if (!clientId) return { error: "A person's image needs the client it is for." };
  const { data, error } = await db.from("tl_people").select("id, client_id, look").eq("id", personId).maybeSingle();
  if (error) throw new Error(`Could not read the person: ${error.message}`);
  if (!data || data.client_id !== clientId) return { error: "That person is not at this client." };
  const look = data.look as { synthesis?: unknown; reference_paths?: unknown } | null;
  if (!look || !look.synthesis || typeof look.synthesis !== "object") return { look: null };
  return { look: { synthesis: look.synthesis as DesignStyleSynthesis, referencePaths: asPaths(look.reference_paths) } };
}
