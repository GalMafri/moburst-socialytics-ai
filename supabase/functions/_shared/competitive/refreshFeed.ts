// The competitor feed refresh: the client's RivalIQ landscape posts for the
// last few days (one call, well inside the 100-per-hour budget), the reviewed
// LinkedIn sources and the client's own posts, stored as a `feed` snapshot in
// rivaliq_snapshots; then the model is asked which topics two or more
// companies posted about inside the window, and each becomes a
// competitive_alerts row with a confidence score.
//
// Shared by refresh-competitor-feed (the feed page, staff) and the
// scheduled-jobs worker (the weekly refresh), which runs it in-process.
// Moved out of refresh-competitor-feed on 2026-10-06; the behaviour is unchanged.
//
// A confirmed set no RivalIQ landscape is linked to is read by Socialytics
// itself (plan of 25 Nov 2026, step 3): its week's posts come from the
// public profile reads (publicFeed.ts), saved in the same snapshot shape,
// with the same topic pass and the same design-reference harvest.

import {collectOwnedCompetitive,mergeOwnedCompetitivePosts} from './ownedSource.ts';
import { checkFeedLandscape, isTrackingProblem, landscapeClient, recordTrackingCheck } from "./landscapeCheck.ts";
import { readSelection } from "./selectionTracking.ts";
import { selectedFeedSources, collectLinkedInSource } from "./linkedinSource.ts";
import { matchingClientCompanies } from "./rivaliqLandscape.ts";
import { rivalIqFetch } from "./rivaliqFetch.ts";
import { harvestedPaths, type HarvestedRef } from "../design-prompts/designRefs.ts";
import { rulesLibrary } from "../brand-references/corpus.ts";
import { pipelineEngineDeps, readEngine } from "../pipelines/engine.ts";
import { shadowLinkedInSource } from "../pipelines/shadow.ts";
import { feedLinkedInAnswer } from "../pipelines/feedLinkedIn.ts";
import type { InlineDeps } from "../pipelines/inline.ts";
import { anthropicFetch } from "../anthropic.ts";
import type { Actor } from "../cost/context.ts";
import { costCtx, hasKey } from "../paid/index.ts";
import { queueFeedRetry } from "./feedRetry.ts";
import { clientCompanyKey, PUBLIC_FEED_SOURCE, PUBLIC_LANDSCAPE, publicFeedPosts, readsPending, readsPublicly } from "./publicFeed.ts";

/** A refresh that stopped with an answer for the caller: an HTTP status and, for a known case, a code. */
export class FeedRefreshError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "FeedRefreshError";
    this.status = status;
    this.code = code;
  }
}

/** The topic pass did not give an answer: the model errored or its reply could not be read. A reply with no shared topic is not this. */
export class TopicsNotDetectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicsNotDetectedError";
  }
}

export interface FeedRefreshEnv {
  rivaliqKey: string | undefined;
  /** Who asked for the refresh, for the topic pass's cost (a person on the feed page, or the feed job). */
  by: { actor: Actor; executionId?: string | null; userId?: string | null };
  /** SOCIALYTICS_N8N_SECRET, sent to the LinkedIn source workflow. */
  secret: string | null | undefined;
  /** Window length in days (1 to 30, default 7). */
  days?: number;
  /** Tests give their own pieces of the in-app LinkedIn run (no pause between looks); the refresh uses the database's. */
  linkedinInline?: Partial<InlineDeps>;
  /**
   * The saved feed snapshot whose topic pass is run again (the feed job's retry
   * of a pass that did not finish). Nothing is collected: the topics are found
   * in that snapshot's posts and saved. A snapshot that is not the client's
   * leaves this out of account and the whole refresh runs.
   */
  topicsSnapshotId?: string | null;
  /** Tests of the RivalIQ feed path, kept until that path is removed: a set linked to a landscape takes it, as before 1 Dec 2026. */
  rivaliqPathForTests?: boolean;
}

const RIVALIQ = "https://api.rivaliq.com/v3";
const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const slug = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "topic";

async function rivaliq(path: string, key: string) {
  const sep = path.includes("?") ? "&" : "?";
  const r = await rivalIqFetch(`${RIVALIQ}${path}${sep}apiKey=${encodeURIComponent(key)}`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`RivalIQ ${path.split("?")[0]} failed [${r.status}]: ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}

type Topic = { topic: string; summary: string; companies: string[]; platforms: string[]; post_urls: string[]; confidence: number; key?: string };

/** A topic found in an earlier window, offered to the model so a theme keeps one identity. */
export type KnownTopic = { topic_key: string; topic: string; window_start: string; status?: string | null };

/** How many earlier feed windows the model sees when it names this week's topics. */
export const KNOWN_TOPIC_WINDOWS = 4;

/**
 * The topics of the four newest earlier windows, and of this window when it
 * was pulled before, one row per key with its newest wording.
 */
export function knownTopics(rows: KnownTopic[], currentWindowStart: string): KnownTopic[] {
  const windows = [...new Set(rows.map((r) => String(r.window_start)).filter((w) => w < currentWindowStart))].sort().reverse().slice(0, KNOWN_TOPIC_WINDOWS);
  const keep = new Set([...windows, currentWindowStart]);
  const byKey = new Map<string, KnownTopic>();
  for (const r of [...rows].sort((a, b) => String(b.window_start).localeCompare(String(a.window_start)))) {
    if (!keep.has(String(r.window_start)) || !r.topic_key || byKey.has(r.topic_key)) continue;
    byKey.set(r.topic_key, r);
  }
  return [...byKey.values()];
}

type CompactPost = { company: string; is_client: boolean; channel: unknown; date: string; text: string; engagement: number; url: string | null };

/** The model prompt for one window's shared topics, with the earlier topics and their keys. */
export function topicPrompt(clientName: string, posts: CompactPost[], start: string, end: string, known: KnownTopic[]): string {
  const earlier = known.length
    ? `

TOPICS FROM THE PREVIOUS WEEKS (key: topic):
${known.map((k) => `${k.topic_key}: ${k.topic}`).join("\n")}

A topic keeps one identity from week to week. When a topic you find is the same theme as one of these (the same subject or campaign, even in other words or with a narrower or broader name), set "key" to that exact key. When it is a new theme, set "key" to "". Never invent a key that is not in this list.`
    : "";
  return `You monitor a social media competitive landscape for the client "${clientName}". Below are the posts every company in the landscape published between ${start} and ${end}.

Find TOPICS (themes, formats, news hooks, campaigns, moments) that at least TWO DIFFERENT companies posted about inside this window. For each, give a short topic name, a one-sentence summary of how the companies approached it, the list of companies, the platforms involved, the post URLs that prove it (only URLs from the data), and a confidence between 0 and 1 that this is a real shared trend rather than a coincidence (more companies, more posts, closer dates and clearer wording mean higher confidence). Ignore generic always-on themes such as "posts about the company" unless the framing is clearly shared. Return at most 8 topics, best first.${earlier}

Return ONLY JSON in this shape:
{"topics":[{"key":"","topic":"...","summary":"...","companies":["..."],"platforms":["instagram"],"post_urls":["https://..."],"confidence":0.8}]}

POSTS:
${JSON.stringify(posts)}`;
}

/**
 * Each topic's stored identity. A key the model reused from the earlier
 * topics is kept; any other topic is keyed by its own wording. Two topics
 * that land on one key in the same window are one topic: the first (the
 * model lists them best first) is kept. A key somebody dismissed stays
 * dismissed.
 */
export function topicRows<T extends { topic: string; key?: string }>(topics: T[], known: KnownTopic[], dismissedKeys: Set<string>): Array<T & { topic_key: string; dismissed: boolean }> {
  const knownKeys = new Set(known.map((k) => k.topic_key));
  const seen = new Set<string>();
  const out: Array<T & { topic_key: string; dismissed: boolean }> = [];
  for (const t of topics) {
    const reused = typeof t.key === "string" ? t.key.trim() : "";
    const topicKey = reused && knownKeys.has(reused) ? reused : slug(t.topic);
    if (seen.has(topicKey)) continue;
    seen.add(topicKey);
    out.push({ ...t, topic_key: topicKey, dismissed: dismissedKeys.has(topicKey) });
  }
  return out;
}

/**
 * Room for the topic pass's answer. 29 Nov 2026: at 2,000 tokens the answers of
 * three of the first fifteen feeds built from the public reads (eight topics
 * with their post links) were cut off mid-JSON and read as "no answer", retried
 * and failed the same way.
 */
export const TOPIC_MAX_TOKENS = 4000;

/** Topics that two or more companies posted about in the window, with confidence. */
async function detectTopics(clientId: string, clientName: string, posts: any[], start: string, end: string, by: FeedRefreshEnv["by"], known: KnownTopic[]): Promise<Topic[]> {
  if (posts.length < 2 || !(await hasKey("anthropic"))) return [];
  const compact: CompactPost[] = posts
    .slice()
    .sort((a, b) => (Number(b.engagementTotal) || 0) - (Number(a.engagementTotal) || 0))
    .slice(0, 120)
    .map((p) => ({
      company: p.companyName || String(p.companyId),
      is_client: String(p.companyName || "").toLowerCase().includes(clientName.toLowerCase()),
      channel: p.channel,
      date: String(p.publishedAt || "").slice(0, 10),
      text: String(p.message || "").replace(/\s+/g, " ").slice(0, 220),
      engagement: Number(p.engagementTotal) || 0,
      url: p.postLink || null,
    }));
  const prompt = topicPrompt(clientName, compact, start, end, known);
  let r: Response;
  try {
    r = await anthropicFetch(costCtx({ clientId, feature: "competitors.feed_refresh", ...by }), "/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-4-6", max_tokens: TOPIC_MAX_TOKENS, messages: [{ role: "user", content: prompt }] }),
    });
  } catch (e) {
    console.error("[refresh-competitor-feed] model unreachable", e instanceof Error ? e.message : String(e));
    throw new TopicsNotDetectedError("The topic model could not be reached.");
  }
  if (!r.ok) {
    console.error("[refresh-competitor-feed] model error", r.status, (await r.text()).slice(0, 200));
    throw new TopicsNotDetectedError(`The topic model answered [${r.status}].`);
  }
  try {
    const text: string = (await r.json()).content?.[0]?.text?.trim() || "";
    const raw = text.match(/\{[\s\S]*\}/)?.[0] || "";
    const parsed = JSON.parse(raw);
    const topics: Topic[] = Array.isArray(parsed?.topics) ? parsed.topics : [];
    const urls = new Set(compact.map((p) => p.url).filter(Boolean));
    return topics
      .filter((t) => t && t.topic && Array.isArray(t.companies) && t.companies.length >= 2)
      .map((t) => ({
        key: typeof t.key === "string" ? t.key : "",
        topic: String(t.topic).slice(0, 120),
        summary: String(t.summary || "").slice(0, 600),
        companies: [...new Set(t.companies.map(String))],
        platforms: [...new Set((t.platforms || []).map((p: string) => String(p).toLowerCase()))],
        post_urls: [...new Set((t.post_urls || []).filter((u: string) => urls.has(u)))],
        confidence: Math.max(0, Math.min(1, Number(t.confidence) || 0.5)),
      }));
  } catch {
    throw new TopicsNotDetectedError("The topic model's reply could not be read.");
  }
}

/** How many of the client's own posts are kept as references. */
const HARVEST_CAP = 8;
/** A reference has to be an image the readers accept, and small enough for them. */
const HARVEST_MAX_BYTES = 4 * 1024 * 1024;

/** Whether a stored file is one this harvest made for the client (`<folder>/harvested-<client>-<post>.<ext>`): the only files it may ever remove. */
export function harvestFile(path: unknown, clientId: string): boolean {
  return typeof path === "string" && path.split("/").pop()!.startsWith(`harvested-${clientId}-`);
}

/**
 * Stores the client's own recent creative as design references.
 *
 * Selection uses the uniquely verified tracked client, which need not be
 * the landscape's focus company.
 *
 * Two limits it never crosses (17 Nov 2026):
 *   * A library the reference rules wrote is not its to touch
 *     (brand-references/corpus.ts rulesLibrary): any library holding an
 *     upload, a kept post or a reviewed post, or one the design_refs step
 *     recorded an owner for, is left exactly as it is. Nothing is fetched,
 *     merged, reordered, trimmed or removed.
 *   * It removes only files it made itself (harvestFile). An entry whose file
 *     it did not make keeps its place in the list and its file, whatever the
 *     list holds.
 */
export async function harvestOwnCreative(
  admin: any,
  clientId: string,
  clientCompanyId: string,
  socialPosts: any[],
  clientName: string,
): Promise<{ added: number; kept: number; skipped: string[] }> {
  const skipped: string[] = [];
  try {
    const { data: row, error: rowError } = await admin
      .from("clients")
      .select("harvested_design_references")
      .eq("id", clientId)
      .maybeSingle();
    // A library that cannot be read is not harvested into: nothing is known about what it holds.
    if (rowError || !row) return { added: 0, kept: 0, skipped };
    const stored: unknown[] = Array.isArray(row.harvested_design_references) ? row.harvested_design_references : [];
    const { data: refsStep, error: stepError } = await admin
      .from("client_lifecycle_steps")
      .select("result")
      .eq("client_id", clientId)
      .eq("step", "design_refs")
      .maybeSingle();
    // The reference rules' library (a person's uploads and kept posts, reviewed
    // posts, or a library the design_refs step answers for) is never this
    // harvest's to touch. When that cannot be told, it is not touched either.
    if (stepError || rulesLibrary(stored, refsStep?.result)) return { added: 0, kept: stored.length, skipped };
    const existing: HarvestedRef[] = (stored as HarvestedRef[]).filter((r) => r && typeof r.path === "string");
    const seen = new Set(existing.map((r) => String(r.source_post_id || "")));

    const mine = socialPosts
      .filter((p) => String(p?.companyId) === clientCompanyId)
      // Non-empty, not merely a string: RivalIQ sends "" for a post with no
      // image, which passed this test and then threw "Invalid URL" inside the
      // loop. Four posts a run were being reported as failures for it.
      .filter((p) => typeof (p?.imageLarge || p?.image) === "string" && String(p.imageLarge || p.image).trim().length > 0)
      .sort((a, b) => Number(b?.engagementTotal || 0) - Number(a?.engagementTotal || 0));

    const added: HarvestedRef[] = [];
    for (const post of mine) {
      // Cap what this run adds, not the total. Counting the stored list here
      // meant that once it reached the cap nothing was ever harvested again,
      // and the trim below that keeps the newest could never run.
      if (added.length >= HARVEST_CAP) break;
      const id = String(post.postId ?? post.nativeId ?? post.postLink ?? "");
      if (!id || seen.has(id)) continue;
      // imageLarge first: RivalIQ's `image` is a smaller copy, and a
      // reference the synthesis reads should be the best available.
      const src = String(post.imageLarge || post.image);
      try {
        const resp = await fetch(src, { signal: AbortSignal.timeout(15000) });
        if (!resp.ok) { skipped.push(`${id}: ${resp.status}`); continue; }
        const type = (resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (type !== "image/png" && type !== "image/jpeg") { skipped.push(`${id}: ${type || "unknown type"}`); continue; }
        const bytes = new Uint8Array(await resp.arrayBuffer());
        if (bytes.byteLength > HARVEST_MAX_BYTES) { skipped.push(`${id}: too large`); continue; }
        const ext = type === "image/png" ? "png" : "jpg";
        const folder = (clientName || "client").replace(/[^a-zA-Z0-9]/g, "-");
        const path = `${folder}/harvested-${clientId}-${id.replace(/[^a-zA-Z0-9]/g, "")}.${ext}`;
        const { error: upErr } = await admin.storage.from("design-references").upload(path, bytes, { contentType: type, upsert: true });
        if (upErr) { skipped.push(`${id}: ${upErr.message}`); continue; }
        added.push({ path, source_post_id: id, platform: String(post.channel || ""), posted_at: String(post.publishedAt || "") });
        seen.add(id);
      } catch (e) {
        // The message, not just the class: "TypeError" told nobody which
        // url failed or why, and four of these appeared in one live run.
        skipped.push(`${id}: ${(e as Error)?.message || (e as Error)?.name || "failed"}`);
      }
    }

    if (added.length === 0) return { added: 0, kept: existing.length, skipped };

    // Newest first, with the harvest's own files capped. One of its own files
    // pushed out is deleted, so the bucket does not grow without limit. An
    // entry whose file it did not make is never trimmed and never deleted.
    const merged = [...added, ...existing].sort((a, b) => String(b.posted_at || "").localeCompare(String(a.posted_at || "")));
    const keep: HarvestedRef[] = [];
    const pushedOut: string[] = [];
    let own = 0;
    for (const r of merged) {
      if (!harvestFile(r.path, clientId) || own++ < HARVEST_CAP) keep.push(r);
      else pushedOut.push(r.path);
    }
    // The one removal here, and only ever of files this harvest made.
    const drop = pushedOut.filter((path) => harvestFile(path, clientId));
    if (drop.length > 0) await admin.storage.from("design-references").remove(drop).catch(() => {});

    await admin
      .from("clients")
      .update({ harvested_design_references: keep, design_refs_harvested_at: new Date().toISOString() })
      .eq("id", clientId);
    console.log(`[harvest] ${clientName}: +${added.length}, keeping ${keep.length}`);
    return { added: added.length, kept: keep.length, skipped };
  } catch (e) {
    console.warn("[harvest] failed:", e);
    return { added: 0, kept: 0, skipped: [String((e as Error)?.message || e)] };
  }
}

/**
 * The topic pass: the topics two or more companies posted about inside the
 * window, each saved as a competitive_alerts row. A pass that gave no answer
 * (the model errored, its reply could not be read) is reported as
 * notDetected with the snapshot it ran on, not as a pass with no topics.
 */
async function saveFeedTopics(
  admin: any, clientId: string, clientName: string, socialPosts: any[], window: { start: string; end: string },
  by: FeedRefreshEnv["by"], snapshotId: string | null,
): Promise<{ alerts: number; notDetected: boolean; snapshotId: string | null }> {
  // The earlier windows' topics, dismissed ones included: the model is asked
  // to reuse a key when the theme is the same, so a theme is counted once
  // and a dismissed theme stays dismissed. The alert's identity includes the
  // window it was found in, so without a shared key every week made a new
  // row and a dismissal only ever applied to the week it was made in.
  const { data: prior } = await admin
    .from("competitive_alerts")
    .select("topic, topic_key, window_start, status")
    .eq("client_id", clientId)
    .lte("window_start", window.start)
    .gte("window_start", iso(new Date(Date.now() - 90 * DAY)))
    .order("window_start", { ascending: false })
    .limit(200);
  const known = knownTopics((prior || []) as KnownTopic[], window.start);
  const dismissedKeys = new Set<string>((prior || []).filter((r: any) => r.status === "dismissed" && r.topic_key).map((r: any) => String(r.topic_key)));

  let detected: Topic[];
  try {
    detected = await detectTopics(clientId, clientName, socialPosts, window.start, window.end, by, known);
  } catch (e) {
    if (e instanceof TopicsNotDetectedError) return { alerts: 0, notDetected: true, snapshotId };
    throw e;
  }
  const topics = topicRows(detected, known, dismissedKeys);

  let saved = 0;
  for (const t of topics) {
    const { error } = await admin.from("competitive_alerts").upsert(
      {
        client_id: clientId,
        window_start: window.start,
        window_end: window.end,
        // Carried forward rather than re-raised. The row is still written,
        // so the topic stays in the record and a person can bring it back.
        ...(t.dismissed ? { status: "dismissed" } : {}),
        topic: t.topic,
        topic_key: t.topic_key,
        summary: t.summary,
        companies: t.companies,
        platforms: t.platforms,
        post_urls: t.post_urls,
        post_count: t.post_urls.length,
        confidence: t.confidence,
      },
      { onConflict: "client_id,window_start,topic_key", ignoreDuplicates: false },
    );
    // Two separate questions. Folding them into one condition sent a
    // SUCCESSFUL write of a carried-forward dismissal into the error branch,
    // where error is null, and the whole refresh died on the dereference.
    if (error) console.error("[refresh-competitor-feed] alert upsert failed", error.message);
    else if (!t.dismissed) saved += 1;
  }

  return { alerts: saved, notDetected: false, snapshotId };
}

/** What a refresh answers with. The two flags are set only when the feed was saved short of its LinkedIn posts or its topics. */
export type FeedRefreshResult = {
  client_id: string; landscape_id: unknown; window: { start: string; end: string }; posts: number; truncated: boolean; alerts: number;
  design_refs?: { added: number; kept: number; skipped: string[] };
  linkedin_not_collected?: true; topics_not_detected?: true; snapshot_id?: string | null;
  /** A feed built from the reads waited: some of the client's profile reads were still queued or running, and nothing was saved. */
  reads_pending?: true;
};

/** The feed window: the seven (or `days`) days ending yesterday. */
const feedWindow = (env: FeedRefreshEnv) => {
  const days = Math.min(30, Math.max(1, Number(env.days) || 7));
  const end = new Date(Date.now() - DAY);
  return { start: iso(new Date(end.getTime() - (days - 1) * DAY)), end: iso(end) };
};

/**
 * The feed of a set Socialytics reads itself: the window's posts from the
 * public profile reads, the client's own Sprout posts merged in as the
 * RivalIQ feed merges them, saved, harvested and searched for shared topics.
 * The weekly job waits for the client's reads of the week (reads_pending); a
 * person's refresh builds from what is read already. No paid read is made.
 */
async function refreshPublicFeed(admin: any, client: any, env: FeedRefreshEnv): Promise<FeedRefreshResult> {
  const window = feedWindow(env);
  if (env.by.actor === "schedule" && await readsPending(admin, client.id)) {
    return { client_id: client.id, landscape_id: PUBLIC_LANDSCAPE, window, posts: 0, truncated: false, alerts: 0, reads_pending: true };
  }
  const companyId = clientCompanyKey(client.id);
  const [read, owned] = await Promise.all([publicFeedPosts(admin, client, window), collectOwnedCompetitive(admin, client, window)]);
  const socialPosts = mergeOwnedCompetitivePosts(read.posts, owned, { id: companyId, name: client.name });
  const { data: saved, error } = await admin.from("rivaliq_snapshots").insert({
    client_id: client.id, landscape_id: PUBLIC_LANDSCAPE, endpoint: "feed",
    payload: {
      window, client_company_id: companyId, socialPosts, source: PUBLIC_FEED_SOURCE, profiles: read.profiles,
      owned_source: { profiles: owned.profiles, coverage: owned.coverage }, owned_metrics: owned.metrics, fetched_at: new Date().toISOString(), truncated: false,
    },
  }).select("id").single();
  if (error) throw new Error("Could not save the refreshed feed.");
  const harvest = await harvestOwnCreative(admin, client.id, companyId, socialPosts, client.name);
  const found = await saveFeedTopics(admin, client.id, client.name, socialPosts, window, env.by, saved?.id ?? null);
  return {
    client_id: client.id, landscape_id: PUBLIC_LANDSCAPE, window, posts: socialPosts.length, truncated: false, alerts: found.alerts, design_refs: harvest,
    ...(found.notDetected ? { topics_not_detected: true as const, snapshot_id: found.snapshotId } : {}),
  };
}

/** The rule before 1 Dec 2026, for the tests of the RivalIQ feed path only: a set linked to a landscape, or tracked on record, took RivalIQ. */
function readPubliclyBefore(set: { rivaliq_landscape_id?: string | null; tracking_check?: unknown } | null | undefined): boolean {
  if (!set || String(set.rivaliq_landscape_id ?? "").trim()) return false;
  const check = set.tracking_check as { code?: unknown; found_landscape_id?: unknown } | null | undefined;
  return !(check?.code === "ok" && !!check.found_landscape_id);
}

export async function refreshCompetitorFeed(admin: any, clientId: string, env: FeedRefreshEnv): Promise<FeedRefreshResult> {
  const { data: client } = await admin.from("clients").select("id, name, website_url, sprout_customer_id").eq("id", clientId).maybeSingle();
  if (!client) throw new FeedRefreshError("Client not found", 404);
  // A topic pass that did not finish is run again on the feed it was saved
  // with: the posts are already stored, so nothing is collected again.
  if (env.topicsSnapshotId) {
    const { data: snap } = await admin.from("rivaliq_snapshots").select("id, landscape_id, payload")
      .eq("id", env.topicsSnapshotId).eq("client_id", clientId).eq("endpoint", "feed").maybeSingle();
    const stored = snap?.payload as { window?: { start: string; end: string }; socialPosts?: unknown[] } | undefined;
    if (stored?.window && Array.isArray(stored.socialPosts)) {
      const found = await saveFeedTopics(admin, clientId, client.name, stored.socialPosts, stored.window, env.by, snap.id);
      return {
        client_id: clientId, landscape_id: snap.landscape_id, window: stored.window, posts: stored.socialPosts.length, truncated: false, alerts: found.alerts,
        ...(found.notDetected ? { topics_not_detected: true as const, snapshot_id: found.snapshotId } : {}),
      };
    }
  }
  // The landscape comes from the confirmed set when it was imported from
  // RivalIQ; otherwise match the landscape whose focus company is the client.
  // Newest confirmation first with unconfirmed rows last, as run-report and
  // the scheduler order it: without nullsFirst: false, Postgres puts NULLs
  // first in a descending sort and an older set could win.
  const { data: set } = await admin
    .from("competitor_sets")
    .select("id, rivaliq_landscape_id")
    .eq("client_id", clientId)
    .in("status", ["confirmed", "analyzing", "complete", "failed"])
    .order("confirmed_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  // Every confirmed set is read by Socialytics itself (publicFeed.ts readsPublicly).
  if (env.rivaliqPathForTests ? readPubliclyBefore(set) : readsPublicly(set)) return refreshPublicFeed(admin, client, env);
  const key = env.rivaliqKey;
  if (!key) throw new FeedRefreshError("RIVALIQ_API_KEY is not configured", 500);
  // An explicit ID is a selection, not proof of client identity. Validate
  // before fetching posts, saving snapshots, generating alerts or harvesting.
  // One read, two answers (landscapeCheck.ts checkFeedLandscape): whether the
  // feed can read posts, which is all the feed needs and is never written on
  // the set; and the selection decision the dispatch makes, which is the one
  // record. So a refresh never overwrites what the dispatch decided with its
  // own narrower answer, and never drops the landscape that decision found.
  const selection = set?.id ? await readSelection(admin, set.id).catch(() => null) : null;
  const { feed: check, selection: decided } = await checkFeedLandscape(key, await landscapeClient(admin, client), selection ?? [], set?.rivaliq_landscape_id);
  // Without the confirmed competitors there is no selection decision to write.
  if (selection) await recordTrackingCheck(admin, set?.id, set?.rivaliq_landscape_id, decided);
  if (isTrackingProblem(check)) {
    // Not set up (RIVALIQ_CLIENT_NOT_TRACKED) and a linked landscape that
    // vanished or stopped matching (RIVALIQ_LANDSCAPE_MISSING) are different
    // facts: the scheduler skips the first and alerts on the second.
    throw new FeedRefreshError(check.message, 422, check.code);
  }
  // A provider that could not be asked stays an ordinary error, so the
  // scheduled refresh retries it and the page says what happened.
  if (check.ok === false) throw new Error(`RivalIQ /landscapes failed [${check.status ?? "network"}]: ${check.message}`);
  const match = check.summary;
  const landscapeId = match.id;

  const window = feedWindow(env);
  // RivalIQ caps socialposts at 100 unless `limit` is sent (verified 2026-09-06: limit=500 returned 357).
  const PAGE_LIMIT = 500;
  const resp = await rivaliq(`/landscapes/${landscapeId}/socialposts?mainPeriodStart=${window.start}&mainPeriodEnd=${window.end}&limit=${PAGE_LIMIT}`, key);
  // QA 22 Nov 2026 (P30-07): an answer with no post list is not an empty
  // week. It is thrown, so the feed job asks again, instead of saving a week
  // with no competitor posts as a finished refresh.
  if (!Array.isArray(resp?.socialPosts)) throw new Error('The feed source answered without its post list. No partial refresh was saved.');
  const rivalPosts: any[] = resp.socialPosts;
  if (rivalPosts.length >= PAGE_LIMIT) throw new Error('The feed source reached its result limit. No partial refresh was saved.');
  // QA 22 Nov 2026 (P30-04): with no confirmed set there is no selection to
  // read; asking for set_id undefined was a uuid error and a failed refresh.
  const {data: selected, error: selectionError} = set?.id
    ? await admin.from("competitors").select("*,competitor_handles(*)").eq("set_id",set.id).eq("is_selected",true)
    : { data: [], error: null };
  if (selectionError) throw new Error('Could not load reviewed feed profiles.');
  // QA 22 Nov 2026 (P30-03): the feed's gate is a landscape that tracks the
  // client. A confirmed competitor the landscape does not hold yet (tracking
  // catches up on its own) is left out of this pull; the tracked companies'
  // posts are saved, where before the whole refresh failed until it was added.
  const tracked = (selected || []).filter((c: any) => matchingClientCompanies(match.companies, c.name, c.website_url).length > 0);
  const plan = selectedFeedSources(match.companies, match.client_company_id, tracked, []);
  const {data: setting, error: settingError} = await admin.from("app_settings").select("value").eq("key","competitive_linkedin_webhook_url").maybeSingle();
  if (settingError) throw new Error('Could not load the LinkedIn source connection.');
  // The LinkedIn source's engine switch (report_engines; reading it never
  // throws). n8n, set by hand: the n8n workflow, as before, and a failed call
  // fails the refresh, as before. shadow: the same, and an in-app run queued
  // after it answered. Anything else is app: the in-app pipeline, in this
  // refresh (_shared/pipelines/feedLinkedIn.ts), never n8n. When the app's
  // collection stops or cannot run, the feed is saved with the RivalIQ and
  // owned posts and no LinkedIn posts, the reason goes to the log, and the
  // answer carries linkedin_not_collected: true. The feed job then runs the
  // refresh again (run-scheduled-jobs/feed.ts); a person's refresh does not
  // fail and queues that job (refreshCompetitorFeedOnDemand).
  const linkedinEngine = readEngine(admin, "linkedin_source", clientId, pipelineEngineDeps());
  const collectLinkedIn = async () => {
    const engine = await linkedinEngine;
    try {
      const answer = await feedLinkedInAnswer(admin, engine, { clientId, sources: plan.sources, period: window, inline: env.linkedinInline },
        () => collectLinkedInSource(plan.sources, window, env.secret || '', setting?.value || ''));
      return { answer, notCollected: false };
    } catch (e) {
      if (engine.engine !== "app") throw e;
      console.warn(`[refresh-competitor-feed] ${clientId}: LinkedIn was not collected (${e instanceof Error ? e.message : String(e)}); the feed is saved without LinkedIn posts.`);
      return { answer: { socialPosts: [], additional_metrics: {} }, notCollected: true };
    }
  };
  const [{ answer: linkedin, notCollected }, owned] = await Promise.all([collectLinkedIn(),collectOwnedCompetitive(admin,client,window)]);
  await shadowLinkedInSource(admin, await linkedinEngine, { clientId, sources: plan.sources, period: window, real: linkedin });
  const selectedIds = new Set(plan.companyIds);
  const socialPosts = mergeOwnedCompetitivePosts([...rivalPosts.filter(p=>selectedIds.has(String(p.companyId))), ...linkedin.socialPosts],owned,{id:match.client_company_id,name:client.name});

  const {data: savedSnapshot, error: snapshotError} = await admin.from("rivaliq_snapshots").insert({
    client_id: clientId,
    landscape_id: landscapeId,
    endpoint: "feed",
    payload: { window, client_company_id: match.client_company_id, socialPosts, owned_source: {profiles:owned.profiles,coverage:owned.coverage}, owned_metrics:owned.metrics, linkedin_sources: plan.sources, additional_metrics: linkedin.additional_metrics, fetched_at: new Date().toISOString(), truncated: false },
  }).select("id").single();

  if (snapshotError) throw new Error('Could not save the refreshed feed.');

  // The client's own creative, pulled from the same response.
  //
  // The design language is synthesized from references, and until now the
  // only ones were whatever staff uploaded at onboarding — usually five
  // images from the day the client was set up, going stale from then on.
  // The client's own recent posts are in hand here already, at no extra
  // RivalIQ call, so the newest of them become references too.
  const harvest = await harvestOwnCreative(admin, clientId, match.client_company_id, socialPosts, client.name);

  const found = await saveFeedTopics(admin, clientId, client.name, socialPosts, window, env.by, savedSnapshot?.id ?? null);

  return {
    // QA 22 Nov 2026 (P30-06): never capped. RivalIQ at its limit throws above, and the merged
    // count (Sprout and LinkedIn posts added) said "capped" when RivalIQ was not.
    client_id: clientId, landscape_id: landscapeId, window, posts: socialPosts.length, truncated: false, alerts: found.alerts, design_refs: harvest,
    // Set only when the feed was saved but its topic pass gave no answer.
    // snapshot_id is the saved feed whose topics the feed job's retry finds.
    ...(found.notDetected ? { topics_not_detected: true as const, snapshot_id: found.snapshotId } : {}),
    // Set only when the feed was saved without its LinkedIn posts. Why is in the log only.
    ...(notCollected ? { linkedin_not_collected: true as const } : {}),
  };
}

/**
 * A refresh a person started (the feed page's refresh-competitor-feed). Its
 * answer is the saved feed either way; when that feed was saved without its
 * LinkedIn posts or without its topics, a feed refresh is queued to collect
 * them, with the feed job's retry and end rules (feedRetry.ts).
 */
export async function refreshCompetitorFeedOnDemand(admin: any, clientId: string, env: FeedRefreshEnv) {
  const result = await refreshCompetitorFeed(admin, clientId, env);
  if (result.linkedin_not_collected) await queueFeedRetry(admin, clientId);
  // Only the topic pass is missing: the retry runs it on the saved snapshot and collects nothing.
  else if (result.topics_not_detected) await queueFeedRetry(admin, clientId, new Date(), result.snapshot_id ? { topics_snapshot_id: result.snapshot_id } : null);
  return result;
}
