/**
 * The Satellite publisher's site and brand routes (/v1/satellite/*; spec:
 * docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, section 6).
 * Satellites' team links its sites, changes their settings, runs a site's
 * brand setup again and corrects its brand here; sites are addressed by their
 * Satellites site_id. Every route answers the Satellites key only (a tool key
 * whose company list holds `satellites`) and the admin.
 *
 * Linking and setup start paid work, so they answer 409 spend_off while
 * Satellite spending is off; reading and settings always work. The caps
 * (satellite_caps) limit the sites linked now, the platforms a site posts to
 * and its posts per week.
 *
 * Kept in the api function's folder: only the api function serves these routes
 * (packaging.test.ts).
 *
 * Two values the shared core's types do not list yet (_shared/api is AdVisor's
 * and is never edited here): the PATCH method, which the core's matcher, the
 * OpenAPI document and the docs already handle as any other method, and the
 * spend_off error code the spec names.
 */
import { ApiError, forbidden, invalid, notFound, type ErrorCode } from "../_shared/api/errors.ts";
import type { AuthContext, Method, Route, RouteContext } from "../_shared/api/router.ts";
import type { CallResult } from "../_shared/invoke.ts";
import { DEFAULT_TIMEZONE, SATELLITE_PLATFORMS } from "../_shared/satellite/constants.ts";
import { SatellitesError, type SatelliteSite } from "../_shared/satellite/satellitesApi.ts";
import { SPEND_OFF, type SatelliteCaps } from "../_shared/satellite/spend.ts";
import { NO_ACTOR } from "../_shared/socialytics-api/actions.ts";
import { SatelliteStoreError, type SatelliteBrandChange, type SatelliteSitePatch, type SatelliteSiteRow, type SatelliteStore } from "../_shared/socialytics-api/satellite-store.ts";
import { satelliteBrandOut, satelliteSiteOut } from "../_shared/socialytics-api/serializers.ts";

export interface SatelliteRouteDeps {
  store: SatelliteStore;
  /** Moburst's Satellites API (_shared/satellite/satellitesApi.ts). */
  satellites: { getSite(siteId: number): Promise<SatelliteSite | null> };
  /** Whether a person turned Satellite spending on (_shared/satellite/spend.ts). */
  spendOn(): Promise<boolean>;
  caps(): Promise<SatelliteCaps>;
  /** Queues a scheduled job; false when one of its kind is already open for the client. */
  queueJob(kind: string, clientId: string, payload: Record<string, unknown>): Promise<boolean>;
  /** An internal function, called as the project acting for `actAs` (the week and post routes). */
  call(name: string, body: unknown, actAs: string): Promise<CallResult>;
  /** The person a caller acts as: the signed-in person, else the API key's owner. */
  actingUser(auth: AuthContext): Promise<string | null>;
}

const PATCH = "PATCH" as Method;
const TAG = "Satellite";
const SETUP = "satellite_setup";
/** The posts per week of a site linked without one (the satellite_sites default), held under the cap. */
const DEFAULT_POSTS_PER_WEEK = 3;
const MAX_URL = 500;
const MAX_TONE = 300;
const MAX_PILLARS = 8;
const MAX_PILLAR_NAME = 80;
const MAX_PILLAR_TEXT = 300;
const HEX = /^#[0-9a-f]{6}$/i;
/** The brand fields as the refusal names them. */
const BRAND_FIELD_NAMES: Record<string, string> = { brand_identity: "the colors and tone", content_pillars: "the pillars" };

const spendOff = () => new ApiError(409, "spend_off" as ErrorCode, SPEND_OFF);
const conflict = (message: string) => new ApiError(409, "conflict", message);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const has = (body: Record<string, unknown>, name: string) => body[name] !== undefined;

function siteIdOf(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2_147_483_647) throw invalid("site_id must be a whole number above 0.", { field: "site_id" });
  return v;
}
/** The site in the path; a site_id that is not a number names no site. */
function siteParam(ctx: RouteContext): number {
  const raw = ctx.params.site_id;
  if (!/^\d{1,10}$/.test(raw) || Number(raw) < 1 || Number(raw) > 2_147_483_647) throw notFound("Satellite site");
  return Number(raw);
}
function platformsOf(v: unknown, caps: SatelliteCaps): string[] {
  if (!Array.isArray(v)) throw invalid("platforms must be a list of platform names.", { field: "platforms" });
  const out: string[] = [];
  for (const p of v) {
    const name = typeof p === "string" ? SATELLITE_PLATFORMS.find((k) => k.toLowerCase() === p.trim().toLowerCase()) : undefined;
    if (!name) throw invalid(`platforms must be some of ${SATELLITE_PLATFORMS.join(", ")}.`, { field: "platforms" });
    if (!out.includes(name)) out.push(name);
  }
  if (!out.length) throw invalid("platforms needs at least one platform.", { field: "platforms" });
  if (out.length > caps.platforms) throw invalid(`A site can post to at most ${caps.platforms} platform${caps.platforms === 1 ? "" : "s"}.`, { field: "platforms" });
  return out;
}
function paceOf(v: unknown, caps: SatelliteCaps): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > caps.posts_per_week) throw invalid(`posts_per_week must be a whole number from 1 to ${caps.posts_per_week}.`, { field: "posts_per_week" });
  return v;
}
function flagOf(v: unknown, name: string): boolean {
  if (typeof v !== "boolean") throw invalid(`${name} must be true or false.`, { field: name });
  return v;
}
function timezoneOf(v: unknown): string {
  const tz = typeof v === "string" ? v.trim() : "";
  try {
    if (tz && tz.length <= 64) {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    }
  } catch {
    // Not a time zone this runtime knows: refused below.
  }
  throw invalid("timezone must be an IANA time zone, such as America/New_York.", { field: "timezone" });
}
/** An https address, or null to remove it. */
function callbackOf(v: unknown): string | null {
  if (v === null) return null;
  const refuse = () => invalid("callback_url must be an https:// address, or null.", { field: "callback_url" });
  if (typeof v !== "string" || !v.trim() || v.trim().length > MAX_URL) throw refuse();
  let url: URL;
  try {
    url = new URL(v.trim());
  } catch {
    throw refuse();
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw refuse();
  return url.toString();
}
function textOf(v: unknown, name: string, max: number): string {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t || t.length > max) throw invalid(`${name} must be 1 to ${max} characters.`, { field: name });
  return t;
}

function brandChangeOf(body: Record<string, unknown>): SatelliteBrandChange {
  const change: SatelliteBrandChange = {};
  if (has(body, "tone_of_voice")) change.tone_of_voice = textOf(body.tone_of_voice, "tone_of_voice", MAX_TONE);
  if (has(body, "colors")) {
    const c = body.colors;
    if (!c || typeof c !== "object" || Array.isArray(c)) throw invalid("colors must be an object with primary, secondary or accent.", { field: "colors" });
    const colors: NonNullable<SatelliteBrandChange["colors"]> = {};
    for (const k of ["primary", "secondary", "accent"] as const) {
      const v = (c as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (typeof v !== "string" || !HEX.test(v.trim())) throw invalid(`colors.${k} must be a hex color such as #1A2B3C.`, { field: `colors.${k}` });
      colors[k] = v.trim().toUpperCase();
    }
    if (!Object.keys(colors).length) throw invalid("colors must be an object with primary, secondary or accent.", { field: "colors" });
    change.colors = colors;
  }
  if (has(body, "pillars")) {
    const list = body.pillars;
    if (!Array.isArray(list) || !list.length || list.length > MAX_PILLARS) throw invalid(`pillars must be a list of 1 to ${MAX_PILLARS} pillars.`, { field: "pillars" });
    change.pillars = list.map((p, i) => {
      const o = obj(p);
      const description = o.description == null || o.description === "" ? null : textOf(o.description, `pillars[${i}].description`, MAX_PILLAR_TEXT);
      return { name: textOf(o.name, `pillars[${i}].name`, MAX_PILLAR_NAME), description };
    });
  }
  if (!Object.keys(change).length) throw invalid("Send tone_of_voice, colors or pillars.");
  return change;
}

export function satelliteRoutes(deps: SatelliteRouteDeps): Route[] {
  const { store } = deps;

  /** Every handler starts here: only the Satellites key and the admin reach these routes. */
  const guard = async (ctx: RouteContext) => {
    if (!(await store.reachesSatellites(ctx.auth))) throw forbidden("This route is for the Satellites key.");
  };
  const linkedSite = async (ctx: RouteContext): Promise<SatelliteSiteRow> => {
    const s = await store.site(siteParam(ctx));
    if (!s) throw notFound("Satellite site");
    return s;
  };
  const siteOut = async (s: SatelliteSiteRow) => satelliteSiteOut(s, (await store.lastWeeks([s.client_id])).get(s.client_id) ?? null);
  /** The site as it is now, read again after a write. */
  const reread = async (siteId: number) => {
    const s = await store.site(siteId);
    if (!s) throw notFound("Satellite site");
    return siteOut(s);
  };
  /** Queues the site's brand setup; one already open stays the only one. */
  const queueSetup = async (s: SatelliteSiteRow) => {
    if (await deps.queueJob(SETUP, s.client_id, { site_id: s.site_id })) await store.setupQueued(s.client_id);
  };

  return [
    {
      method: "GET", path: "/v1/satellite/sites", auth: "key", scope: "read",
      doc: { summary: "List the linked Satellite sites with their status and settings", tag: TAG, response: "SatelliteSiteList" },
      handler: async (ctx) => {
        await guard(ctx);
        const sites = await store.sites();
        const weeks = await store.lastWeeks(sites.map((s) => s.client_id));
        return { status: 200, body: { data: sites.map((s) => satelliteSiteOut(s, weeks.get(s.client_id) ?? null)), next_cursor: null } };
      },
    },
    {
      method: "POST", path: "/v1/satellite/sites", auth: "key", scope: "run",
      doc: { summary: "Link a Satellite site and start its brand setup (409 spend_off while Satellite spending is off)", tag: TAG, body: "LinkSatelliteSiteInput", response: "SatelliteSite", status: 201 },
      handler: async (ctx) => {
        await guard(ctx);
        const body = obj(ctx.body);
        const siteId = siteIdOf(body.site_id);
        const caps = await deps.caps();
        const platforms = platformsOf(body.platforms, caps);
        const postsPerWeek = has(body, "posts_per_week") ? paceOf(body.posts_per_week, caps) : Math.min(DEFAULT_POSTS_PER_WEEK, caps.posts_per_week);
        const reviewRequired = has(body, "review_required") ? flagOf(body.review_required, "review_required") : undefined;
        const timezone = has(body, "timezone") ? timezoneOf(body.timezone) : DEFAULT_TIMEZONE;
        const callbackUrl = has(body, "callback_url") ? callbackOf(body.callback_url) : undefined;

        // A site linked now is answered as it is: linking it again starts nothing.
        const now = await store.site(siteId);
        if (now) return { status: 200, body: { data: await siteOut(now) } };
        if (!(await deps.spendOn())) throw spendOff();
        // The sites linked now; a site unlinked before and linked again counts as a new one.
        if ((await store.sites()).length >= caps.sites) throw conflict(`Satellite publishing is limited to ${caps.sites} site${caps.sites === 1 ? "" : "s"}. Unlink one, or ask a Socialytics admin to raise the limit.`);
        const actor = await deps.actingUser(ctx.auth);
        if (!actor) throw forbidden(NO_ACTOR);

        let remote: SatelliteSite | null;
        try {
          remote = await deps.satellites.getSite(siteId);
        } catch (e) {
          if (e instanceof SatellitesError) throw new ApiError(502, "upstream_failed", e.message);
          throw e;
        }
        if (!remote) throw new ApiError(404, "not_found", `No Satellite site ${siteId}.`);

        let linked: Awaited<ReturnType<SatelliteStore["linkSite"]>>;
        try {
          linked = await store.linkSite({
            site_id: siteId, domain: remote.domain, platforms, posts_per_week: postsPerWeek, review_required: reviewRequired, callback_url: callbackUrl,
            callback_key_hash: ctx.auth.keyHash, linked_by: actor,
            client: { name: remote.site_name || remote.domain, website_url: `https://${remote.domain}`, language: remote.language, timezone, created_by: actor },
          });
        } catch (e) {
          // Another client already has the brand's name or website (clients_one_per_brand), in the database's words.
          if (e instanceof SatelliteStoreError && e.code === "23505") throw conflict(e.message);
          throw e;
        }
        if (!linked.created) return { status: 200, body: { data: await siteOut(linked.site) } };
        await queueSetup(linked.site);
        return { status: 201, body: { data: await reread(siteId) } };
      },
    },
    {
      method: "GET", path: "/v1/satellite/sites/:site_id", auth: "key", scope: "read",
      doc: { summary: "One linked Satellite site", tag: TAG, response: "SatelliteSite" },
      handler: async (ctx) => {
        await guard(ctx);
        return { status: 200, body: { data: await siteOut(await linkedSite(ctx)) } };
      },
    },
    {
      method: PATCH, path: "/v1/satellite/sites/:site_id", auth: "key", scope: "run",
      doc: { summary: "Change a Satellite site's settings, or pause it", tag: TAG, body: "UpdateSatelliteSiteInput", response: "SatelliteSite" },
      handler: async (ctx) => {
        await guard(ctx);
        const body = obj(ctx.body);
        const siteId = siteParam(ctx);
        const caps = has(body, "platforms") || has(body, "posts_per_week") ? await deps.caps() : null;
        const patch: SatelliteSitePatch = {};
        if (caps && has(body, "platforms")) patch.platforms = platformsOf(body.platforms, caps);
        if (caps && has(body, "posts_per_week")) patch.posts_per_week = paceOf(body.posts_per_week, caps);
        if (has(body, "review_required")) patch.review_required = flagOf(body.review_required, "review_required");
        if (has(body, "paused")) patch.paused = flagOf(body.paused, "paused");
        if (has(body, "timezone")) patch.timezone = timezoneOf(body.timezone);
        if (has(body, "callback_url")) {
          patch.callback_url = callbackOf(body.callback_url);
          // The callback is signed with the hash of the key that set it (the admin session has none: the stored one stays).
          if (patch.callback_url && ctx.auth.keyHash) patch.callback_key_hash = ctx.auth.keyHash;
        }
        const s = await store.updateSite(siteId, patch);
        if (!s) throw notFound("Satellite site");
        return { status: 200, body: { data: await siteOut(s) } };
      },
    },
    {
      method: "DELETE", path: "/v1/satellite/sites/:site_id", auth: "key", scope: "run",
      doc: { summary: "Unlink a Satellite site (its client is archived; linking it again picks its history back up)", tag: TAG, response: "Empty", status: 204 },
      handler: async (ctx) => {
        await guard(ctx);
        if (!(await store.unlinkSite(siteParam(ctx)))) throw notFound("Satellite site");
        return { status: 204, body: null };
      },
    },
    {
      method: "POST", path: "/v1/satellite/sites/:site_id/setup", auth: "key", scope: "run",
      doc: { summary: "Run a Satellite site's brand setup again (409 spend_off while Satellite spending is off)", tag: TAG, response: "SatelliteSite", status: 202 },
      handler: async (ctx) => {
        await guard(ctx);
        const s = await linkedSite(ctx);
        if (!(await deps.spendOn())) throw spendOff();
        await queueSetup(s);
        return { status: 202, body: { data: await reread(s.site_id) } };
      },
    },
    {
      method: "GET", path: "/v1/satellite/sites/:site_id/brand", auth: "key", scope: "read",
      doc: { summary: "A Satellite site's logo, colors, font, tone, pillars and reference images", tag: TAG, response: "SatelliteBrand" },
      handler: async (ctx) => {
        await guard(ctx);
        const b = await store.brand(siteParam(ctx));
        if (!b) throw notFound("Satellite site");
        return { status: 200, body: { data: satelliteBrandOut(b) } };
      },
    },
    {
      method: PATCH, path: "/v1/satellite/sites/:site_id/brand", auth: "key", scope: "run",
      doc: { summary: "Correct a Satellite site's tone, pillars or colors (a later brand setup keeps the correction)", tag: TAG, body: "UpdateSatelliteBrandInput", response: "SatelliteBrand" },
      handler: async (ctx) => {
        await guard(ctx);
        const siteId = siteParam(ctx);
        const change = brandChangeOf(obj(ctx.body));
        const out = await store.updateBrand(siteId, change);
        if (!out) throw notFound("Satellite site");
        if ("kept" in out) {
          const what = out.kept.map((f) => BRAND_FIELD_NAMES[f] ?? f).join(" and ");
          throw conflict(`A person at Moburst set ${what} in Socialytics, so they were kept. Ask that person to change them in Socialytics.`);
        }
        return { status: 200, body: { data: satelliteBrandOut(out.brand) } };
      },
    },
  ];
}
