// supabase/functions/_shared/paid/config.ts
//
// Socialytics' side of cost tracking: what the shared guardrails need to know
// about this app. Read by _shared/paid/index.ts and by
// supabase/tests/paid/cost-guard.test.ts. See CLAUDE.md, "Paid calls and cost
// tracking".

import type { ApifyActors } from "../cost/apify.ts";

export const TOOL = "socialytics" as const;

/** Repo paths that make up the chokepoint: the only code allowed to name a provider or read its key. */
export const CHOKEPOINT = ["supabase/functions/_shared/cost/", "supabase/functions/_shared/paid/"];

/** Scripts whose spend is dev/QA by design (they pass qa: true). */
export const QA_PATHS = ["scripts/qa/", "scripts/smoke"];

/**
 * Features that serve every client at once, so they are charged to the
 * shared bucket instead of a client. Only list a feature here when no client
 * asked for the work. ".*" covers a feature and everything under it.
 */
export const SHARED_FEATURES: ReadonlySet<string> = new Set([
  "platform_sizes.refresh",    // the platform image-size table, the same for every client
  "moments.list",              // the shared calendar of cultural moments
  "higgsfield.account",        // the team account's credit balance and price quotes: free reads, no client's work
]);

/** Strings that look like model ids but are not models (labels, step names). */
export const NOT_MODELS: ReadonlySet<string> = new Set(["claude-direct"]);

/**
 * Secrets that are NOT paid-per-call providers' keys, each with why. A secret
 * read anywhere in the code must be here or in cost/registry.ts; a new one
 * fails the cost-guard test until someone decides which it is.
 */
export const NOT_PAID_SECRETS: Record<string, string> = {
  SUPABASE_SERVICE_ROLE_KEY: "our own database",
  SUPABASE_ANON_KEY: "our own database, public key",
  SOCIALYTICS_N8N_SECRET: "internal cron and function-to-function secret",
  SOCIALYTICS_AGENT_KEY: "internal agent key",
  SATELLITES_API_URL: "Moburst's Satellites API address, not a paid provider",
  SATELLITES_API_TOKEN: "Moburst's own Satellites API token, not metered",
  SPROUT_CLIENT_ID: "Sprout Social is a flat subscription",
  SPROUT_CLIENT_SECRET: "Sprout Social is a flat subscription",
  CANVA_CLIENT_ID: "Canva Connect is not billed per call",
  CANVA_CLIENT_SECRET: "Canva Connect is not billed per call",
  MOBTOOLS_TOOL_TOKEN: "gOS Auth Service token (moburst.ai), not metered",
  MOBTOOLS_TOOL_TOKEN_STAGING: "gOS dev Auth Service token (mobtools.ai, the staging portal), not metered",
  COST_WEBHOOK_SECRET: "authenticates Apify's run webhooks to cost-apify-webhook, not a provider key",
  LINKEDIN_CLIENT_ID: "the LinkedAI LinkedIn app's id, for thought leadership sign-in and posting; LinkedIn's member APIs are not billed per call",
  LINKEDIN_CLIENT_SECRET: "the LinkedAI LinkedIn app's secret, for thought leadership sign-in and posting; LinkedIn's member APIs are not billed per call",
};

/**
 * The Apify actors Socialytics runs. The account is shared with AdVisor and
 * n8n, so the daily audit (cost/audit.ts) records a run nobody recorded only
 * when its actor is owned here; a run of a shared or unknown actor goes to
 * cost_unclaimed_runs for review. The cost-guard test fails when the code runs
 * an actor that is on neither list.
 *
 * owned   only Socialytics runs it
 * shared  another Moburst tool on the account may run it too (generic actors)
 */
export const APIFY_ACTORS: ApifyActors = {
  owned: [
    { name: "apidojo/tiktok-scraper", id: "5K30i8aFccKNF5ICs", note: "trends: TikTok" },
    { name: "apify/instagram-hashtag-scraper", id: "reGe1ST3OBgYZSsZJ", note: "trends: Instagram" },
    { name: "api-ninja/youtube-search-scraper", id: "nfyn3ecod9uCDaoVH", note: "trends: YouTube" },
    { name: "epctex/pinterest-scraper", id: "rusvWpGtw0MugV2j4", note: "trends: Pinterest" },
    { name: "scraper_one/facebook-posts-search", id: "TMBawM4LZpKN15DZX", note: "trends: Facebook" },
    { name: "harvestapi/linkedin-company-posts", id: "WI0tj4Ieb5Kq458gB", note: "social and competitive reports, competitor feed: LinkedIn posts" },
    { name: "apify/instagram-profile-scraper", note: "onboarding: Instagram profile" },
    { name: "harvestapi/linkedin-company", note: "onboarding: LinkedIn page; competitor reads: LinkedIn page check" },
    // Own competitor reads (_shared/social/readers, 26 Nov 2026). No other tool on the account ran these from
    // 24 Oct to 26 Nov 2026 (cost_unclaimed_runs), so a run nobody recorded is this app's.
    { name: "apify/instagram-post-scraper", id: "nH2AHrwxeTRJoN5hX", note: "competitor reads: Instagram posts" },
    { name: "apify/facebook-pages-scraper", id: "4Hv5RhChiaDk6iwad", note: "competitor reads: Facebook page check" },
    { name: "clockworks/tiktok-profile-scraper", id: "0FXVyOXXEmdGcV88a", note: "competitor reads: TikTok profile and posts" },
  ],
  // Generic actors another Moburst tool on the account may run (the same list as AdVisor's).
  shared: [
    { name: "apify/website-content-crawler", note: "generic crawler (AdVisor runs it)" },
    { name: "apify/rag-web-browser", note: "generic" },
    { name: "apify/web-scraper", note: "generic" },
    { name: "apify/cheerio-scraper", note: "generic" },
    { name: "apify/playwright-scraper", note: "generic" },
    { name: "apify/puppeteer-scraper", note: "generic" },
    // Trends: LinkedIn posts, and competitor reads: Instagram reels. Other tools on the account ran both on 14 to 29 Dec 2026
    // (searches of six months for PR topics; 100 reels of one profile), so a run nobody here recorded is not this app's.
    { name: "harvestapi/linkedin-post-search", id: "buIWk2uOUzTmcLsuB", note: "trends: LinkedIn" },
    { name: "apify/instagram-reel-scraper", id: "xMc5Ga1oCONPmWJIa", note: "competitor reads: Instagram reels tab (1 Dec 2026)" },
    // Competitor reads: Facebook posts. Another tool on the account ran it on 29 Oct 2026 (cost_unclaimed_runs).
    { name: "apify/facebook-posts-scraper", id: "KoJrdxJCTtpon81KY", note: "competitor reads: Facebook posts" },
    // Thought leadership: a person's LinkedIn posts. Another tool on the account ran it 24 Oct to 13 Nov 2026 (cost_unclaimed_runs).
    { name: "harvestapi/linkedin-profile-posts", id: "A3cAPGpwBEG8RJwse", note: "thought leadership: a person's posts; another tool on the account ran it 24 Oct to 13 Nov 2026 (cost_unclaimed_runs)" },
    // Thought leadership: a person's profile (photo, About, title). Another tool on the account ran it on 3 Nov 2026 (cost_unclaimed_runs).
    { name: "harvestapi/linkedin-profile-scraper", id: "LpVuK3Zozwuipa5bp", note: "thought leadership: a person's profile; another tool on the account ran it on 3 Nov 2026 (cost_unclaimed_runs)" },
  ],
  // AdVisor's own actors (its paid/config.ts): its runs on the shared account, counted apart and not flagged here.
  others: [
    { name: "apify/facebook-ads-scraper", id: "JJghSZmShuco4j9gJ" },
    { name: "memo23/google-ad-transparency-scraper-cheerio", id: "VQOu2GOHbeRAoOSGi" },
  ],
};
