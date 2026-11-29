// What thought leadership would cost a client (staff, spec 7), an estimate
// from list prices and fixed assumptions; no paid call. Apify
// harvestapi/linkedin-profile-posts at Moburst's Silver tier, read on Apify on
// 29 Nov 2026: USD 0.00175 a post, 0.001 a query with no results, 0.00005 an
// actor start (billed through Apify, so no pricing.ts row). Claude
// (claude-opus-5-5), Firecrawl (a map or a page, one credit) and the Gemini
// image model: _shared/cost/pricing.ts. Assumed: a first read of 100 posts;
// learning is voice, angles per 25 posts, topics, look; the proof library (per
// client) is the map plus 25 pages, each read in one call; the default cadence
// over the plan's 4 weeks; each draft rewritten once; one image per piece; a
// month after setup is a plan and a preferences merge each week plus the
// month's drafts and images. Tokens per call below; output includes thinking.

import type { TlActionHandler } from "../access.ts";
import { findPrice } from "../../_shared/cost/price.ts";
import { PRICES } from "../../_shared/cost/pricing.ts";
import { COPY_MODEL } from "../../_shared/voice/load.ts";
import { DEFAULT_CADENCE, PLAN_WEEKS } from "../plan/prompt.ts";
import { type ActionDeps, must } from "./limits.ts";

export const APIFY = { actor: "harvestapi/linkedin-profile-posts", tier: "Silver", per_post: 0.00175, per_empty_query: 0.001, per_start: 0.00005, read_on: "2026-11-29" } as const;
const POSTS = 100, PAGES = 25, IMAGE_MODEL = "gemini-3.1-flash-image";
/** [input, output] tokens per call. */
export const TOKENS = {
  voice: [30_000, 3_000], angles: [10_000, 3_000], topics: [8_000, 2_000], look: [15_000, 2_000], proof: [10_000, 4_000], plan: [15_000, 4_000],
  post: [10_000, 3_000], check: [6_000, 1_500], rewrite: [11_000, 3_000], outline: [10_000, 3_000], sections: [12_000, 7_000],
  article_check: [9_000, 1_500], article_rewrite: [14_000, 8_000], preferences: [5_000, 2_000], image: [3_000, 1_290],
} as const;

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** One person's figures and the client's proof library at `at`'s prices. */
export function estimateFigures(at: Date) {
  const usd = (provider: "anthropic" | "gemini" | "firecrawl", resource: string, q: string) => {
    const r = findPrice(PRICES, provider, resource, at)?.rates[q];
    if (!r) throw new Error(`No price for ${provider} ${resource}.`);
    return r.usd / r.per;
  };
  const cost = (k: keyof typeof TOKENS) => {
    const [i, o] = TOKENS[k], [p, m] = k === "image" ? ["gemini", IMAGE_MODEL] as const : ["anthropic", COPY_MODEL] as const;
    return i * usd(p, m, "input_tokens") + o * usd(p, m, "output_tokens");
  };
  const sum = (ks: Array<keyof typeof TOKENS>) => ks.reduce((s, k) => s + cost(k), 0);
  const posts = DEFAULT_CADENCE.posts_per_week * PLAN_WEEKS, articles = DEFAULT_CADENCE.articles_per_month;
  const f = {
    first_read: round(APIFY.per_start + POSTS * APIFY.per_post),
    learning: round(sum(["voice", "topics", "look"]) + Math.ceil(POSTS / 25) * cost("angles")),
    first_plan: round(cost("plan")),
    first_month_drafts: round(posts * sum(["post", "check", "rewrite"]) + articles * sum(["outline", "sections", "article_check", "article_rewrite"])),
    first_month_images: round((posts + articles) * cost("image")),
  };
  const setup = round(f.first_read + f.learning + f.first_plan + f.first_month_drafts + f.first_month_images);
  const monthly = round(PLAN_WEEKS * (cost("plan") + cost("preferences")) + f.first_month_drafts + f.first_month_images);
  return { perPerson: { ...f, setup, monthly }, proofLibrary: round((1 + PAGES) * usd("firecrawl", "scrape", "credits") + PAGES * cost("proof")) };
}

export function estimateAction(deps: ActionDeps): TlActionHandler {
  return async (db, _c, t) => {
    const people = (must(await db.from("tl_people").select("id, full_name, linkedin_slug").eq("client_id", t.clientId).is("archived_at", null), "read the people") ?? []) as
      Array<{ id: string; full_name: string | null; linkedin_slug: string }>;
    const { perPerson, proofLibrary } = estimateFigures(deps.now());
    return {
      estimate: true,
      currency: "USD",
      note: "An estimate from list prices and fixed assumptions, not a bill. Real costs depend on how long the posts and pages are and how many rewrites a draft needs.",
      per_person: perPerson,
      people: people.map((p) => ({ person_id: p.id, name: p.full_name ?? p.linkedin_slug, ...perPerson })),
      proof_library: { usd: proofLibrary, pages: PAGES },
      total: { people: people.length, setup: round(people.length * perPerson.setup + proofLibrary), monthly: round(people.length * perPerson.monthly) },
      assumptions: { posts_read: POSTS, proof_pages: PAGES, cadence: DEFAULT_CADENCE, weeks_a_month: PLAN_WEEKS, rewrites_per_draft: 1, model: COPY_MODEL, image_model: IMAGE_MODEL, tokens: TOKENS, apify: APIFY },
    };
  };
}
