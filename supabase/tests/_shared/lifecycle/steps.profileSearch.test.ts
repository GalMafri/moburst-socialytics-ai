// @vitest-environment node
// A client whose homepage links no profiles (EPIC Studios) or that has no
// website (Faranak), and that RivalIQ and the team gave none, has its own
// public profiles searched for on the web, at most once in 30 days (Lital,
// 26 Nov 2026: "didn't we say we will be able to scrape these?").
import { afterEach, describe, expect, it } from "vitest";
import { deps, PROFILE_SEARCH_DAYS, PROFILE_SEARCH_RULE, STEPS } from "../../../functions/_shared/lifecycle/steps";
import { desiredProfiles } from "../../../functions/_shared/strategy/profiles";
import { extractIndexedProfiles } from "../../../functions/_shared/competitive/extractSocialHandles";
import { resultsLinkingSite, siteDomain, siteProfileResults } from "../../../functions/_shared/competitive/detectHandles";
import { fakeDb, writeClientRpc } from "../../support/lifecycleFakeDb";
import type { StepRow } from "../../../functions/_shared/lifecycle/policy";

const original = { ...deps };
afterEach(() => { Object.assign(deps, original); });

const NOW = new Date("2026-11-26T16:00:00.000Z");
const client = {
  id: "c1", name: "Faranak", website_url: null, field_sources: {}, timezone: "UTC", geo: "US", language: "en",
  brand_identity: null, logo_url: null, brief_text: "", brief_file_id: "", strategy_doc_file_path: null, content_pillars: [], social_keywords: [],
  primary_platforms: [], company_slug: null, hub_company_name: null, competitor_seed_notes: "",
  harvested_design_references: [], design_references: null, sprout_customer_id: null, location: null, voice_built_at: null,
};

function setup(publicRows: Array<Record<string, unknown>> = []) {
  deps.now = () => NOW;
  deps.listCustomerProfiles = async () => [];
  deps.listCustomerGroups = async () => [];
  const searches: Array<{ feature: string; name: string; website: string | null }> = [];
  deps.findBrandProfiles = async (cost, brand) => {
    searches.push({ feature: cost.feature, ...brand });
    return { ok: true, handles: [{ platform: "instagram", handle: "faranak", profile_url: "https://www.instagram.com/faranak/", confidence: 0.8 }] as never };
  };
  const db = fakeDb({ clients: [client], sprout_profiles: [], sprout_profile_removals: [], client_public_profiles: publicRows }, { lifecycle_write_client: writeClientRpc });
  return { db, searches };
}

const accountsRow = (result: Record<string, unknown>): Map<string, StepRow> =>
  new Map([["accounts", { step: "accounts", status: "done", result } as unknown as StepRow]]);

describe("the client's own profiles, searched for when nothing else gives one", () => {
  it("searches by name when there is no website, and keeps what it found, marked as found by a search", async () => {
    const { db, searches } = setup();
    const out = await STEPS.accounts.run(db, client, { force: false, previous: null, rows: new Map() });
    expect(searches).toEqual([{ feature: "lifecycle.public_profiles", name: "Faranak", website: null }]);
    expect(db.tables.client_public_profiles.map((r) => [r.platform, r.handle, r.source])).toEqual([["instagram", "faranak", "search"]]);
    expect((out as { result: { profile_search: unknown } }).result.profile_search).toEqual({ searched_at: NOW.toISOString(), rule: PROFILE_SEARCH_RULE, handles: [{ platform: "instagram", handle: "faranak", profile_url: "https://www.instagram.com/faranak/" }] });
  });

  it("does not search again within 30 days, and keeps the last search's record", async () => {
    const { db, searches } = setup();
    const last = { searched_at: new Date(NOW.getTime() - (PROFILE_SEARCH_DAYS - 1) * 86_400_000).toISOString(), handles: [] };
    const out = await STEPS.accounts.run(db, client, { force: false, previous: null, rows: accountsRow({ profile_search: last }) });
    expect(searches).toHaveLength(0);
    expect((out as { result: { profile_search: unknown } }).result.profile_search).toEqual(last);
  });

  it("searches again once 30 days have passed", async () => {
    const { db, searches } = setup();
    const last = { searched_at: new Date(NOW.getTime() - (PROFILE_SEARCH_DAYS + 1) * 86_400_000).toISOString(), handles: [] };
    await STEPS.accounts.run(db, client, { force: false, previous: null, rows: accountsRow({ profile_search: last }) });
    expect(searches).toHaveLength(1);
  });

  it("never searches when the team added a profile", async () => {
    const { db, searches } = setup([{ client_id: "c1", platform: "linkedin", handle: "faranak-co", url: null, source: "person" }]);
    await STEPS.accounts.run(db, client, { force: false, previous: null, rows: new Map() });
    expect(searches).toHaveLength(0);
  });

  it("leaves no record when the search did not answer, so it runs again next time", async () => {
    const { db } = setup();
    deps.findBrandProfiles = async () => ({ ok: false, handles: [] });
    const out = await STEPS.accounts.run(db, client, { force: false, previous: null, rows: new Map() });
    expect((out as { result: Record<string, unknown> }).result.profile_search).toBeUndefined();
  });

  it("ranks a searched profile after RivalIQ's record and the homepage's link on the same platform", () => {
    const got = desiredProfiles({
      rows: [], brand: "EPIC Studios", rivaliq: [{ platform: "tiktok", handle: "epic_tt" }], site: ["instagram:epicstudios.ai"],
      searched: [{ platform: "instagram", handle: "other" }, { platform: "tiktok", handle: "other" }, { platform: "linkedin", handle: "epic-studios" }],
    });
    expect(got.map((r) => [r.platform, r.handle, r.source])).toEqual([["instagram", "epicstudios.ai", "website"], ["tiktok", "epic_tt", "rivaliq"], ["linkedin", "epic-studios", "search"]]);
  });

  it("takes a profile titled with the brand's dotted initials, and never a lookalike", () => {
    const got = extractIndexedProfiles([
      { url: "https://www.instagram.com/epicstudios.app/", title: "E.P.I.C. Studios (@epicstudios.app) • Instagram" },
      { url: "https://www.linkedin.com/company/epic-entertainment-group", title: "Epic Entertainment Group | LinkedIn" },
    ], "EPIC Studios");
    expect(got.map((h) => [h.platform, h.handle])).toEqual([["instagram", "epicstudios.app"]]);
    // A one-word name needs the exact account name: a person called Faranak is not the brand.
    expect(extractIndexedProfiles([{ url: "https://www.instagram.com/__.faranak.__fa/", title: "Faranak Fa (@__.faranak.__fa)" }], "Faranak")).toEqual([]);
  });

  // EPIC Studios, 29 Nov 2026: the search took a Norwich music venue's Facebook page beside the app's own TikTok.
  it("keeps only searched profiles whose result names the client's site, when it has one", () => {
    const results = [
      { url: "https://www.tiktok.com/@epic_studios_inc", title: "E.P.I.C. Studios (@epic_studios_inc) | TikTok", description: "The all-new social media app for epic content. Videos & Livestreams. www.epicstudios.ai" },
      { url: "https://www.facebook.com/EpicStudioNch", title: "Epic Studios | Norwich | Facebook", description: "East Anglia's Favourite Live Events Venue. hello@epic-tv.com" },
    ];
    expect(siteDomain("https://www.epicstudios.ai/")).toBe("epicstudios.ai");
    const kept = extractIndexedProfiles(resultsLinkingSite(results, siteDomain("https://www.epicstudios.ai/")!), "EPIC Studios");
    expect(kept.map((h) => [h.platform, h.handle])).toEqual([["tiktok", "epic_studios_inc"]]);
    // Without the site check both names match, which is how the venue got in.
    expect(extractIndexedProfiles(results, "EPIC Studios").map((h) => h.platform).sort()).toEqual(["facebook", "tiktok"]);
  });

  // EPIC Studios, 2 Dec 2026 (Neria: "EPIC does have Instagram"): an Instagram result shows the profile's name and
  // counts, never its link, so the site check above dropped the client's own Instagram for good.
  it("also keeps a profile under the handle of one whose result names the site, or of a confirmed own profile, or the site's address", () => {
    const tiktok = { url: "https://www.tiktok.com/@epic_studios_inc", title: "E.P.I.C. Studios (@epic_studios_inc) | TikTok", description: "The all-new social media app for epic content. www.epicstudios.ai" };
    const instagram = { url: "https://www.instagram.com/epic_studios_inc/", title: "E.P.I.C. Studios (@epic_studios_inc) • Instagram photos and videos", description: "2,140 Followers, 12 Following, 85 Posts" };
    const venue = { url: "https://www.facebook.com/EpicStudioNch", title: "Epic Studios | Norwich | Facebook", description: "East Anglia's Favourite Live Events Venue." };
    const lookalike = { url: "https://www.instagram.com/epicstudios_uk/", title: "Epic Studios UK (@epicstudios_uk) • Instagram", description: "Photography studio" };
    const handles = (results: Array<{ url: string; title: string; description: string }>, own: string[] = []) =>
      siteProfileResults(results, "EPIC Studios", "epicstudios.ai", own).map((h) => `${h.platform}:${h.handle}`).sort();
    expect(handles([tiktok, instagram, venue, lookalike])).toEqual(["instagram:epic_studios_inc", "tiktok:epic_studios_inc"]);
    // A later search that does not bring the TikTok back keeps the Instagram on the confirmed TikTok's handle.
    expect(handles([instagram, venue], ["epic_studios_inc"])).toEqual(["instagram:epic_studios_inc"]);
    expect(handles([instagram, venue])).toEqual([]);
    // A handle that is the site's address names the site.
    expect(handles([{ url: "https://www.instagram.com/epicstudiosai/", title: "E.P.I.C. Studios (@epicstudiosai) • Instagram", description: "" }])).toEqual(["instagram:epicstudiosai"]);
  });
});

describe("a client whose site links no profile is searched again when the search's rule changed", () => {
  const withSite = { ...client, name: "EPIC Studios", website_url: "https://www.epicstudios.ai/" };
  const run = async (c: typeof client, profileSearch: Record<string, unknown>) => {
    deps.now = () => NOW;
    deps.listCustomerProfiles = async () => [];
    deps.listCustomerGroups = async () => [];
    deps.fetchSiteHtml = async () => ({ html: "<html></html>" }) as never;
    const searches: Array<Record<string, unknown>> = [];
    deps.findBrandProfiles = async (_cost, brand, opts) => {
      searches.push({ ...brand, ...(opts ?? {}) });
      return { ok: true, searched: true, handles: [{ platform: "instagram", handle: "epic_studios_inc", profile_url: "https://www.instagram.com/epic_studios_inc/", confidence: 0.8 }] as never };
    };
    const db = fakeDb({
      clients: [c], sprout_profiles: [], sprout_profile_removals: [], client_public_profiles: [],
      social_profiles: [{ client_id: c.id, competitor_id: null, platform: "tiktok", handle: "epic_studios_inc", confirmed: true, confirmed_reason: "links_brand_site" }],
    }, { lifecycle_write_client: writeClientRpc });
    const rows = new Map<string, StepRow>([["accounts", { step: "accounts", status: "done", result: { profile_search: profileSearch } } as unknown as StepRow], ["brand_read", { step: "brand_read", status: "done", result: { site_profiles: [] } } as unknown as StepRow]]);
    const out = await STEPS.accounts.run(db, c, { force: false, previous: null, rows });
    return { db, searches, out: out as { result: { profile_search: Record<string, unknown> } } };
  };
  const yesterday = new Date(NOW.getTime() - 86_400_000).toISOString();

  it("searches again at once, told the client's confirmed own handles, and records the rule", async () => {
    const { db, searches, out } = await run(withSite, { searched_at: yesterday, handles: [] });
    expect(searches).toEqual([{ name: "EPIC Studios", website: "https://www.epicstudios.ai/", own: ["epic_studios_inc"] }]);
    expect(out.result.profile_search).toMatchObject({ searched_at: NOW.toISOString(), rule: PROFILE_SEARCH_RULE });
    expect(db.tables.client_public_profiles.map((r) => [r.platform, r.handle, r.source])).toEqual([["instagram", "epic_studios_inc", "search"]]);
  });

  it("waits the 30 days once a search ran under this rule, and a client with no website is never searched again for it", async () => {
    expect((await run(withSite, { searched_at: yesterday, handles: [], rule: PROFILE_SEARCH_RULE })).searches).toHaveLength(0);
    expect((await run(client, { searched_at: yesterday, handles: [] })).searches).toHaveLength(0);
  });
});
