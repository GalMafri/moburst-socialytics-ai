// Spend-free cost estimate (staff). Apify Silver tier, read 29 Nov 2026: USD 0.00175 a post, 0.00005 a start.

import type { TlActionHandler } from "../access.ts";
import { findPrice } from "../../_shared/cost/price.ts";
import { PRICES } from "../../_shared/cost/pricing.ts";
import { COPY_MODEL } from "../../_shared/voice/load.ts";
import { DEFAULT_CADENCE, PLAN_WEEKS } from "../common.ts";
import { type ActionDeps, must } from "./limits.ts";

export const APIFY = { actor: "harvestapi/linkedin-profile-posts", tier: "Silver", per_post: 0.00175, per_empty_query: 0.001, per_start: 0.00005, read_on: "2026-11-29" } as const;
/** The profile run beside each read: USD 4 per 1,000 profiles (store page, 3 Dec 2026). */
export const APIFY_PROFILE = { actor: "harvestapi/linkedin-profile-scraper", per_profile: 0.004, read_on: "2026-12-03" } as const;
const POSTS = 100, PAGES = 25, IMAGE_MODEL = "gemini-3.1-flash-image";
export const TOKENS = {
  voice: [30_000, 3_000], angles: [10_000, 3_000], topics: [8_000, 2_000], look: [15_000, 2_000], proof: [10_000, 4_000], plan: [15_000, 4_000],
  post: [10_000, 3_000], check: [6_000, 1_500], rewrite: [11_000, 3_000], outline: [10_000, 3_000], sections: [12_000, 7_000],
  article_check: [9_000, 1_500], article_rewrite: [14_000, 8_000], preferences: [5_000, 2_000], image: [3_000, 1_290],
} as const;

const round = (n: number) => Math.round(n * 1e6) / 1e6;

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
    first_read: round(APIFY.per_start + POSTS * APIFY.per_post + APIFY_PROFILE.per_profile),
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
      assumptions: { posts_read: POSTS, proof_pages: PAGES, cadence: DEFAULT_CADENCE, weeks_a_month: PLAN_WEEKS, rewrites_per_draft: 1, model: COPY_MODEL, image_model: IMAGE_MODEL, tokens: TOKENS, apify: APIFY, apify_profile: APIFY_PROFILE },
    };
  };
}
