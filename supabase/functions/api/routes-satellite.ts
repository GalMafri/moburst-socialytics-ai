/**
 * The Satellite publisher's routes (/v1/satellite/*; spec:
 * docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, sections 5
 * and 6). Satellites' team links its sites, changes their settings, runs a
 * site's brand setup again and corrects its brand; plans a week now; reads
 * the posts, edits their copy, approves or rejects them, asks for a new
 * design or new copy, and reports what was posted. Sites are addressed by
 * their Satellites site_id, posts by their Socialytics post id. Every route
 * answers the Satellites key only (a tool key whose company list holds
 * `satellites`) and the admin; a post of a site not linked is not found.
 *
 * Linking, setup, planning a week, a redesign and a rewrite start paid work,
 * so they answer 409 spend_off while Satellite spending is off; reading,
 * settings, copy edits, review and results always work. The caps
 * (satellite_caps) limit the sites linked now, the platforms a site posts to
 * and its posts per week.
 *
 * The week and post routes start their work through the functions the
 * calendar's own buttons call (calendar-posts, design-request,
 * regenerate-post-copy), acting as the key's owner and naming the site's
 * client, so the paid work is booked to that client. A refusal from one of
 * them is passed on as a refusal (actions.ts failed).
 *
 * Kept in the api function's folder: only the api function serves these routes
 * (packaging.test.ts).
 *
 * Two values the shared core's types do not list yet (_shared/api is AdVisor's
 * and is never edited here): the PATCH method, which the core's matcher, the
 * OpenAPI document and the docs already handle as any other method, and the
 * spend_off error code the spec names.
 */
import { parseLimit } from "../_shared/api/cursor.ts";
import { ApiError, forbidden, invalid, notFound, type ErrorCode } from "../_shared/api/errors.ts";
import type { AuthContext, Method, Route, RouteContext } from "../_shared/api/router.ts";
import { plannableWeeks } from "../_shared/calendar/planState.ts";
import { COPY_MAX, CTA_MAX, HASHTAGS_MAX } from "../_shared/calendar/saveCopy.ts";
import type { CallResult } from "../_shared/invoke.ts";
import { DEFAULT_TIMEZONE, SATELLITE_PLATFORMS } from "../_shared/satellite/constants.ts";
import { SatellitesError, type SatelliteSite } from "../_shared/satellite/satellitesApi.ts";
import { SPEND_OFF, type SatelliteCaps } from "../_shared/satellite/spend.ts";
import { SATELLITE_POST_STATUSES, type SatellitePostStatus } from "../_shared/satellite/status.ts";
import { isVideoPost } from "../_shared/satellite/video.ts";
import type { CardOptions, CardPost } from "../_shared/satellite/cards/make.ts";
import { CardError } from "../_shared/satellite/cards/text.ts";
import { failed, NO_ACTOR, type CalendarPostRow } from "../_shared/socialytics-api/actions.ts";
import {
  SatelliteStoreError, type SatelliteBrandChange, type SatellitePostFilters, type SatellitePostRow, type SatelliteResultInput, type SatelliteSitePatch, type SatelliteSiteRow, type SatelliteStore,
} from "../_shared/socialytics-api/satellite-store.ts";
import { satelliteBrandOut, satellitePostOut, satelliteSiteOut } from "../_shared/socialytics-api/serializers.ts";
import { pageFrom } from "../_shared/socialytics-api/store.ts";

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
  /** A calendar post's planning fields (pillar, idea, visual, report) for a redesign or a rewrite. */
  calendarPost(clientId: string, postKey: string): Promise<CalendarPostRow | null>;
  /**
   * Asks again for a ready week's designs (_shared/satellite/packJob.ts queueSatellitePack): a new pack when the
   * earlier one ended skipped, nothing while one is open or done. Null when done; otherwise why not.
   */
  requeuePack(clientId: string, planId: string): Promise<string | null>;
  /** Makes a post's text cards and puts them on the post (_shared/satellite/cards/make.ts). */
  makeCards(post: CardPost, opts: CardOptions): Promise<{ iterationId: string; slides: number }>;
  /** The time now; the clock in tests. */
  now?(): Date;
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
const NOTE_MAX = 2000;
const HASHTAG_MAX = 100;
const RESULT_URL_MAX = 2000;
const ERROR_MAX = 2000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;
const RESULT_STATUSES = ["posted", "failed", "skipped"] as const;

export const NO_DESIGN = "There is no design to approve yet.";
export const DESIGNING = "A design is already being made.";
export const NO_VIDEO = "Video is not made in this release.";
export const NO_COPY = "The post has no copy yet, so there is nothing to design from.";
export const PAUSED_SITE = "The site is paused. Resume it to plan a week.";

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

/** A day (yyyy-mm-dd) that is a real date. */
function dayOf(v: unknown, name: string): string {
  if (typeof v !== "string" || !DAY.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
    throw invalid(`${name} must be a date (yyyy-mm-dd).`, { field: name });
  }
  return v;
}
/** The week to plan: absent, or its Monday. */
function weekOf(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const refuse = () => invalid("week must be a Monday (yyyy-mm-dd).", { field: "week" });
  let day: string;
  try {
    day = dayOf(v, "week");
  } catch {
    throw refuse();
  }
  if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 1) throw refuse();
  return day;
}
/** A note: absent (undefined), or 1 to NOTE_MAX characters. */
function noteOf(body: Record<string, unknown>, required: boolean): string | undefined {
  if (!required && (body.note === undefined || body.note === null || body.note === "")) return undefined;
  return textOf(body.note, "note", NOTE_MAX);
}
function postFilters(ctx: RouteContext): SatellitePostFilters {
  const get = (name: string) => ctx.query.get(name)?.trim() || undefined;
  const f: SatellitePostFilters = {};
  const site = get("site_id");
  if (site !== undefined) {
    if (!/^\d{1,10}$/.test(site) || Number(site) < 1 || Number(site) > 2_147_483_647) throw invalid("site_id must be a whole number above 0.", { field: "site_id" });
    f.siteId = Number(site);
  }
  const status = get("status");
  if (status !== undefined) {
    if (!(SATELLITE_POST_STATUSES as readonly string[]).includes(status)) throw invalid(`status must be one of ${SATELLITE_POST_STATUSES.join(", ")}.`, { field: "status" });
    f.status = status as SatellitePostStatus;
  }
  const from = get("from"), to = get("to");
  if (from !== undefined) f.from = dayOf(from, "from");
  if (to !== undefined) f.to = dayOf(to, "to");
  if (f.from && f.to && f.from > f.to) throw invalid("from must be on or before to.", { field: "from" });
  return f;
}
/** The copy fields a PATCH sends; at least one. */
function copyEditOf(body: Record<string, unknown>): { copy?: string; hashtags?: string[]; cta?: string } {
  const out: { copy?: string; hashtags?: string[]; cta?: string } = {};
  if (has(body, "copy")) out.copy = textOf(body.copy, "copy", COPY_MAX);
  if (has(body, "hashtags")) {
    const list = body.hashtags;
    const refuse = () => invalid(`hashtags must be a list of at most ${HASHTAGS_MAX} hashtags, each at most ${HASHTAG_MAX} characters.`, { field: "hashtags" });
    if (!Array.isArray(list) || list.length > HASHTAGS_MAX || list.some((h) => typeof h !== "string" || h.trim().length > HASHTAG_MAX)) throw refuse();
    out.hashtags = (list as string[]).map((h) => h.trim()).filter(Boolean);
  }
  if (has(body, "cta")) out.cta = textOf(body.cta, "cta", CTA_MAX);
  if (!Object.keys(out).length) throw invalid("Send copy, hashtags or cta.");
  return out;
}
function resultOf(body: Record<string, unknown>): SatelliteResultInput {
  const status = body.status;
  if (typeof status !== "string" || !(RESULT_STATUSES as readonly string[]).includes(status)) throw invalid("status must be posted, failed or skipped.", { field: "status" });
  let post_url: string | null = null;
  if (body.post_url !== undefined && body.post_url !== null) {
    const refuse = () => invalid("post_url must be an https:// address.", { field: "post_url" });
    const raw = typeof body.post_url === "string" ? body.post_url.trim() : "";
    if (!raw || raw.length > RESULT_URL_MAX) throw refuse();
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw refuse();
    }
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) throw refuse();
    post_url = url.toString();
  }
  let posted_at: string | null = null;
  if (body.posted_at !== undefined && body.posted_at !== null) {
    const raw = typeof body.posted_at === "string" ? body.posted_at.trim() : "";
    const ms = DATE_TIME.test(raw) ? Date.parse(raw) : NaN;
    if (!Number.isFinite(ms)) throw invalid("posted_at must be a date and time (ISO 8601), such as 2026-12-16T14:30:00Z.", { field: "posted_at" });
    posted_at = new Date(ms).toISOString();
  }
  let error: string | null = null;
  if (body.error !== undefined && body.error !== null) {
    if (typeof body.error !== "string" || body.error.trim().length > ERROR_MAX) throw invalid(`error must be text of at most ${ERROR_MAX} characters.`, { field: "error" });
    error = body.error.trim() || null;
  }
  return { status: status as SatelliteResultInput["status"], post_url, posted_at, error };
}
const textIn = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const tagsIn = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);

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
  /** The post in the path, when it is a linked site's. */
  const linkedPost = async (ctx: RouteContext): Promise<SatellitePostRow> => {
    const p = await store.post(ctx.params.id);
    if (!p) throw notFound("Satellite post");
    return p;
  };
  /** The post as it is now, read again after a write. */
  const postNow = async (id: string) => {
    const p = await store.post(id);
    if (!p) throw notFound("Satellite post");
    return satellitePostOut(p);
  };
  const actor = async (ctx: RouteContext): Promise<string> => {
    const id = await deps.actingUser(ctx.auth);
    if (!id) throw forbidden(NO_ACTOR);
    return id;
  };
  const planning = async (p: SatellitePostRow): Promise<CalendarPostRow> => {
    const c = await deps.calendarPost(p.client_id, p.post_key);
    if (!c) throw notFound("Satellite post");
    return c;
  };
  /** calendar-posts save_copy, acting as the key's owner; a refusal is passed on. */
  const saveCopy = async (body: Record<string, unknown>, actAs: string) => {
    const r = await deps.call("calendar-posts", { action: "save_copy", ...body }, actAs);
    if (!r.ok) throw failed(r, "The copy could not be saved");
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
    {
      method: "POST", path: "/v1/satellite/sites/:site_id/weeks", auth: "key", scope: "run",
      doc: {
        summary: "Plan a Satellite site's week now: the Monday named, or the earliest week without a plan up to four weeks ahead (400 for a week outside them; 409 spend_off while Satellite spending is off). A ready week named again keeps its posts, and gets its designs made again when they were skipped",
        tag: TAG, body: "PlanSatelliteWeekInput", response: "SatelliteWeekPlanned", status: 202,
      },
      handler: async (ctx) => {
        await guard(ctx);
        const week = weekOf(obj(ctx.body).week);
        const s = await linkedSite(ctx);
        // The weeks calendar-posts plan_next_week takes, in the site's time zone. A week outside them is refused,
        // never swapped for another week, so a request sent again never plans an extra week.
        if (week) {
          const open = plannableWeeks(String(s.client.timezone || "UTC"), deps.now?.() ?? new Date());
          if (!open.includes(week)) throw invalid(`week must be one of the weeks that can be planned now: a Monday from ${open[0]} to ${open[open.length - 1]}.`, { field: "week" });
        }
        if (s.paused) throw conflict(PAUSED_SITE);
        if (!(await deps.spendOn())) throw spendOff();
        const r = await deps.call("calendar-posts", { action: "plan_next_week", client_id: s.client_id, ...(week ? { week } : {}) }, await actor(ctx));
        if (!r.ok) throw failed(r, "The week could not be planned");
        const d = obj(r.data);
        const plan = obj(d.plan);
        // A week already planned is answered as it is. Its designs are asked for again, which queues a new pack only
        // when the last one ended skipped (spending was off or the site paused when it ran).
        if (plan.status === "ready" && typeof plan.id === "string" && plan.id) {
          const why = await deps.requeuePack(s.client_id, plan.id);
          if (why) throw new Error(why);
        }
        return { status: 202, body: { data: { plan_id: textIn(plan.id), week: textIn(d.week) ?? textIn(plan.week_start) } } };
      },
    },
    {
      method: "GET", path: "/v1/satellite/posts", auth: "key", scope: "read",
      doc: {
        summary: "List the linked Satellite sites' posts, newest first, filtered by site, status and post date", tag: TAG, response: "SatellitePostList", list: true,
        query: {
          site_id: { type: "integer", description: "One site's posts." },
          status: { type: "string", enum: [...SATELLITE_POST_STATUSES], description: "Posts with this status only." },
          from: { type: "string", description: "Posts on or after this day (yyyy-mm-dd)." },
          to: { type: "string", description: "Posts on or before this day (yyyy-mm-dd)." },
        },
      },
      handler: async (ctx) => {
        await guard(ctx);
        const f = postFilters(ctx);
        const page = await store.posts(f, pageFrom(parseLimit(ctx.query.get("limit")), ctx.query.get("cursor")));
        // The store's own cursor: past a page's candidate limit it goes on after the last post looked at.
        return { status: 200, body: { data: page.data.map(satellitePostOut), next_cursor: page.next_cursor } };
      },
    },
    {
      method: "GET", path: "/v1/satellite/posts/:id", auth: "key", scope: "read",
      doc: { summary: "One Satellite post with its design, review and result", tag: TAG, response: "SatellitePost" },
      handler: async (ctx) => {
        await guard(ctx);
        return { status: 200, body: { data: satellitePostOut(await linkedPost(ctx)) } };
      },
    },
    {
      method: PATCH, path: "/v1/satellite/posts/:id", auth: "key", scope: "run",
      doc: { summary: "Edit a Satellite post's copy, hashtags or call to action (an approval is for the copy it saw, so the post needs review again)", tag: TAG, body: "UpdateSatellitePostInput", response: "SatellitePost" },
      handler: async (ctx) => {
        await guard(ctx);
        const edit = copyEditOf(obj(ctx.body));
        const p = await linkedPost(ctx);
        await saveCopy({
          client_id: p.client_id, calendar_post_key: p.post_key, post_copy: edit.copy ?? p.copy,
          ...(edit.hashtags ? { hashtags: edit.hashtags } : {}), ...(edit.cta ? { cta: edit.cta } : {}), source: "calendar",
        }, await actor(ctx));
        return { status: 200, body: { data: await postNow(p.id) } };
      },
    },
    {
      method: "POST", path: "/v1/satellite/posts/:id/approve", auth: "key", scope: "run",
      doc: { summary: "Approve a Satellite post's current design and copy", tag: TAG, response: "SatellitePost" },
      handler: async (ctx) => {
        await guard(ctx);
        const p = await linkedPost(ctx);
        if (!p.selected || !p.selected.media_urls.length) throw conflict(NO_DESIGN);
        const out = await store.review(p.id, "approved", null);
        if (!out) throw notFound("Satellite post");
        return { status: 200, body: { data: satellitePostOut(out) } };
      },
    },
    {
      method: "POST", path: "/v1/satellite/posts/:id/reject", auth: "key", scope: "run",
      doc: { summary: "Reject a Satellite post's current design and copy, with a note", tag: TAG, body: "RejectSatellitePostInput", response: "SatellitePost" },
      handler: async (ctx) => {
        await guard(ctx);
        const note = noteOf(obj(ctx.body), false);
        const p = await linkedPost(ctx);
        const out = await store.review(p.id, "rejected", note ?? null);
        if (!out) throw notFound("Satellite post");
        return { status: 200, body: { data: satellitePostOut(out) } };
      },
    },
    {
      method: "POST", path: "/v1/satellite/posts/:id/redesign", auth: "key", scope: "run",
      doc: { summary: "Make new text cards for a Satellite post now, with an optional note for the words (409 spend_off while Satellite spending is off, 502 when the cards cannot be made)", tag: TAG, body: "RedesignSatellitePostInput", response: "SatellitePost", status: 202 },
      handler: async (ctx) => {
        await guard(ctx);
        const note = noteOf(obj(ctx.body), false);
        const p = await linkedPost(ctx);
        if (!(await deps.spendOn())) throw spendOff();
        if (isVideoPost(p.format, p.platform)) throw conflict(NO_VIDEO);
        if (p.open_request) throw conflict(DESIGNING);
        if (!p.copy.trim()) throw conflict(NO_COPY);
        // Text cards in the site's brand colors (cards/make.ts), made now: the post answers with its new design.
        try {
          await deps.makeCards({ id: p.id, client_id: p.client_id, post_key: p.post_key, platform: p.platform, format: p.format, copy: p.copy }, { actAs: await actor(ctx), actor: "api", executionId: p.id, note: note ?? null });
        } catch (e) {
          if (e instanceof CardError) throw new ApiError(502, "upstream_failed", `The design could not be made: ${e.message}`);
          throw e;
        }
        return { status: 202, body: { data: await postNow(p.id) } };
      },
    },
    {
      method: "POST", path: "/v1/satellite/posts/:id/rewrite", auth: "key", scope: "run",
      doc: { summary: "Write a Satellite post's copy again from a note and save it (409 spend_off while Satellite spending is off)", tag: TAG, body: "RewriteSatellitePostInput", response: "SatellitePost" },
      handler: async (ctx) => {
        await guard(ctx);
        const note = noteOf(obj(ctx.body), true)!;
        const p = await linkedPost(ctx);
        if (!(await deps.spendOn())) throw spendOff();
        const actAs = await actor(ctx);
        const c = await planning(p);
        // The calendar's Regenerate with a note, then its save as a regeneration (CopyEditor.tsx).
        const r = await deps.call("regenerate-post-copy", {
          client_id: p.client_id, platform: p.platform, concept: textIn(c.rationale) ?? p.copy, pillar: c.pillar, format: p.format,
          current_copy: p.copy, current_cta: p.cta, ...(c.visual_direction ? { current_visual: c.visual_direction } : {}), note,
        }, actAs);
        const gen = obj(obj(r.data).post);
        const copy = textIn(gen.caption_angle);
        if (!r.ok || !copy) throw failed(r.ok ? { ...r, status: 502 } : r, "The copy could not be written again");
        const cta = textIn(gen.CTA) ?? textIn(gen.cta) ?? p.cta;
        const visual = textIn(gen.visual_direction);
        await saveCopy({
          client_id: p.client_id, report_id: c.report_id, calendar_post_key: p.post_key, platform: p.platform, format: p.format, post_copy: copy,
          ...("hashtags" in gen ? { hashtags: tagsIn(gen.hashtags) } : {}), ...(cta ? { cta } : {}), ...(visual ? { visual_direction: visual } : {}),
          source: "regeneration", note, previous_copy: p.copy,
        }, actAs);
        return { status: 200, body: { data: await postNow(p.id) } };
      },
    },
    {
      method: "POST", path: "/v1/satellite/posts/:id/results", auth: "key", scope: "run",
      doc: { summary: "Report what happened to a Satellite post: posted with its live address, failed with the error, or skipped", tag: TAG, body: "SatellitePostResultInput", response: "SatellitePost" },
      handler: async (ctx) => {
        await guard(ctx);
        const result = resultOf(obj(ctx.body));
        const p = await linkedPost(ctx);
        const out = await store.result(p.id, result);
        if (!out) throw notFound("Satellite post");
        return { status: 200, body: { data: satellitePostOut(out) } };
      },
    },
  ];
}
