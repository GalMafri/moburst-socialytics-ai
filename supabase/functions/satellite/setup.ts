// supabase/functions/satellite/setup.ts
//
// A Satellite site's brand setup, one satellite_setup job per site (spec:
// docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, section 2). It uses what Socialytics already has
// and writes the rows the existing design pipeline reads, in this order:
//   1. the site record from Satellites (name, domain, language);
//   2. the homepage (fetchSiteHtml, researchBrand): brand_identity and the logo;
//   3. up to 8 featured images of the site's articles of the last 60 days, newest first, converted to JPEG by the
//      picture service, stored in design-references at <client_id>/satellite/<media_id>.jpg and listed in
//      clients.harvested_design_references as kept; fewer than 3 ends the setup failed (needs attention);
//   4. content pillars and keywords from the articles' titles, categories and excerpts (derivePillars);
//   5. the logo file (logoPng), the background (pickBackground) and the default logo place (placementFor),
//      confirmed with lifecycle_write_design_settings;
//   6. the visual style learned from the reference images (learnBrandStyle).
// Nothing is read or spent while Satellite spending is off. Every client field goes through writeClientFields, so a
// value a person set is never overwritten, and the model is not asked for a brand a person set. The site's
// satellite_sites.setup_status is running while this runs, then ready (with setup_at) or failed (with setup_error).

import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { costCtx, hasKey } from "../_shared/paid/index.ts";
import type { CostContext } from "../_shared/cost/context.ts";
import { fetchSiteHtml, logoOnPage, researchBrand, standaloneSvg, type BrandRead } from "../_shared/brand/research.ts";
import { derivePillars, isGenericPillars, PillarsError, type DerivedPillars, type PillarClient, type PillarPost } from "../_shared/brand/pillars.ts";
import { learnBrandStyle } from "../_shared/brand-references/learnStyle.ts";
import { lifecycleMayWrite, setBy, writeClientFields } from "../_shared/lifecycle/fields.ts";
import { libraryPaths, pickBackground, placementFor } from "../_shared/lifecycle/designSettings.ts";
import type { LogoFile } from "../_shared/lifecycle/imaging.ts";
import { textHash } from "../_shared/lifecycle/names.ts";
import type { StoredEntry } from "../_shared/brand-references/corpus.ts";
import { callPicture, PictureError, signedRead, signedWrite } from "../_shared/picture/client.ts";
import { KIT_JPEG_QUALITY, PICTURE_MAX_INPUT_BYTES } from "../_shared/picture/contract.ts";
import { fetchPublic } from "../_shared/net/safeUrl.ts";
import { getSite, recentArticles, type SatelliteArticle, type SatelliteSite } from "../_shared/satellite/satellitesApi.ts";
import { featuredImageUrl, readWpPost, wpOriginalUpload, type WpArticle } from "../_shared/satellite/wordpress.ts";
import { SPEND_OFF, spendOn } from "../_shared/satellite/spend.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const FEW_IMAGES = "The site has fewer than 3 article images to design from.";
const NOT_SATELLITE = "This client is not a linked Satellite site.";
const ARCHIVED = "The client is archived.";

/** The most article images kept as references, and the fewest a setup can design from. */
const MAX_IMAGES = 8;
const MIN_IMAGES = 3;
/** The most articles tried for their image, so a site of articles with no usable image cannot keep the run going. */
const MAX_TRIED = 3 * MAX_IMAGES;
/**
 * How long a running setup counts as alive after its last stage was saved: the worker's lease
 * (run-scheduled-jobs/worker.ts, LEASE_SECONDS). A run saves its time after each stage, so a run that is still
 * working stays inside it, and one that was killed falls out of it and is run again.
 */
export const ALIVE_MS = 300_000;
export const BUSY = "Another run is setting this site up.";
/** How far back the articles are read. */
const ARTICLE_DAYS = 60;
/** The most articles the pillars read. */
const PILLAR_ARTICLES = 30;
const REFERENCES = "design-references";
const DAY = 86_400_000;

const CLIENT_COLUMNS = [
  "id", "name", "archived_at", "field_sources", "brand_identity", "logo_url", "language", "content_pillars", "social_keywords",
  "harvested_design_references", "design_references", "brief_text", "brand_notes", "competitor_seed_notes", "strategy_doc_file_path", "primary_platforms",
].join(", ");

/** Everything the setup calls outside the database, so the tests can stand in for it. */
export interface SetupDeps {
  now(): Date;
  getSite(siteId: number): Promise<SatelliteSite | null>;
  recentArticles(domain: string, sinceDay: string): Promise<SatelliteArticle[]>;
  readWpPost(domain: string, wpPostId: number): Promise<WpArticle | null>;
  featuredImageUrl(domain: string, mediaId: number): Promise<string | null>;
  /** Reads the image at the address and stores it as a JPEG at the path in design-references. False when it could not be read or converted. */
  storeJpeg(url: string, path: string, jobId: string): Promise<boolean>;
  fetchSiteHtml: typeof fetchSiteHtml;
  researchBrand(input: Parameters<typeof researchBrand>[0]): Promise<Pick<BrandRead, "brand_identity" | "logo">>;
  derivePillars(db: Db, client: PillarClient, cost: CostContext, opts: Parameters<typeof derivePillars>[3]): Promise<DerivedPillars>;
  logoPng(db: Db, clientId: string, logoUrl: string): Promise<LogoFile | null>;
  learnBrandStyle(db: Db, clientId: string, opts: { discover: false; by: { actor: "schedule"; executionId: string } }): Promise<unknown>;
  /** An inline SVG logo stored so it has an address; null when it could not be stored. */
  storeSvgLogo(clientId: string, svg: string): Promise<string | null>;
  openaiReady(): Promise<boolean>;
  anthropicReady(): Promise<boolean>;
}

/** The setup's own calls: Satellites, the site's WordPress, the picture service, storage and the brand helpers. */
export function liveSetupDeps(db: Db): SetupDeps {
  return {
    now: () => new Date(),
    getSite: (id) => getSite(id),
    recentArticles: (domain, since) => recentArticles(domain, since),
    readWpPost: (domain, id) => readWpPost(domain, id),
    featuredImageUrl: (domain, id) => featuredImageUrl(domain, id),
    storeJpeg: (url, path, jobId) => storeJpeg(db, url, path, jobId),
    fetchSiteHtml,
    researchBrand,
    derivePillars,
    // The image libraries load only when a setup reaches the logo.
    logoPng: async (d, clientId, url) => (await import("../_shared/lifecycle/imaging.ts")).logoPng(d, clientId, url),
    learnBrandStyle: (d, clientId, opts) => learnBrandStyle(d, clientId, opts),
    storeSvgLogo: async (clientId, svg) => {
      const path = `${clientId}/brand/logo-site-${textHash(svg)}.svg`;
      const { error } = await db.storage.from("generated-media").upload(path, new TextEncoder().encode(standaloneSvg(svg)), { contentType: "image/svg+xml", upsert: true });
      return error ? null : db.storage.from("generated-media").getPublicUrl(path).data.publicUrl;
    },
    openaiReady: () => hasKey("openai"),
    anthropicReady: () => hasKey("anthropic"),
  };
}

/**
 * One article image as a JPEG reference: read from the site through fetchPublic (so an address that points
 * somewhere private is refused), stored beside its final place, converted by the picture service and the source
 * removed. False for an image that cannot be read or converted; a picture service that is unavailable throws, so
 * the setup fails with its reason instead of reading as a site with too few images.
 */
async function storeJpeg(db: Db, url: string, path: string, jobId: string): Promise<boolean> {
  const source = path.replace(/\.jpg$/, ".source");
  try {
    const res = await fetchPublic(url, { headers: { Accept: "image/*" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) { await res.body?.cancel(); return false; }
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) { await res.body?.cancel(); return false; }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > PICTURE_MAX_INPUT_BYTES) return false;
    const { error } = await db.storage.from(REFERENCES).upload(source, bytes, { contentType: type, upsert: true });
    if (error) throw new Error(`Could not store an article image: ${error.message}`);
    await callPicture(db, "transcode", {
      job: jobId, step: "satellite_setup",
      picture: await signedRead(db, REFERENCES, source),
      quality: KIT_JPEG_QUALITY,
      out: await signedWrite(db, REFERENCES, path),
    });
    return true;
  } catch (e) {
    if (e instanceof PictureError && e.transient) throw e;
    console.warn(`[satellite] article image skipped (${path}):`, e instanceof Error ? e.message : String(e));
    return false;
  } finally {
    await db.storage.from(REFERENCES).remove([source]).catch(() => undefined);
  }
}

const day = (d: Date) => d.toISOString().slice(0, 10);

async function setStatus(db: Db, clientId: string, fields: Record<string, unknown>): Promise<void> {
  const { error } = await db.from("satellite_sites").update(fields).eq("client_id", clientId);
  if (error) throw new Error(`Could not save the setup status: ${error.message}`);
}

/**
 * The failed status. A write that fails is logged and the job still ends failed: an error here would reach the
 * worker as a throw, and the worker would queue the job again and pay for the setup a second time.
 */
async function markFailed(db: Db, clientId: string, reason: string, now: Date): Promise<JobOutcome> {
  try {
    await setStatus(db, clientId, { setup_status: "failed", setup_error: reason, updated_at: now.toISOString() });
  } catch (e) {
    console.error(`[satellite] setup of ${clientId} failed (${reason}) and its status could not be saved:`, e instanceof Error ? e.message : String(e));
  }
  return { status: "failed", reason };
}

interface SiteRow { site_id: number; domain: string; setup_status: string | null; setup_error: string | null; setup_at: string | null; updated_at: string | null }

const at = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

/**
 * What an earlier run of this setup says about this one: another run is still working (the job waits, nothing is
 * spent), or this job already finished (its end is answered again). Null when the setup is to run.
 */
function earlierRun(site: SiteRow, job: ScheduledJob, now: Date): JobOutcome | null {
  if (site.setup_status === "running" && now.getTime() - at(site.updated_at) < ALIVE_MS) {
    return { status: "queued", reason: BUSY, available_at: new Date(now.getTime() + 2 * 60_000).toISOString(), deferred: true };
  }
  const created = at(job.created_at);
  if (Number.isNaN(created)) return null;
  if (site.setup_status === "ready" && at(site.setup_at) >= created) return { status: "done", result: { setup_status: "ready", setup_at: site.setup_at, repeated: true } };
  if (site.setup_status === "failed" && at(site.updated_at) >= created) return { status: "failed", reason: site.setup_error || "The setup failed." };
  return null;
}

export async function runSatelliteSetup(db: Db, job: ScheduledJob, deps: SetupDeps = liveSetupDeps(db)): Promise<JobOutcome> {
  // The switch first: while it is off nothing is read and nothing is spent.
  if (!(await spendOn(db))) return { status: "skipped", reason: SPEND_OFF };
  const clientId = job.client_id;
  const { data: site, error: siteErr } = await db.from("satellite_sites").select("client_id, site_id, domain, setup_status, setup_error, setup_at, updated_at").eq("client_id", clientId).maybeSingle();
  if (siteErr) throw new Error(`Could not read the Satellite site: ${siteErr.message}`);
  if (!site) return { status: "skipped", reason: NOT_SATELLITE };
  // Before anything is spent: a run that is still working, or a job that already finished, runs nothing.
  const earlier = earlierRun(site as SiteRow, job, deps.now());
  if (earlier) return earlier;
  const { data: client, error: clientErr } = await db.from("clients").select(CLIENT_COLUMNS).eq("id", clientId).maybeSingle();
  if (clientErr) throw new Error(`Could not read the client: ${clientErr.message}`);
  if (!client) return { status: "skipped", reason: NOT_SATELLITE };
  if (client.archived_at) return { status: "skipped", reason: ARCHIVED };

  const now = deps.now();
  await setStatus(db, clientId, { setup_status: "running", setup_error: null, updated_at: now.toISOString() });
  let out: Awaited<ReturnType<typeof setUp>>;
  try {
    out = await setUp(db, job, client, site as SiteRow, deps);
    if (!("few" in out)) {
      const done = deps.now().toISOString();
      await setStatus(db, clientId, { setup_status: "ready", setup_error: null, setup_at: done, updated_at: done });
      return { status: "done", result: out.result };
    }
  } catch (e) {
    // A failed setup ends here with its reason, never retried on its own: a person asks for it again.
    return markFailed(db, clientId, e instanceof Error ? e.message : String(e), deps.now());
  }
  return markFailed(db, clientId, FEW_IMAGES, deps.now());
}

// deno-lint-ignore no-explicit-any
type ClientRow = Record<string, any>;

async function setUp(db: Db, job: ScheduledJob, client: ClientRow, row: { site_id: number; domain: string }, deps: SetupDeps): Promise<{ few: true } | { result: Record<string, unknown> }> {
  const clientId = String(client.id);
  const cost = (feature: string) => costCtx({ clientId, feature, actor: "schedule", executionId: job.id });
  const may = (f: string) => lifecycleMayWrite(client.field_sources, f);
  // Saved after each stage, so a run that is still working is never taken for one that stopped (earlierRun).
  const alive = () => setStatus(db, clientId, { updated_at: deps.now().toISOString() });

  // 1. The site record.
  const site = await deps.getSite(row.site_id);
  if (!site) throw new Error(`Satellites does not know site ${row.site_id}.`);
  const domain = site.domain || row.domain;
  const website = `https://${domain}`;
  const language = site.language || client.language || null;

  // 2. The homepage: the brand (unless a person set it) and the logo.
  const page = await deps.fetchSiteHtml(website, { cost: cost("brand.research") });
  let read: Pick<BrandRead, "brand_identity" | "logo"> | null = null;
  if (may("brand_identity")) {
    if (!(await deps.openaiReady())) throw new Error("The AI connection for brand research is not configured.");
    read = await deps.researchBrand({ websiteUrl: website, clientName: site.site_name || client.name, cost: cost("brand.research"), page });
  }
  const logo = read?.logo ?? logoOnPage(page.html, website);
  const found = logo && "url" in logo ? logo.url : logo && "svg" in logo && may("logo_url") ? await deps.storeSvgLogo(clientId, logo.svg) : null;
  const brandFields: Record<string, unknown> = {};
  if (read?.brand_identity) brandFields.brand_identity = read.brand_identity;
  if (found && may("logo_url") && found !== client.logo_url) brandFields.logo_url = found;
  const brandWrite = await writeClientFields(db, clientId, brandFields, "lifecycle", { brand_identity: "website", logo_url: "website" });
  // What the client holds now: this run's values where they were written, else what was there (a person's included).
  const brand = brandWrite.written.includes("brand_identity") ? read!.brand_identity : client.brand_identity;
  const logoUrl: string | null = brandWrite.written.includes("logo_url") ? found : (client.logo_url as string | null) || null;

  await alive();

  // 3. The article images, newest first, up to 8, from at most 24 articles.
  const since = day(new Date(deps.now().getTime() - ARTICLE_DAYS * DAY));
  const articles = [...await deps.recentArticles(domain, since)].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const images: StoredEntry[] = [];
  const excerpts = new Map<number, string>();
  const media = new Set<number>();
  for (const a of articles.slice(0, MAX_TRIED)) {
    if (images.length >= MAX_IMAGES) break;
    if (a.wp_post_id == null) continue;
    try {
      const post = await deps.readWpPost(domain, a.wp_post_id);
      if (post?.excerpt) excerpts.set(a.article_id, post.excerpt);
      const id = post?.featuredMediaId;
      if (!id || media.has(id)) continue;
      media.add(id);
      const url = await deps.featuredImageUrl(domain, id);
      if (!url) continue;
      const path = `${clientId}/satellite/${id}.jpg`;
      if (!(await deps.storeJpeg(url, path, job.id))) continue;
      images.push({ path, posted_at: a.published_at ?? a.created_at, source_url: a.canonical_url, source_post_id: `article:${a.article_id}`, quality_checked: true, kept: true });
    } catch (e) {
      if (e instanceof PictureError && e.transient) throw e;
      console.warn(`[satellite] article ${a.article_id} gave no image:`, e instanceof Error ? e.message : String(e));
    }
  }
  if (images.length < MIN_IMAGES) return { few: true };
  // This run's images replace the ones an earlier setup stored; the client's other entries stay after them.
  const own = `${clientId}/satellite/`;
  const before = Array.isArray(client.harvested_design_references) ? client.harvested_design_references : [];
  const library = [...images, ...before.filter((e: { path?: unknown }) => !String(e?.path ?? "").startsWith(own))];
  const { error: libErr } = await db.from("clients").update({ harvested_design_references: library, design_refs_harvested_at: deps.now().toISOString() }).eq("id", clientId);
  if (libErr) throw new Error(`Could not save the reference images: ${libErr.message}`);

  await alive();

  // 4. Pillars and keywords from the articles, where a person has not set them.
  const keywords = Array.isArray(client.social_keywords) ? client.social_keywords : [];
  const wantPillars = may("content_pillars") && (isGenericPillars(client.content_pillars) || setBy(client.field_sources, "content_pillars") === "lifecycle");
  const wantKeywords = may("social_keywords") && (keywords.length === 0 || setBy(client.field_sources, "social_keywords") === "lifecycle");
  let pillars: "derived" | "kept" | "none" = wantPillars ? "none" : "kept";
  if (wantPillars || wantKeywords) {
    if (!(await deps.anthropicReady())) throw new Error("The AI connection is not configured.");
    const posts: PillarPost[] = articles.slice(0, PILLAR_ARTICLES).map((a, i) => ({
      id: `P${i + 1}`, platform: "website", format: "article", date: String(a.created_at).slice(0, 10),
      text: [a.title, a.category ? `(${a.category})` : "", excerpts.get(a.article_id) ?? ""].filter(Boolean).join(" "), label: null, top: false,
    }));
    const evidence: PillarClient = {
      id: clientId, name: site.site_name || client.name, website_url: website, brief_text: client.brief_text, brand_notes: client.brand_notes,
      social_keywords: keywords, competitor_seed_notes: client.competitor_seed_notes, strategy_doc_file_path: client.strategy_doc_file_path, primary_platforms: client.primary_platforms,
    };
    try {
      const d = await deps.derivePillars(db, evidence, cost("brand.pillars"), { language, posts });
      const fields: Record<string, unknown> = {};
      if (wantPillars && d.pillars.length) {
        Object.assign(fields, { content_pillars: d.pillars, pillars_source: d.source, pillars_derived_at: d.derived_at });
        pillars = "derived";
      }
      if (wantKeywords && d.keywords.length) fields.social_keywords = d.keywords;
      await writeClientFields(db, clientId, fields, "lifecycle", { content_pillars: "satellite_articles", social_keywords: "satellite_articles" });
    } catch (e) {
      // Articles too thin to rest a pillar on leave the pillars to a person; any other failure fails the setup.
      if (!(e instanceof PillarsError && e.code === "no_evidence")) throw e;
    }
  }

  await alive();

  // 5. The design settings: the logo file, its default place and the background.
  if (!logoUrl) throw new Error("The site shows no logo to design with.");
  // A WordPress icon link names a resized copy (a 300x300 favicon); the full-size original beside it is sharper.
  const original = wpOriginalUpload(logoUrl);
  let file: LogoFile | null = null;
  let logoFrom = logoUrl;
  if (original) {
    try {
      file = await deps.logoPng(db, clientId, original);
      if (file) logoFrom = original;
    } catch (e) {
      console.warn(`[satellite] the logo's original ${original} could not be used:`, e instanceof Error ? e.message : String(e));
    }
  }
  if (!file) file = await deps.logoPng(db, clientId, logoUrl);
  if (!file) throw new Error("The site's logo is a kind the designs cannot use.");
  const { placement, from } = placementFor(null, file.width / Math.max(1, file.height));
  const b = (brand ?? {}) as Record<string, string | null | undefined>;
  const background = pickBackground([b.primary_color, b.secondary_color, b.accent_color], file.inks?.length ? file.inks : file.ink ? [file.ink] : null, file.own);
  const paths = libraryPaths(client.design_references, library);
  const derived = { logo_from: logoFrom, logo_file: file.converted, placement_from: from, background_from: background.from, at: deps.now().toISOString(), from_satellite: true };
  const { data: wrote, error: settingsErr } = await db.rpc("lifecycle_write_design_settings", {
    p_client: clientId, p_logo_path: file.path, p_placement: placement, p_background: background.hex, p_reference_paths: paths, p_derived: derived,
  });
  if (settingsErr) throw new Error(`Could not save the design settings: ${settingsErr.message}`);

  // 6. The visual style, from the reference images just stored.
  await deps.learnBrandStyle(db, clientId, { discover: false, by: { actor: "schedule", executionId: job.id } });

  return {
    result: {
      site_id: row.site_id, domain, brand: brandWrite.written.includes("brand_identity") ? "read" : "kept", logo_url: logoUrl,
      images: images.length, articles: articles.length, pillars, settings: wrote === true ? "written" : "kept", style: "learned",
    },
  };
}
