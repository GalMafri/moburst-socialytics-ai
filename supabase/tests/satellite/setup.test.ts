// @vitest-environment node
// A Satellite site's brand setup (spec 2026-12-09-satellite-publisher-design.md, section 2): the site record, the
// homepage's brand and logo, up to 8 article images as JPEG references, pillars from the articles, the design
// settings and the learned style. Nothing is read or spent while Satellite spending is off.
import { describe, expect, it, vi } from "vitest";
import { BUSY, FEW_IMAGES, runSatelliteSetup, type SetupDeps } from "../../functions/satellite/setup.ts";
import { pickBackground } from "../../functions/_shared/lifecycle/designSettings.ts";
import { SPEND_OFF } from "../../functions/_shared/satellite/spend.ts";
import { eqs, fakeDb, op, type FakeCall } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";
import type { SatelliteArticle } from "../../functions/_shared/satellite/satellitesApi.ts";

const CLIENT = "00000000-0000-4000-8000-0000000000aa";
const NOW = new Date("2026-12-09T08:00:00Z");
const job = { id: "job-setup-1", kind: "satellite_setup", client_id: CLIENT, attempts: 0, max_attempts: 3, created_at: "2026-12-09T07:50:00Z" } as unknown as ScheduledJob;

const IDENTITY = { primary_color: "#112233", secondary_color: "#445566", accent_color: "#FFAA00", font_family: "Inter", visual_style: "clean", logo_description: "wordmark", tone_of_voice: "plain and calm", design_elements: "lines", background_style: "white" };

const article = (n: number, day: string): SatelliteArticle => ({
  article_id: n, title: `Article ${n}`, slug: `a-${n}`, canonical_url: `https://news.example.com/a-${n}/`, category: n % 2 ? "Benefits" : null,
  created_at: `${day}T10:00:00+00:00`, published_at: null, wp_post_id: 100 + n,
});

interface World {
  spend?: string;
  client?: Record<string, unknown>;
  articles?: SatelliteArticle[];
  /** Media ids whose image cannot be read or converted. */
  badImages?: number[];
  /** The site row's setup state. */
  site?: Record<string, unknown>;
  /** The failed status write is refused. */
  failedWriteRefused?: boolean;
}

function world(w: World = {}) {
  const client = {
    id: CLIENT, name: "News Daily", archived_at: null, field_sources: {}, brand_identity: null, logo_url: null, language: null,
    content_pillars: null, social_keywords: [], harvested_design_references: [{ path: `${CLIENT}/satellite/999.jpg`, kept: true, quality_checked: true }, { path: `${CLIENT}/uploads/own.png`, upload: true }],
    design_references: [], brief_text: null, brand_notes: null, competitor_seed_notes: null, strategy_doc_file_path: null, primary_platforms: ["Facebook"],
    ...w.client,
  };
  const { db, calls } = fakeDb((call: FakeCall) => {
    if (call.table === "app_settings") return { data: w.spend === undefined ? { value: "true" } : { value: w.spend } };
    if (call.table === "satellite_sites") {
      const update = op(call, "update")?.[0] as Record<string, unknown> | undefined;
      if (update?.setup_status === "failed" && w.failedWriteRefused) return { error: { message: "database away" } };
      return { data: { client_id: CLIENT, site_id: 24, domain: "news.example.com", setup_status: "queued", setup_error: null, setup_at: null, updated_at: "2026-12-09T07:50:00Z", ...w.site } };
    }
    if (call.table === "clients") return { data: client };
    if (call.table === "rpc:lifecycle_write_client") {
      const fields = (op(call, "rpc")![0] as { p_fields: Record<string, unknown> }).p_fields;
      const fs = client.field_sources as Record<string, { by?: string }>;
      const keys = Object.keys(fields).filter((k) => k !== "_from");
      return { data: { written: keys.filter((k) => fs[k]?.by !== "person"), skipped: keys.filter((k) => fs[k]?.by === "person") } };
    }
    if (call.table === "rpc:lifecycle_write_design_settings") return { data: true };
    return { data: null };
  });
  const stored: Array<{ url: string; path: string }> = [];
  const deps: SetupDeps = {
    now: () => NOW,
    getSite: vi.fn(async () => ({ site_id: 24, domain: "news.example.com", site_name: "News Daily", niche: "veterans", language: "en", status: "online" })),
    recentArticles: vi.fn(async () => w.articles ?? Array.from({ length: 10 }, (_, i) => article(i + 1, `2026-12-0${(i % 9) + 1}`))),
    readWpPost: vi.fn(async (_d: string, wpId: number) => ({ excerpt: `Excerpt ${wpId}`, text: "body", featuredMediaId: wpId + 1000 })),
    featuredImageUrl: vi.fn(async (_d: string, mediaId: number) => `https://news.example.com/wp-content/${mediaId}.png`),
    storeJpeg: vi.fn(async (url: string, path: string) => {
      if ((w.badImages ?? []).some((m) => url.includes(`/${m}.png`))) return false;
      stored.push({ url, path });
      return true;
    }),
    fetchSiteHtml: vi.fn(async () => ({ html: "<html><header><img class='logo' src='/logo.png'></header></html>", via: "direct" as const })),
    researchBrand: vi.fn(async () => ({ brand_identity: IDENTITY, headquarters: null, site_language: "en", logo: { url: "https://news.example.com/logo.png" } }) as never),
    derivePillars: vi.fn(async () => ({ pillars: [{ name: "Benefits", description: "d", rationale: "r" }], keywords: ["veterans"], notes: "", sources: ["social_posts"], source: "social_posts", derived_at: NOW.toISOString() }) as never),
    logoPng: vi.fn(async () => ({ path: `${CLIENT}/design-settings/logo-site-abc.png`, width: 400, height: 100, ink: [17, 34, 51] as [number, number, number], converted: "kept" as const })),
    learnBrandStyle: vi.fn(async () => ({ synthesis: {}, refs: null, cached: false })),
    storeSvgLogo: vi.fn(async () => null),
    openaiReady: async () => true,
    anthropicReady: async () => true,
  };
  return { db, calls, deps, stored, client };
}

const PAID = (deps: SetupDeps) => [deps.getSite, deps.fetchSiteHtml, deps.researchBrand, deps.recentArticles, deps.storeJpeg, deps.derivePillars, deps.logoPng, deps.learnBrandStyle];
const ALIVE = { updated_at: NOW.toISOString() };
const statusWrites = (calls: FakeCall[]) => calls.filter((c) => c.table === "satellite_sites" && op(c, "update")).map((c) => op(c, "update")![0] as Record<string, unknown>);
const rpcArgs = (calls: FakeCall[], name: string) => calls.filter((c) => c.table === `rpc:${name}`).map((c) => op(c, "rpc")![0] as Record<string, unknown>);

describe("runSatelliteSetup", () => {
  it("does nothing and spends nothing while Satellite spending is off", async () => {
    const { db, calls, deps } = world({ spend: "false" });
    expect(await runSatelliteSetup(db, job, deps)).toEqual({ status: "skipped", reason: SPEND_OFF });
    // The switch is the only read: no site, client or status is touched.
    expect(calls.map((c) => c.table)).toEqual(["app_settings"]);
    for (const fn of [deps.getSite, deps.fetchSiteHtml, deps.researchBrand, deps.recentArticles, deps.storeJpeg, deps.derivePillars, deps.logoPng, deps.learnBrandStyle]) expect(fn).not.toHaveBeenCalled();
  });

  it("stores up to 8 article images as JPEG references and confirms the design settings", async () => {
    const { db, calls, deps, stored } = world();
    const out = await runSatelliteSetup(db, job, deps);
    expect(out.status).toBe("done");

    // The articles of the last 60 days, newest first.
    expect(deps.recentArticles).toHaveBeenCalledWith("news.example.com", "2026-10-10");
    expect(stored).toHaveLength(8);
    expect(stored[0]).toEqual({ url: "https://news.example.com/wp-content/1109.png", path: `${CLIENT}/satellite/1109.jpg` });
    for (const s of stored) expect(s.path).toMatch(new RegExp(`^${CLIENT}/satellite/\\d+\\.jpg$`));
    expect((deps.storeJpeg as ReturnType<typeof vi.fn>).mock.calls[0][2]).toBe(job.id);

    // The library: this run's images first, kept and quality checked; an older Satellite image is replaced, the client's own upload kept.
    const libraryWrite = calls.find((c) => c.table === "clients" && op(c, "update"))!;
    const library = (op(libraryWrite, "update")![0] as { harvested_design_references: Array<Record<string, unknown>> }).harvested_design_references;
    expect(library.map((e) => e.path)).toEqual([...stored.map((s) => s.path), `${CLIENT}/uploads/own.png`]);
    expect(library[0]).toMatchObject({ kept: true, quality_checked: true, source_url: "https://news.example.com/a-9/", posted_at: "2026-12-09T10:00:00+00:00" });
    expect(eqs(libraryWrite).id).toBe(CLIENT);

    // The brand from the homepage, through the lifecycle's own write, which keeps what a person set.
    const clientWrites = rpcArgs(calls, "lifecycle_write_client");
    expect(clientWrites[0]).toMatchObject({ p_client: CLIENT, p_by: "lifecycle", p_fields: { brand_identity: IDENTITY, logo_url: "https://news.example.com/logo.png" } });
    expect(clientWrites[1]).toMatchObject({ p_fields: { content_pillars: [{ name: "Benefits" }], social_keywords: ["veterans"] } });

    // Every paid call is the Satellite client's, under this job.
    expect((deps.researchBrand as ReturnType<typeof vi.fn>).mock.calls[0][0].cost).toMatchObject({ clientId: CLIENT, feature: "brand.research", actor: "schedule", executionId: job.id });
    expect((deps.derivePillars as ReturnType<typeof vi.fn>).mock.calls[0][2]).toMatchObject({ clientId: CLIENT, feature: "brand.pillars", actor: "schedule", executionId: job.id });
    const pillarOpts = (deps.derivePillars as ReturnType<typeof vi.fn>).mock.calls[0][3];
    expect(pillarOpts.language).toBe("en");
    expect(pillarOpts.posts[0]).toMatchObject({ id: "P1", platform: "website", format: "article", text: expect.stringContaining("Article 9") });
    expect(deps.learnBrandStyle).toHaveBeenCalledWith(db, CLIENT, { discover: false, by: { actor: "schedule", executionId: job.id } });

    // The design settings: the logo file, the default place, a background from the brand colors.
    const [settings] = rpcArgs(calls, "lifecycle_write_design_settings");
    expect(Object.keys(settings).sort()).toEqual(["p_background", "p_client", "p_derived", "p_logo_path", "p_placement", "p_reference_paths"]);
    expect(settings).toMatchObject({ p_client: CLIENT, p_logo_path: `${CLIENT}/design-settings/logo-site-abc.png`, p_placement: { anchor: "center" } });
    expect(settings.p_background).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(settings.p_reference_paths).toEqual(expect.arrayContaining(stored.map((s) => s.path)));
    expect(settings.p_derived).toMatchObject({ logo_from: "https://news.example.com/logo.png", placement_from: "default" });

    // The status: running, its time saved after the brand, the images and the pillars, then ready with the time.
    expect(statusWrites(calls)).toEqual([
      { setup_status: "running", setup_error: null, updated_at: NOW.toISOString() },
      ALIVE, ALIVE, ALIVE,
      { setup_status: "ready", setup_error: null, setup_at: NOW.toISOString(), updated_at: NOW.toISOString() },
    ]);
  });

  it("designs with a WordPress icon's full-size original, and with the resized copy when the original fails", async () => {
    const icon = "https://news.example.com/wp-content/uploads/sites/20/2026/04/icon-300x300.png";
    const original = "https://news.example.com/wp-content/uploads/sites/20/2026/04/icon.png";
    {
      const { db, calls, deps } = world();
      deps.researchBrand = vi.fn(async () => ({ brand_identity: IDENTITY, headquarters: null, site_language: "en", logo: { url: icon } }) as never);
      expect((await runSatelliteSetup(db, job, deps)).status).toBe("done");
      expect((deps.logoPng as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[2])).toEqual([original]);
      expect(rpcArgs(calls, "lifecycle_write_design_settings")[0].p_derived).toMatchObject({ logo_from: original });
    }
    {
      const { db, calls, deps } = world();
      deps.researchBrand = vi.fn(async () => ({ brand_identity: IDENTITY, headquarters: null, site_language: "en", logo: { url: icon } }) as never);
      const kept = deps.logoPng;
      deps.logoPng = vi.fn(async (d, c, url: string) => {
        if (url === original) throw new Error("The logo file answered 404.");
        return kept(d, c, url);
      });
      expect((await runSatelliteSetup(db, job, deps)).status).toBe("done");
      expect((deps.logoPng as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[2])).toEqual([original, icon]);
      expect(rpcArgs(calls, "lifecycle_write_design_settings")[0].p_derived).toMatchObject({ logo_from: icon });
    }
  });

  it("is the same on a second run: the same paths, no repeated library rows", async () => {
    const first = world();
    await runSatelliteSetup(first.db, job, first.deps);
    const library = (op(first.calls.find((c) => c.table === "clients" && op(c, "update"))!, "update")![0] as { harvested_design_references: unknown[] }).harvested_design_references;
    const again = world({ client: { harvested_design_references: library } });
    await runSatelliteSetup(again.db, job, again.deps);
    const second = (op(again.calls.find((c) => c.table === "clients" && op(c, "update"))!, "update")![0] as { harvested_design_references: unknown[] }).harvested_design_references;
    expect(second).toEqual(library);
  });

  it("skips an image that cannot be read or converted", async () => {
    const { db, deps, stored } = world({ badImages: [1109, 1108] });
    expect((await runSatelliteSetup(db, job, deps)).status).toBe("done");
    expect(stored).toHaveLength(8);
    expect(stored.map((s) => s.path)).not.toContain(`${CLIENT}/satellite/1109.jpg`);
  });

  it("ends needs-attention with fewer than 3 images", async () => {
    const { db, calls, deps } = world({ articles: [article(1, "2026-12-01"), article(2, "2026-12-02"), article(3, "2026-12-03")], badImages: [1101] });
    const out = await runSatelliteSetup(db, job, deps);
    expect(FEW_IMAGES).toBe("The site has fewer than 3 article images to design from.");
    expect(out).toEqual({ status: "failed", reason: FEW_IMAGES });
    expect(statusWrites(calls).at(-1)).toEqual({ setup_status: "failed", setup_error: FEW_IMAGES, updated_at: NOW.toISOString() });
    // Setup stops there: no library, pillars, settings or style.
    expect(calls.filter((c) => c.table === "clients" && op(c, "update"))).toEqual([]);
    expect(deps.derivePillars).not.toHaveBeenCalled();
    expect(rpcArgs(calls, "lifecycle_write_design_settings")).toEqual([]);
    expect(deps.learnBrandStyle).not.toHaveBeenCalled();
  });

  it("ends failed with the message when a step throws", async () => {
    const { db, calls, deps } = world();
    deps.getSite = vi.fn(async () => null);
    const out = await runSatelliteSetup(db, job, deps);
    expect(out).toEqual({ status: "failed", reason: "Satellites does not know site 24." });
    expect(statusWrites(calls).at(-1)).toMatchObject({ setup_status: "failed", setup_error: "Satellites does not know site 24." });
  });

  it("keeps a tone a person set", async () => {
    const own = { ...IDENTITY, tone_of_voice: "warm and personal", primary_color: "#2E7D32", secondary_color: "#F4E9D8", accent_color: "#C0392B" };
    const { db, calls, deps } = world({ client: { brand_identity: own, field_sources: { brand_identity: { by: "person" }, content_pillars: { by: "person" } }, content_pillars: [{ name: "Ours", description: "x" }] } });
    expect((await runSatelliteSetup(db, job, deps)).status).toBe("done");
    // The model is not asked for a brand a person set; the logo comes from the page itself.
    expect(deps.researchBrand).not.toHaveBeenCalled();
    const writes = rpcArgs(calls, "lifecycle_write_client").map((a) => a.p_fields as Record<string, unknown>);
    expect(writes.some((f) => "brand_identity" in f)).toBe(false);
    expect(writes.some((f) => "content_pillars" in f)).toBe(false);
    expect(writes[0]).toMatchObject({ logo_url: "https://news.example.com/logo.png" });
    // The person's colors choose the background, not the ones the site would have given.
    const [settings] = rpcArgs(calls, "lifecycle_write_design_settings");
    const ink: Array<[number, number, number]> = [[17, 34, 51]];
    const theirs = pickBackground([own.primary_color, own.secondary_color, own.accent_color], ink);
    const site = pickBackground([IDENTITY.primary_color, IDENTITY.secondary_color, IDENTITY.accent_color], ink);
    expect(theirs.hex).not.toBe(site.hex);
    expect(settings.p_background).toBe(theirs.hex);
    expect(settings.p_derived).toMatchObject({ background_from: theirs.from });
  });

  it("waits, spending nothing, while another run is setting the site up", async () => {
    const { db, calls, deps } = world({ site: { setup_status: "running", updated_at: "2026-12-09T07:57:00Z" } });
    expect(await runSatelliteSetup(db, job, deps)).toEqual({ status: "queued", reason: BUSY, available_at: "2026-12-09T08:02:00.000Z", deferred: true });
    for (const fn of PAID(deps)) expect(fn).not.toHaveBeenCalled();
    expect(statusWrites(calls)).toEqual([]);
  });

  it("answers done, spending nothing, when this job already finished", async () => {
    const { db, calls, deps } = world({ site: { setup_status: "ready", setup_at: "2026-12-09T07:55:00Z", updated_at: "2026-12-09T07:55:00Z" } });
    expect(await runSatelliteSetup(db, job, deps)).toEqual({ status: "done", result: { setup_status: "ready", setup_at: "2026-12-09T07:55:00Z", repeated: true } });
    for (const fn of PAID(deps)) expect(fn).not.toHaveBeenCalled();
    expect(statusWrites(calls)).toEqual([]);
    const failed = world({ site: { setup_status: "failed", setup_error: "The site's logo is a kind the designs cannot use.", updated_at: "2026-12-09T07:58:00Z" } });
    expect(await runSatelliteSetup(failed.db, job, failed.deps)).toEqual({ status: "failed", reason: "The site's logo is a kind the designs cannot use." });
    for (const fn of PAID(failed.deps)) expect(fn).not.toHaveBeenCalled();
  });

  it("runs again after a setup that finished before this job was queued, or a run that stopped", async () => {
    const earlier = world({ site: { setup_status: "ready", setup_at: "2026-12-01T07:00:00Z", updated_at: "2026-12-01T07:00:00Z" } });
    expect((await runSatelliteSetup(earlier.db, job, earlier.deps)).status).toBe("done");
    expect(earlier.deps.getSite).toHaveBeenCalled();
    // Running, but its last stage was saved more than 300 seconds ago: that run stopped.
    const stale = world({ site: { setup_status: "running", updated_at: "2026-12-09T07:54:59Z" } });
    expect((await runSatelliteSetup(stale.db, job, stale.deps)).status).toBe("done");
    expect(stale.deps.getSite).toHaveBeenCalled();
  });

  it("tries at most 24 articles for their images", async () => {
    const articles = Array.from({ length: 40 }, (_, i) => article(i + 1, "2026-12-01"));
    const { db, deps } = world({ articles, badImages: articles.map((a) => 1100 + a.article_id) });
    expect(await runSatelliteSetup(db, job, deps)).toEqual({ status: "failed", reason: FEW_IMAGES });
    expect(deps.readWpPost).toHaveBeenCalledTimes(24);
  });

  it("still ends failed when the failed status cannot be saved", async () => {
    const { db, deps } = world({ failedWriteRefused: true });
    deps.getSite = vi.fn(async () => null);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await runSatelliteSetup(db, job, deps)).toEqual({ status: "failed", reason: "Satellites does not know site 24." });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("could not be saved"), "Could not save the setup status: database away");
    error.mockRestore();
  });
});
