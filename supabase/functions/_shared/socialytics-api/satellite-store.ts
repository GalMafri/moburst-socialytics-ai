/**
 * The reads and writes of the Satellite API (/v1/satellite/*; spec:
 * docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, sections 5
 * and 6), behind one interface so the routes are tested with a fake. Sites
 * are addressed by their Satellites site_id, posts by their calendar post id.
 * A site counts as linked while its client is not archived; unlinking
 * archives the client and keeps the site row, its posts, reviews and
 * results, so linking it again picks its history back up.
 *
 * A post's status is worked out, never stored (satellite/status.ts), so a
 * list filtered by status reads the candidate posts (the sites and the date
 * window), works out each one's status and keeps the matches: in batches of
 * CANDIDATE_BATCH, until the page is full, the posts run out or
 * CANDIDATE_LIMIT posts were looked at. Pages follow the API's keyset
 * (created_at desc, id desc) and carry their own next_cursor: after the last
 * post of a full page, or, when the candidate limit stopped the read, after
 * the last candidate looked at, so the next call goes on from there.
 */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { encodeCursor, type Cursor } from "../api/cursor.ts";
import type { AuthContext } from "../api/router.ts";
import { satelliteReachOver } from "../satellite/scope.ts";
import { copyHash, readPostFacts, satellitePostStatus, type ResultRow, type ReviewRow, type SatellitePostStatus, type SelectedDesign } from "../satellite/status.ts";
import { isId, type Page } from "./store.ts";

/** Candidate posts read per query while filtering by status. */
export const CANDIDATE_BATCH = 500;
/** The most candidate posts one page looks at while filtering by status; past it the page ends with a cursor to go on. */
export const CANDIDATE_LIMIT = 2_000;

export interface SatelliteSiteRow {
  client_id: string; site_id: number; domain: string; platforms: string[]; posts_per_week: number; review_required: boolean; paused: boolean;
  callback_url: string | null; setup_status: "queued" | "running" | "ready" | "failed"; setup_error: string | null; setup_at: string | null;
  linked_by: string; linked_at: string; updated_at: string;
  client: { name: string; language: string | null; timezone: string | null };
}

export interface SatellitePostRow {
  id: string; client_id: string; plan_id: string | null; post_key: string; post_date: string; posting_time: string | null;
  platform: string; format: string | null; copy: string; hashtags: string[]; cta: string | null;
  /** raw.article as the planner stored it: {article_id, title, url}. */
  article: unknown;
  created_at: string; updated_at: string;
  site_id: number; timezone: string | null; review_required: boolean;
  /** copyHash of the copy, hashtags and CTA as they are now: a review stands while it matches. */
  copy_hash: string;
  selected: SelectedDesign | null; open_request: boolean; review: ReviewRow | null; result: ResultRow | null;
  status: SatellitePostStatus;
}

export interface SatellitePostFilters { siteId?: number; status?: SatellitePostStatus; from?: string; to?: string }
/** One page of posts and the cursor of the next one (null: there is none). The route answers it as it is. */
export interface SatellitePostPage { data: SatellitePostRow[]; next_cursor: string | null }

/** A site to link: its settings and the client made for it. Validation and the callback key hash are the route's. */
export interface SatelliteLink {
  site_id: number; domain: string; platforms: string[]; posts_per_week?: number; review_required?: boolean; callback_url?: string | null;
  callback_key_hash: string | null; linked_by: string;
  client: { name: string; website_url: string; language: string | null; timezone: string; created_by: string | null };
}
export interface SatelliteSitePatch {
  platforms?: string[]; posts_per_week?: number; review_required?: boolean; paused?: boolean; callback_url?: string | null; callback_key_hash?: string | null;
  /** Written to clients.timezone. */
  timezone?: string;
}
export interface SatelliteResultInput { status: "posted" | "failed" | "skipped"; post_url?: string | null; posted_at?: string | null; error?: string | null }

/** A write the database refused, with its Postgres code (23505: the site or the brand already has a client). */
export class SatelliteStoreError extends Error {
  constructor(message: string, readonly code: string | null) {
    super(message);
  }
}

export interface SatelliteStore {
  /** The admin, or the Satellites key: a tool key whose company list holds `satellites` (satellite/scope.ts). */
  reachesSatellites(auth: AuthContext): Promise<boolean>;
  sites(): Promise<SatelliteSiteRow[]>;
  site(siteId: number): Promise<SatelliteSiteRow | null>;
  clientOfSite(siteId: number): Promise<string | null>;
  /** Makes the client and the site row; a site unlinked before is linked again with its history; one linked already is answered as it is. */
  linkSite(link: SatelliteLink): Promise<{ site: SatelliteSiteRow; created: boolean }>;
  /** Null when the site is not linked. */
  updateSite(siteId: number, patch: SatelliteSitePatch): Promise<SatelliteSiteRow | null>;
  /** Archives the site's client; false when the site is not linked. */
  unlinkSite(siteId: number): Promise<boolean>;
  posts(f: SatellitePostFilters, page: Page): Promise<SatellitePostPage>;
  post(id: string): Promise<SatellitePostRow | null>;
  /** Records the decision on the post's current design and copy; null when it is not a linked site's post. */
  review(postId: string, decision: "approved" | "rejected", note: string | null): Promise<SatellitePostRow | null>;
  result(postId: string, body: SatelliteResultInput): Promise<SatellitePostRow | null>;
}

export const SATELLITE_SITE_COLUMNS = "client_id, site_id, domain, platforms, posts_per_week, review_required, paused, callback_url, setup_status, setup_error, setup_at, linked_by, linked_at, updated_at, clients!inner(name, language, timezone, archived_at)";
export const SATELLITE_POST_COLUMNS = "id, client_id, plan_id, post_key, post_date, posting_time, platform, format, copy, hashtags, cta, article:raw->article, created_at, updated_at";

type SiteRead = Omit<SatelliteSiteRow, "client"> & { clients: SatelliteSiteRow["client"] & { archived_at: string | null } };
type PostRead = Omit<SatellitePostRow, "site_id" | "timezone" | "review_required" | "copy_hash" | "selected" | "open_request" | "review" | "result" | "status">;
type Result = PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;

async function rows<T>(p: Result, what: string): Promise<T[]> {
  const { data, error } = await p;
  if (error) throw new Error(`Could not read ${what}: ${error.message}`);
  return (data ?? []) as T[];
}
async function one<T>(p: Result, what: string): Promise<T | null> {
  const { data, error } = await p;
  if (error) throw new Error(`Could not read ${what}: ${error.message}`);
  return (data as T | null) ?? null;
}
async function write(p: Result, what: string): Promise<void> {
  const { error } = await p;
  if (error) throw new SatelliteStoreError(`Could not save ${what}: ${error.message}`, error.code ?? null);
}

const siteOut = ({ clients, ...s }: SiteRead): SatelliteSiteRow => ({ ...s, client: { name: clients.name, language: clients.language, timezone: clients.timezone } });
const statusOf = (p: Omit<SatellitePostRow, "status">): SatellitePostStatus =>
  satellitePostStatus({ copyHash: p.copy_hash, selected: p.selected, openRequest: p.open_request, review: p.review, result: p.result, reviewRequired: p.review_required });
const keysetFilter = (c: Cursor) => `created_at.lt.${c.c},and(created_at.eq.${c.c},id.lt.${c.i})`;
const cursorAfter = (p: { created_at: string; id: string }) => encodeCursor({ c: p.created_at, i: p.id });

export function makeSatelliteStore(db: SupabaseClient, now: () => Date = () => new Date()): SatelliteStore {
  const reach = satelliteReachOver(db);
  const linkedSites = () => db.from("satellite_sites").select(SATELLITE_SITE_COLUMNS).is("clients.archived_at", null);

  async function sites(): Promise<SatelliteSiteRow[]> {
    return (await rows<SiteRead>(linkedSites().order("site_id", { ascending: true }), "the Satellite sites")).map(siteOut);
  }
  async function site(siteId: number): Promise<SatelliteSiteRow | null> {
    const s = await one<SiteRead>(linkedSites().eq("site_id", siteId).maybeSingle(), "the Satellite site");
    return s ? siteOut(s) : null;
  }
  async function siteOfClient(clientId: string): Promise<SatelliteSiteRow | null> {
    const s = await one<SiteRead>(linkedSites().eq("client_id", clientId).maybeSingle(), "the Satellite site");
    return s ? siteOut(s) : null;
  }

  /** The posts with their facts and status, each by its site. */
  async function withStatus(posts: PostRead[], bySite: Map<string, SatelliteSiteRow>): Promise<SatellitePostRow[]> {
    const [facts, hashes] = await Promise.all([readPostFacts(db, posts), Promise.all(posts.map(copyHash))]);
    return posts.flatMap((p, n) => {
      const s = bySite.get(p.client_id);
      const f = facts.get(p.id);
      if (!s || !f) return [];
      const row = { ...p, site_id: s.site_id, timezone: s.client.timezone, review_required: s.review_required, copy_hash: hashes[n], selected: f.selected, open_request: f.openRequest, review: f.review, result: f.result };
      return [{ ...row, status: statusOf(row) }];
    });
  }

  async function post(id: string): Promise<SatellitePostRow | null> {
    if (!isId(id)) return null;
    const p = await one<PostRead>(db.from("calendar_posts").select(SATELLITE_POST_COLUMNS).eq("id", id).maybeSingle(), "the post");
    const s = p ? await siteOfClient(p.client_id) : null;
    if (!p || !s) return null;
    return (await withStatus([p], new Map([[s.client_id, s]])))[0] ?? null;
  }

  return {
    async reachesSatellites(auth) {
      return auth.kind === "admin" || await reach(auth);
    },

    sites,
    site,
    async clientOfSite(siteId) {
      return (await site(siteId))?.client_id ?? null;
    },

    async linkSite(link) {
      const { client, ...fields } = link;
      const settings = {
        site_id: fields.site_id, domain: fields.domain, platforms: fields.platforms, callback_key_hash: fields.callback_key_hash, linked_by: fields.linked_by,
        ...(fields.posts_per_week !== undefined ? { posts_per_week: fields.posts_per_week } : {}),
        ...(fields.review_required !== undefined ? { review_required: fields.review_required } : {}),
        ...(fields.callback_url !== undefined ? { callback_url: fields.callback_url } : {}),
      };
      const existing = () => one<{ id: string; archived_at: string | null }>(db.from("clients").select("id, archived_at").eq("satellite_site_id", link.site_id).maybeSingle(), "the site's client");
      const linked = async () => {
        const s = await site(link.site_id);
        if (!s) throw new Error(`Satellite site ${link.site_id} was saved but cannot be read back.`);
        return s;
      };

      const before = await existing();
      if (before && !before.archived_at) return { site: await linked(), created: false };
      if (before) {
        // Unlinked before: its site row and history are kept, so the new settings go on them and the client comes back.
        const at = now().toISOString();
        await write(db.from("satellite_sites").upsert({ client_id: before.id, ...settings, paused: false, linked_at: at, updated_at: at }, { onConflict: "client_id" }), "the Satellite site");
        const { name, website_url, language, timezone } = client;
        await write(db.from("clients").update({ name, website_url, language, timezone, archived_at: null }).eq("id", before.id), "the site's client");
        return { site: await linked(), created: true };
      }

      const { data, error } = await db.from("clients").insert({ ...client, satellite_site_id: link.site_id }).select("id").single();
      if (error) {
        // Two links at once: the other one made the client first.
        if (error.code === "23505" && (await existing())) return { site: await linked(), created: false };
        throw new SatelliteStoreError(error.message, error.code ?? null);
      }
      const clientId = (data as { id: string }).id;
      try {
        await write(db.from("satellite_sites").insert({ client_id: clientId, ...settings }), "the Satellite site");
      } catch (e) {
        // The client was made a moment ago and holds nothing yet.
        const { error: undo } = await db.from("clients").delete().eq("id", clientId);
        if (undo) console.error(`Satellite site ${link.site_id}: the client ${clientId} made for it was not removed after the site row failed: ${undo.message}`);
        throw e;
      }
      return { site: await linked(), created: true };
    },

    async updateSite(siteId, patch) {
      const s = await site(siteId);
      if (!s) return null;
      const { timezone, ...fields } = patch;
      const changed = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (Object.keys(changed).length) await write(db.from("satellite_sites").update({ ...changed, updated_at: now().toISOString() }).eq("client_id", s.client_id), "the Satellite site");
      if (timezone !== undefined) await write(db.from("clients").update({ timezone }).eq("id", s.client_id), "the site's time zone");
      return site(siteId);
    },

    async unlinkSite(siteId) {
      const s = await site(siteId);
      if (!s) return false;
      await write(db.from("clients").update({ archived_at: now().toISOString() }).eq("id", s.client_id).is("archived_at", null), "the site's client");
      return true;
    },

    async posts(f, page) {
      const reached = f.siteId !== undefined ? [await site(f.siteId)].filter((s): s is SatelliteSiteRow => !!s) : await sites();
      if (!reached.length) return { data: [], next_cursor: null };
      const bySite = new Map(reached.map((s) => [s.client_id, s]));
      const ids = [...bySite.keys()];
      const want = page.limit + 1;
      const batch = f.status ? CANDIDATE_BATCH : want;
      const out: SatellitePostRow[] = [];
      let cursor = page.cursor;
      let looked = 0;
      for (;;) {
        let q = db.from("calendar_posts").select(SATELLITE_POST_COLUMNS);
        q = ids.length === 1 ? q.eq("client_id", ids[0]) : q.in("client_id", ids);
        if (f.from) q = q.gte("post_date", f.from);
        if (f.to) q = q.lte("post_date", f.to);
        if (cursor) q = q.or(keysetFilter(cursor));
        const candidates = await rows<PostRead>(q.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(batch), "the Satellite posts");
        looked += candidates.length;
        for (const p of await withStatus(candidates, bySite)) {
          if (f.status && p.status !== f.status) continue;
          out.push(p);
          // One more than the page: a next page exists, and it starts after the page's last post.
          if (out.length === want) return { data: out.slice(0, page.limit), next_cursor: cursorAfter(out[page.limit - 1]) };
        }
        const last = candidates[candidates.length - 1];
        if (candidates.length < batch || !last) return { data: out, next_cursor: null };
        // Posts may remain past the candidate limit: the next call goes on after the last one looked at.
        if (looked >= CANDIDATE_LIMIT) return { data: out, next_cursor: cursorAfter(last) };
        cursor = { c: last.created_at, i: last.id };
      }
    },
    post,

    async review(postId, decision, note) {
      const p = await post(postId);
      if (!p) return null;
      const review: ReviewRow = { decision, note, iteration_id: p.selected?.id ?? null, copy_hash: p.copy_hash, copy_at: p.updated_at, decided_at: now().toISOString() };
      await write(db.from("satellite_post_reviews").upsert({ client_id: p.client_id, post_id: p.id, ...review }, { onConflict: "post_id" }), "the review");
      const row = { ...p, review };
      return { ...row, status: statusOf(row) };
    },

    async result(postId, body) {
      const p = await post(postId);
      if (!p) return null;
      const result: ResultRow = { status: body.status, post_url: body.post_url ?? null, posted_at: body.posted_at ?? null, error: body.error ?? null, reported_at: now().toISOString() };
      await write(db.from("satellite_post_results").upsert({ post_id: p.id, client_id: p.client_id, ...result }, { onConflict: "post_id" }), "the result");
      const row = { ...p, result };
      return { ...row, status: statusOf(row) };
    },
  };
}
