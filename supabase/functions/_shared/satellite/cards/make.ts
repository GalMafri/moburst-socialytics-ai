// supabase/functions/_shared/satellite/cards/make.ts
//
// A Satellite post's design: text cards in the site's brand colors (spec: the pilot review of 14 Dec 2026, which
// chose typographic cards over pictures for Satellite sites). The words are written from the post's copy
// (cards/text.ts, one model call, a second when the first answer fails its checks), laid out (cards/layout.ts),
// rendered by the shared renderer, saved in generated-media and put on the post as its selected design: a
// post_iterations row like a finished design's (_shared/canva/jobs.ts), which the API and the week.ready callback
// read through satellite/status.ts. Whatever design the post had with a picture leaves use (an upload included: a
// redesign asks for new cards); a saved copy edit stays.

import { anthropicMessages } from "../../anthropic.ts";
import { anthropicCost } from "../../anthropicCost.ts";
import { replyStopped, roomFor } from "../../anthropicReply.ts";
import type { Actor } from "../../cost/context.ts";
import { Faces, renderLayers, type Spec } from "../../render/layers.ts";
import { fontBytes } from "../../render/fonts.ts";
import { cardSpecs, fontFamily, type Brand, type CardSite } from "./layout.ts";
import { CARD_TEXT_FEATURE, CARD_TEXT_MODEL, CardError, cardKind, cardTextProblems, cardTextPrompt, parseCardText, type Slide } from "./text.ts";

export { CardError };

// deno-lint-ignore no-explicit-any
type Db = any;

export const BUCKET = "generated-media";
/** The angle every app design has (canva/jobs.ts DESIGN_ANGLE), so the calendar treats the cards as one. */
const ANGLE = "Design option 1";
/** What the cards are, on the post's design row. */
export const CARDS_CONCEPT = "Text cards";
const WEIGHTS = [400, 600, 700] as const;
/** The longest one model call may take: two tries and the pictures stay inside an edge request (about 150 s). */
const WRITE_WAIT_MS = 50_000;

export interface CardPost { id: string; client_id: string; post_key: string; platform: string; format: string | null; copy: string | null }
export interface CardOptions {
  /** Who the design is made for: the person who linked the site, or the API key's owner. */
  actAs: string | null;
  actor: Actor;
  /** The unit of work the model call belongs to (the job or the request). */
  executionId?: string | null;
  /** A reviewer's note for this version. */
  note?: string | null;
}

/** Everything the cards need outside the database, so the tests can stand in for it. */
export interface CardDeps {
  /** One model call; its text, and why it stopped short when it did. */
  write(prompt: string, post: CardPost, opts: CardOptions): Promise<{ text: string; stopped: string | null }>;
  /** The faces of a family at 400, 600 and 700; Inter when the family cannot be loaded. */
  faces(db: Db, family: string): Promise<Faces>;
  render(db: Db, spec: Spec, faces: Faces): Promise<Uint8Array>;
}

export const liveCardDeps: CardDeps = {
  async write(prompt, post, opts) {
    const cost = await anthropicCost({ clientId: post.client_id, feature: CARD_TEXT_FEATURE, actor: opts.actor, executionId: opts.executionId ?? null, userId: opts.actAs });
    const r = await anthropicMessages({ cost, body: { model: CARD_TEXT_MODEL, max_tokens: roomFor(2000), messages: [{ role: "user", content: prompt }] }, waitMs: WRITE_WAIT_MS });
    return { text: r.text ?? "", stopped: replyStopped(r) };
  },
  faces: loadFaces,
  render: (db, spec, faces) => renderLayers(db, spec, faces),
};

async function loadFaces(db: Db, family: string): Promise<Faces> {
  try {
    const files = Object.fromEntries(await Promise.all(WEIGHTS.map(async (w) => [w, await fontBytes(db, family, w)] as const)));
    return new Faces(family, { [family]: files });
  } catch (e) {
    if (family === "Inter") throw e;
    console.warn(`[satellite] the font ${family} could not be loaded, so the cards use Inter:`, e instanceof Error ? e.message : String(e));
    return loadFaces(db, "Inter");
  }
}

/** The site's name and its address without www, as the cards show them. */
export function cardSite(name: unknown, website: unknown): CardSite {
  let domain: string | null = null;
  try { domain = typeof website === "string" && website.trim() ? new URL(/^https?:\/\//.test(website) ? website : `https://${website}`).hostname.replace(/^www\./, "") : null; } catch { domain = null; }
  return { name: typeof name === "string" && name.trim() ? name.trim() : (domain ?? "This site"), domain };
}

/** The slides for a post: written, checked, and written once more with the problems when they fail. */
export async function writeSlides(post: CardPost, site: CardSite, opts: CardOptions, deps: CardDeps): Promise<Slide[]> {
  const copy = post.copy?.trim() ?? "";
  if (!copy) throw new CardError("The post has no copy, so there is nothing to put on its cards.");
  const kind = cardKind(post.format);
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await deps.write(cardTextPrompt({ copy, kind, site: site.name, note: opts.note, problems }), post, opts);
    const slides = reply.stopped ? null : parseCardText(reply.text);
    problems = slides ? cardTextProblems(slides, kind, copy) : [reply.stopped ? `The answer stopped short (${reply.stopped}).` : "The answer was not the JSON asked for."];
    if (slides && !problems.length) return slides;
  }
  throw new CardError(`The card words did not pass their checks: ${problems.slice(0, 3).join(" ")}`);
}

/** Makes the post's text cards and puts them on the post as its design in use. Returns the design's id. */
export async function makeCards(db: Db, post: CardPost, opts: CardOptions, deps: CardDeps = liveCardDeps): Promise<{ iterationId: string; slides: number }> {
  const { data: client, error } = await db.from("clients").select("name, website_url, brand_identity").eq("id", post.client_id).maybeSingle();
  if (error) throw new Error(`Could not read the site's brand: ${error.message}`);
  if (!client) throw new CardError("The site's client is gone.");
  const brand = (client.brand_identity ?? null) as Brand | null;
  const site = cardSite(client.name, client.website_url);

  const slides = await writeSlides(post, site, opts, deps);
  const faces = await deps.faces(db, fontFamily(brand));
  const specs = cardSpecs(faces, slides, cardKind(post.format), site, brand);

  // One folder per version, so a new version never overwrites the files of one that was approved.
  const folder = `${post.client_id}/satellite-cards/${post.id}/${Date.now().toString(36)}`;
  const urls: string[] = [];
  for (const [i, spec] of specs.entries()) {
    const png = await deps.render(db, spec, faces);
    const path = `${folder}/${i + 1}.png`;
    const { error: upErr } = await db.storage.from(BUCKET).upload(path, new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }), { contentType: "image/png", upsert: true });
    if (upErr) throw new Error(`Could not save card ${i + 1}: ${upErr.message}`);
    urls.push(db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
  }

  // The new design first, so the post is never left without one; then its earlier designs with a picture leave use.
  // A saved copy edit (a selected row with no media) stays.
  const { data: row, error: insErr } = await db.from("post_iterations").insert({
    client_id: post.client_id, calendar_post_key: post.post_key, platform: post.platform, post_copy: post.copy, format: post.format,
    source: "calendar", media_urls: urls, variant_angle: ANGLE, concept: CARDS_CONCEPT, is_selected: true, created_by: opts.actAs,
  }).select("id").single();
  if (insErr) throw new Error(`Could not add the cards to the post: ${insErr.message}`);
  const { data: inUse, error: readErr } = await db.from("post_iterations").select("id, media_urls")
    .eq("client_id", post.client_id).eq("calendar_post_key", post.post_key).eq("is_selected", true).neq("id", row.id);
  if (readErr) throw new Error(`Could not read the post's earlier designs: ${readErr.message}`);
  const replaced = ((inUse ?? []) as Array<{ id: string; media_urls: string[] | null }>).filter((r) => Array.isArray(r.media_urls) && r.media_urls.length).map((r) => r.id);
  if (replaced.length) {
    const { error: offErr } = await db.from("post_iterations").update({ is_selected: false }).in("id", replaced);
    if (offErr) throw new Error(`Could not take the post's earlier design out of use: ${offErr.message}`);
  }
  return { iterationId: row.id, slides: specs.length };
}
