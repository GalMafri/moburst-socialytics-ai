/**
 * The daily cost reconciliation (run through audit.ts runChecks, with the
 * intent, Apify and alert checks): for one UTC day, ask each provider that has
 * a billing API what it charged, and compare that with what our meter
 * recorded in cost_events. Code checks cannot see a provider changing its
 * prices or spend made outside the app; this can.
 *
 * Billing APIs are account-wide. The Moburst tools may share a provider
 * account or key, and this job only sees its own database, so a row holds
 * ours_usd for this tool and theirs_usd for the whole account. Its note says
 * so. A provider whose figure cannot be read (no admin key, data not final,
 * no per-day billing figure) gets status "unreconciled" with the reason; a
 * provider that answered with an error gets "error". Nothing here guesses.
 *
 * Pure: fetch, credentials and env are passed in, so tests run without Deno.
 * Provider addresses come from registry.ts.
 *
 * Shared between the Moburst tools: written in AdVisor, copied by
 * scripts/sync-api-core.sh. Never edit the copy in another repo.
 */
import { PROVIDERS, providerUrl, type ProviderId } from "./registry.ts";
import type { Db } from "./store.ts";

export type ReconcileStatus = "ok" | "drift" | "unreconciled" | "error";

export interface ReconcileRow {
  day: string; // YYYY-MM-DD, UTC
  provider: ProviderId;
  ours_usd: number;
  theirs_usd: number | null;
  status: ReconcileStatus;
  note: string;
}

/** A difference is drift when it exceeds both pct of their figure and minUsd. */
export interface Threshold {
  pct: number;
  minUsd: number;
}
export const DEFAULT_THRESHOLD: Threshold = { pct: 0.05, minUsd: 5 };

/** What a provider's billing API said for the day. */
export type Theirs =
  | { kind: "usd"; usd: number; note?: string }
  | { kind: "unreconciled"; reason: string }
  | { kind: "error"; reason: string };

/** Credentials for a provider's billing API, or the name of the secret that is missing. */
export type Credentials = { headers: Record<string, string> } | { missing: string };

export interface ReconcileDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Reads a non-secret env var (a self-hosted provider's base URL). */
  env: (name: string) => string | undefined;
  /** Billing credentials, from _shared/paid (the only place keys are read). */
  credentials: (provider: ProviderId) => Credentials;
  /** Milliseconds before a billing call is abandoned. */
  timeoutMs?: number;
  /**
   * This tool's own API key for a provider (from _shared/paid), used only to find
   * that key's id in the organization's key list, so the bill check reads this
   * tool's share of a shared organization. Null when the tool has no key of its
   * own for that provider. Left out, the whole organization's bill is compared.
   */
  ownKey?: (provider: ProviderId) => Promise<string | null> | string | null;
  /** Waits between retries after a provider says "too many requests". Tests make it instant. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Keeps the key ids found for this tool's own key between runs, so a daily check reads the
   * organization's key list once instead of every day. The name carries no part of the key.
   * Left out, the key list is read once per process.
   */
  remember?: {
    get(name: string): Promise<string[] | null>;
    set(name: string, ids: string[]): Promise<void>;
  };
  /** Milliseconds now, for the OpenAI time budget. Tests move it. */
  clock?: () => number;
}

export type Adapter = (day: string, deps: ReconcileDeps) => Promise<Theirs>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_DAY = 86_400_000;

export function dayBounds(day: string): { start: Date; end: Date } {
  if (!DAY.test(day)) throw new Error(`${day} is not a YYYY-MM-DD day`);
  const start = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== day) throw new Error(`${day} is not a real day`);
  return { start, end: new Date(start.getTime() + MS_DAY) };
}

/** The UTC day `n` days before `now`. */
export function daysAgo(now: Date, n: number): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - n * MS_DAY).toISOString().slice(0, 10);
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function compare(ours: number, theirs: number, t: Threshold = DEFAULT_THRESHOLD): "ok" | "drift" {
  return Math.abs(theirs - ours) <= Math.max(t.pct * Math.abs(theirs), t.minUsd) ? "ok" : "drift";
}

/** Reads COST_RECONCILE_DRIFT_PCT (0.05 = 5%) and COST_RECONCILE_DRIFT_MIN_USD, falling back to the defaults. */
export function thresholdFrom(env: (name: string) => string | undefined): Threshold {
  const num = (v: string | undefined, d: number) => {
    const n = v == null || v === "" ? NaN : Number(v);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };
  return { pct: num(env("COST_RECONCILE_DRIFT_PCT"), DEFAULT_THRESHOLD.pct), minUsd: num(env("COST_RECONCILE_DRIFT_MIN_USD"), DEFAULT_THRESHOLD.minUsd) };
}

/**
 * Tries after a 429, waiting as the provider asks (Retry-After) or 10, 20, 30, 30 s. OpenAI's
 * organization endpoints allow 30 requests a minute, shared by every tool on the same admin
 * key, so a wait must outlast the rest of that minute (short waits of a few seconds failed on
 * 24 Nov 2026, when both tools checked at once).
 */
const RATE_LIMIT_TRIES = 5;
const RATE_LIMIT_WAITS_MS = [10_000, 20_000, 30_000, 30_000];

async function getJson(deps: ReconcileDeps, provider: ProviderId, url: string, headers: Record<string, string>): Promise<{ ok: true; body: any; reason?: undefined } | { ok: false; body?: undefined; reason: string }> {
  let res!: Response;
  let text = "";
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(deps.timeoutMs ?? 30_000) : undefined;
      res = await deps.fetch(url, { method: "GET", headers, signal });
    } catch (e) {
      return { ok: false, reason: `${PROVIDERS[provider].label} billing API could not be reached: ${e instanceof Error ? e.message : String(e)}` };
    }
    text = await res.text().catch(() => "");
    if (res.status !== 429 || attempt >= RATE_LIMIT_TRIES) break;
    const asked = Number(res.headers.get("retry-after"));
    await sleep(Math.min(30_000, Number.isFinite(asked) && asked > 0 ? asked * 1000 : RATE_LIMIT_WAITS_MS[attempt - 1]));
  }
  if (!res.ok) return { ok: false, reason: `${PROVIDERS[provider].label} billing API answered ${res.status}: ${text.slice(0, 300)}` };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, reason: `${PROVIDERS[provider].label} billing API answered with something that is not JSON` };
  }
}

const MAX_PAGES = 20;

/**
 * A provider's key hint matches a key that starts and ends with its two visible
 * parts. Anthropic hides the middle with "..." ("sk-ant-api03-R2D...igAA");
 * OpenAI with a run of asterisks ("sk-proj-****…8aQA").
 */
export function hintMatches(hint: unknown, key: string): boolean {
  if (typeof hint !== "string") return false;
  const m = hint.match(/^(.*?)(\.\.\.|\*+)(.*)$/s);
  if (!m) return false;
  const [, head, , tail] = m;
  if (head.length + tail.length < 6 || key.length <= head.length + tail.length) return false;
  return key.startsWith(head) && key.endsWith(tail);
}

/** Which of the organization's keys are this tool's: all of them (no ownKey), some ids, none, or the lookup failed. */
type OwnKeys = { kind: "all" } | { kind: "ids"; ids: string[] } | { kind: "unreconciled"; reason: string } | { kind: "error"; reason: string };

const ownKeyCache = new Map<string, string[]>();
/** Lookups in flight, so the days a run checks at the same time share one key-list read instead of each paging the organization. */
const ownKeyInFlight = new Map<string, Promise<Scanned | { error: string }>>();

/**
 * OpenAI's organization endpoints allow 30 requests a minute for the admin key. Every
 * call waits its turn, this long after the one before, so a key search through many
 * projects never trips the limit (every daily check from 24 Nov 2026 failed with a 429).
 */
export const OPENAI_PACE_MS = 2_100;
/**
 * How long one run may spend on OpenAI calls. The daily check shares the edge function's
 * ~150 s wall clock with the Apify audit and the other providers, and a kill records nothing,
 * so past this point OpenAI calls stop and the check says what is left for the next run.
 */
export const OPENAI_RUN_BUDGET_MS = 80_000;
/** OpenAI calls this far apart belong to different runs. */
const NEW_RUN_GAP_MS = 10 * 60_000;
/** This run's time for OpenAI calls is used up. */
class OpenAiOutOfTime extends Error {}
let openaiTurn: Promise<unknown> = Promise.resolve();
let openaiCallsMade = 0;
let openaiRunStartedAt: number | null = null;
let openaiLastCallAt = 0;
function openaiPaced<T>(deps: ReconcileDeps, call: () => Promise<T>): Promise<T> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const clock = deps.clock ?? Date.now;
  const run = openaiTurn.then(async () => {
    if (openaiCallsMade++ > 0) await sleep(OPENAI_PACE_MS);
    const now = clock();
    if (openaiRunStartedAt === null || now - openaiLastCallAt > NEW_RUN_GAP_MS) openaiRunStartedAt = now;
    if (now - openaiRunStartedAt > OPENAI_RUN_BUDGET_MS) throw new OpenAiOutOfTime("this run's time for OpenAI calls is used up");
    openaiLastCallAt = now;
    return call();
  });
  openaiTurn = run.catch(() => undefined);
  return run;
}

/** Tests reset the cache of key ids and the OpenAI pacing. */
export function clearOwnKeyCache(): void {
  ownKeyCache.clear();
  ownKeyInFlight.clear();
  openaiTurn = Promise.resolve();
  openaiCallsMade = 0;
  openaiRunStartedAt = null;
  openaiLastCallAt = 0;
}

/** A short fingerprint of a key, so a remembered key id is filed under a name that carries none of the key. */
function keyFingerprint(key: string): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Finds this tool's key ids once per process, from the organization's key list read with the admin key. */
/** What a key-list search looked through, said when this tool's key is not found (the hints are the provider's own masked forms). */
interface Scanned { ids: string[]; keys: number; projects?: number; hints: string[]; incomplete?: string }

async function ownKeyIds(provider: ProviderId, deps: ReconcileDeps, list: (key: string) => Promise<Scanned | { error: string }>): Promise<OwnKeys> {
  if (!deps.ownKey) return { kind: "all" };
  let key: string | null;
  try {
    key = (await deps.ownKey(provider)) ?? null;
  } catch {
    key = null;
  }
  const label = PROVIDERS[provider].label;
  if (!key) return { kind: "unreconciled", reason: `this tool makes no ${label} calls with a key of its own, so no part of the organization's ${label} bill is its to compare` };
  const cacheKey = `${provider}:${key.slice(0, 12)}:${key.slice(-4)}`;
  const cached = ownKeyCache.get(cacheKey);
  if (cached) return { kind: "ids", ids: cached };
  let pending = ownKeyInFlight.get(cacheKey);
  if (!pending) {
    pending = rememberedOrListed(provider, key, deps, list);
    ownKeyInFlight.set(cacheKey, pending);
  }
  let found: Scanned | { error: string };
  try {
    found = await pending;
  } finally {
    ownKeyInFlight.delete(cacheKey);
  }
  if ("error" in found) return { kind: "error", reason: found.error };
  if (found.incomplete) return { kind: "unreconciled", reason: `this tool's ${label} key was not found yet: ${found.incomplete}` };
  if (!found.ids.length) {
    const where = `${found.keys} key(s)${found.projects != null ? ` in ${found.projects} project(s)` : ""}`;
    const looks = found.hints.length ? `; their masked forms look like ${found.hints.slice(0, 3).join(", ")}` : "";
    return { kind: "unreconciled", reason: `this tool's ${label} key is not in the key list of the organization the admin key belongs to (looked through ${where}${looks}), so its share of the bill cannot be read` };
  }
  ownKeyCache.set(cacheKey, found.ids);
  return { kind: "ids", ids: found.ids };
}

/**
 * The key ids an earlier run found (deps.remember), else the organization's key list. Ids found
 * in the list are remembered for the next run. A memory that cannot be read or written only costs a
 * key-list read; it never fails the check.
 */
async function rememberedOrListed(provider: ProviderId, key: string, deps: ReconcileDeps, list: (key: string) => Promise<Scanned | { error: string }>): Promise<Scanned | { error: string }> {
  const name = `own-key-ids:${provider}:${keyFingerprint(key)}`;
  if (deps.remember) {
    try {
      const ids = await deps.remember.get(name);
      if (Array.isArray(ids) && ids.length && ids.every((id) => typeof id === "string")) return { ids, keys: 0, hints: [] };
    } catch {
      /* read the key list instead */
    }
  }
  const found = await list(key);
  if (deps.remember && !("error" in found) && found.ids.length) {
    try {
      await deps.remember.set(name, found.ids);
    } catch {
      /* the next run reads the key list again */
    }
  }
  return found;
}

/** Anthropic: GET /v1/organizations/api_keys (Admin API), paged with after_id; each key has partial_key_hint. */
async function anthropicKeyIds(deps: ReconcileDeps, headers: Record<string, string>): Promise<OwnKeys> {
  return ownKeyIds("anthropic", deps, async (key) => {
    const found: Scanned = { ids: [], keys: 0, hints: [] };
    let after: string | null = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const q = new URLSearchParams({ limit: "100" });
      if (after) q.set("after_id", after);
      const r = await getJson(deps, "anthropic", providerUrl("anthropic", `/v1/organizations/api_keys?${q}`, deps.env), headers);
      if (!r.ok) return { error: r.reason };
      for (const k of Array.isArray(r.body?.data) ? r.body.data : []) {
        found.keys++;
        if (typeof k?.partial_key_hint === "string" && found.hints.length < 3) found.hints.push(k.partial_key_hint);
        if (hintMatches(k?.partial_key_hint, key) && typeof k?.id === "string") found.ids.push(k.id);
      }
      if (!r.body?.has_more || !r.body?.last_id) return found;
      after = String(r.body.last_id);
    }
    return found;
  });
}

/** OpenAI: GET /v1/organization/projects, then each project's /api_keys, paged with after; each key has redacted_value. */
async function openaiKeyIds(deps: ReconcileDeps, headers: Record<string, string>): Promise<OwnKeys> {
  const pages = async (path: string, each: (item: any) => void): Promise<string | null> => {
    let after: string | null = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const q = new URLSearchParams({ limit: "100" });
      if (after) q.set("after", after);
      const url = providerUrl("openai", `${path}?${q}`, deps.env);
      const r = await openaiPaced(deps, () => getJson(deps, "openai", url, headers));
      if (!r.ok) return r.reason;
      for (const item of Array.isArray(r.body?.data) ? r.body.data : []) each(item);
      if (!r.body?.has_more || !r.body?.last_id) return null;
      after = String(r.body.last_id);
    }
    return null;
  };
  return ownKeyIds("openai", deps, async (key) => {
    // Where the search stopped when a run's time ran out, so the next run continues there.
    const resumeName = `own-key-scan:openai:${keyFingerprint(key)}`;
    const projects: string[] = [];
    try {
      const err = await pages("/v1/organization/projects", (p) => { if (typeof p?.id === "string") projects.push(p.id); });
      if (err) return { error: err };
    } catch (e) {
      if (!(e instanceof OpenAiOutOfTime)) throw e;
      return { ids: [], keys: 0, projects: 0, hints: [], incomplete: "this run's time for OpenAI calls ran out before the project list was read; the search continues next run" };
    }
    let start = 0;
    if (deps.remember) {
      try {
        const at = projects.indexOf((await deps.remember.get(resumeName))?.[0] ?? "");
        if (at > 0) start = at;
      } catch {
        /* start from the first project */
      }
    }
    const order = [...projects.slice(start), ...projects.slice(0, start)];
    const found: Scanned = { ids: [], keys: 0, projects: projects.length, hints: [] };
    for (let i = 0; i < order.length; i++) {
      let e: string | null;
      try {
        e = await pages(`/v1/organization/projects/${encodeURIComponent(order[i])}/api_keys`, (k) => {
          found.keys++;
          if (typeof k?.redacted_value === "string" && found.hints.length < 3) found.hints.push(k.redacted_value);
          if (hintMatches(k?.redacted_value, key) && typeof k?.id === "string") found.ids.push(k.id);
        });
      } catch (x) {
        if (!(x instanceof OpenAiOutOfTime)) throw x;
        await deps.remember?.set(resumeName, [order[i]]).catch(() => {});
        return { ...found, incomplete: `looked through ${i} of ${projects.length} project(s) before this run's time for OpenAI calls ran out; the search continues from there next run` };
      }
      if (e) return { error: e };
      // A key belongs to one project: once it is found, the other projects need not be read.
      if (found.ids.length) {
        if (start > 0) await deps.remember?.set(resumeName, []).catch(() => {});
        break;
      }
    }
    return found;
  });
}

/**
 * Anthropic: the Usage and Cost Analytics API, cost endpoint.
 * Docs: https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api
 *   GET /v1/organizations/analytics/cost?starting_at=…&ending_at=…  (beta header analytics-usage-cost-2026-08-24)
 *   With no group_by[] and no time_bucket_width, one row totals the range:
 *   { data: [{ starting_at, ending_at, group: {…}, cost: { currency: "USD", amount: "41280.000000", list_amount, requests } }],
 *     has_more, next_page, data_refreshed_at }
 *   amount is the cost after discounts and before credits, a decimal string in CENTS.
 *   Usage after data_refreshed_at is missing or partial (refresh is usually within 4 hours, up to 24),
 *   and data_refreshed_at is null when nothing is available yet.
 * The legacy /v1/organizations/cost_report reads the same data; this one is the documented path for new integrations.
 */
export const anthropicCostAnalytics: Adapter = async (day, deps) => {
  const cred = deps.credentials("anthropic");
  if ("missing" in cred) return { kind: "unreconciled", reason: `${cred.missing} is not set, so Anthropic's cost report cannot be read` };
  const { start, end } = dayBounds(day);
  const headers = { ...cred.headers, "anthropic-version": "2026-10-21", "anthropic-beta": "analytics-usage-cost-2026-08-24" };
  // Only this tool's keys: the organization is shared with other Moburst work.
  const own = await anthropicKeyIds(deps, headers);
  if (own.kind === "unreconciled" || own.kind === "error") return { kind: own.kind, reason: own.reason };
  let cents = 0;
  let page: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const q = new URLSearchParams({ starting_at: start.toISOString().replace(".000Z", "Z"), ending_at: end.toISOString().replace(".000Z", "Z"), limit: "1000" });
    if (own.kind === "ids") for (const id of own.ids) q.append("api_key_ids[]", id);
    if (page) q.set("page", page);
    const r = await getJson(deps, "anthropic", providerUrl("anthropic", `/v1/organizations/analytics/cost?${q}`, deps.env), headers);
    if (!r.ok) return { kind: "error", reason: r.reason };
    const refreshed = r.body?.data_refreshed_at;
    if (refreshed == null) return { kind: "unreconciled", reason: "Anthropic has no cost data for this day yet" };
    if (new Date(refreshed).getTime() < end.getTime()) return { kind: "unreconciled", reason: `Anthropic's figures for this day are not final yet (data refreshed at ${refreshed})` };
    if (!Array.isArray(r.body?.data)) return { kind: "unreconciled", reason: "Anthropic's cost report did not have the documented shape (no data array)" };
    for (const row of r.body.data) {
      const amt = Number(row?.cost?.amount);
      if (row?.cost?.currency !== "USD" || !Number.isFinite(amt)) return { kind: "unreconciled", reason: `Anthropic's cost report had a row in an unexpected shape or currency (${row?.cost?.currency})` };
      cents += amt;
    }
    if (!r.body.has_more || !r.body.next_page) return { kind: "usd", usd: round6(cents / 100), ...(own.kind === "ids" ? { note: OWN_KEYS_NOTE } : {}) };
    page = String(r.body.next_page);
  }
  return { kind: "error", reason: `Anthropic's cost report had more than ${MAX_PAGES} pages for one day` };
};

/**
 * OpenAI: the organization Costs API.
 * Docs: https://developers.openai.com/api/reference/resources/organization/subresources/audit_logs/subresources/usage (section "Costs";
 *   formerly https://platform.openai.com/docs/api-reference/usage/costs)
 *   GET /v1/organization/costs?start_time=<unix s>&end_time=<unix s>&bucket_width=1d  (Authorization: Bearer <admin key>)
 *   { object: "page", data: [{ object: "bucket", start_time, end_time,
 *       results: [{ object: "organization.costs.result", amount: { value: 0.06, currency: "usd" }, line_item, project_id, … }] }],
 *     has_more, next_page }
 *   amount.value is in the currency named (dollars for "usd"; the docs' example is 0.06 usd).
 */
export const openaiCosts: Adapter = async (day, deps) => {
  const cred = deps.credentials("openai");
  if ("missing" in cred) return { kind: "unreconciled", reason: `${cred.missing} is not set, so OpenAI's cost report cannot be read` };
  const { start, end } = dayBounds(day);
  const s = start.getTime() / 1000;
  const e = end.getTime() / 1000;
  // Only this tool's keys: grouped by key, the results carry api_key_id.
  const own = await openaiKeyIds(deps, cred.headers);
  if (own.kind === "unreconciled" || own.kind === "error") return { kind: own.kind, reason: own.reason };
  const mine = own.kind === "ids" ? new Set(own.ids) : null;
  let usd = 0;
  let page: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const q = new URLSearchParams({ start_time: String(s), end_time: String(e), bucket_width: "1d", limit: "1" });
    if (mine) q.set("group_by", "api_key_id");
    if (page) q.set("page", page);
    const url = providerUrl("openai", `/v1/organization/costs?${q}`, deps.env);
    let r: Awaited<ReturnType<typeof getJson>>;
    try {
      r = await openaiPaced(deps, () => getJson(deps, "openai", url, cred.headers));
    } catch (e) {
      if (!(e instanceof OpenAiOutOfTime)) throw e;
      return { kind: "unreconciled", reason: "OpenAI allows 30 requests a minute and this run's time for them is used up; this day is checked again in the next run" };
    }
    if (!r.ok) return { kind: "error", reason: r.reason };
    if (!Array.isArray(r.body?.data)) return { kind: "unreconciled", reason: "OpenAI's cost report did not have the documented shape (no data array)" };
    for (const bucket of r.body.data) {
      if (bucket?.start_time !== s) continue;
      for (const res of bucket.results ?? []) {
        if (mine && !mine.has(String(res?.api_key_id))) continue;
        const v = Number(res?.amount?.value);
        if (String(res?.amount?.currency).toLowerCase() !== "usd" || !Number.isFinite(v)) return { kind: "unreconciled", reason: `OpenAI's cost report had a result in an unexpected shape or currency (${res?.amount?.currency})` };
        usd += v;
      }
    }
    if (!r.body.has_more || !r.body.next_page) return { kind: "usd", usd: round6(usd), note: ["OpenAI does not say when a day's costs are final; a recent day can still grow.", ...(mine ? [OWN_KEYS_NOTE] : [])].join(" ") };
    page = String(r.body.next_page);
  }
  return { kind: "error", reason: `OpenAI's cost report had more than ${MAX_PAGES} pages for one day` };
};

/**
 * Apify: the account's monthly usage, with one entry per day.
 * Docs: https://docs.apify.com/api/v2/users-me-usage-monthly-get
 *   GET /v2/users/me/usage/monthly?date=YYYY-MM-DD  (the usage cycle that holds that date)
 *   { data: { usageCycle: { startAt, endAt }, monthlyServiceUsage: {…},
 *     dailyServiceUsages: [{ date: "2022-10-02T00:00:00.000Z", serviceUsage: {…}, totalUsageCreditsUsd: 0.047… }],
 *     totalUsageCreditsUsdBeforeVolumeDiscount, totalUsageCreditsUsdAfterVolumeDiscount } }
 *   The docs do not say whether a day's totalUsageCreditsUsd is before or after the volume discount.
 */
export const apifyMonthlyUsage: Adapter = async (day, deps) => {
  const cred = deps.credentials("apify");
  if ("missing" in cred) return { kind: "unreconciled", reason: `${cred.missing} is not set, so Apify's usage cannot be read` };
  dayBounds(day);
  const r = await getJson(deps, "apify", providerUrl("apify", `/v2/users/me/usage/monthly?date=${day}`, deps.env), cred.headers);
  if (!r.ok) return { kind: "error", reason: r.reason };
  const days = r.body?.data?.dailyServiceUsages;
  if (!Array.isArray(days)) return { kind: "unreconciled", reason: "Apify's usage report did not have the documented shape (no dailyServiceUsages)" };
  const entries = days.filter((d: any) => typeof d?.date === "string" && d.date.slice(0, 10) === day);
  let usd = 0;
  for (const d of entries) {
    const v = Number(d.totalUsageCreditsUsd);
    if (!Number.isFinite(v)) return { kind: "unreconciled", reason: "Apify's usage report had a day without a numeric totalUsageCreditsUsd" };
    usd += v;
  }
  // A day with no entry had no usage (Apify lists the days of the cycle that have usage).
  return { kind: "usd", usd: round6(usd), note: "Apify's daily total includes platform charges (storage, proxy) that no run reports; Apify does not say whether it is before or after the volume discount." };
};

/** For providers with only a credit balance: no per-day billing figure to compare with. */
export const creditBalanceOnly: Adapter = async () => ({
  kind: "unreconciled",
  reason: "this provider shows only a credit balance, with no per-day billing figure to compare with",
});

export const ADAPTERS: Partial<Record<ProviderId, Adapter>> = {
  anthropic: anthropicCostAnalytics,
  openai: openaiCosts,
  apify: apifyMonthlyUsage,
};

/** The providers the daily job checks: every one with a billing API or a credit balance. */
export const RECONCILED: ProviderId[] = (Object.keys(PROVIDERS) as ProviderId[]).filter((p) => PROVIDERS[p].reconcile !== "none");

const SHARED_NOTE = "Billing is account-wide: ours_usd is this tool's recorded spend only, so a provider account shared with another Moburst tool shows as theirs > ours.";
const OWN_KEYS_NOTE = "theirs_usd is the bill for this tool's own API key only (matched in the organization's key list), so other work in the same organization is left out.";

export interface Ours {
  usd: number;
  unpricedEvents: number;
  /** Recorded cost with no client that should have had one. */
  unattributedUsd?: number;
}

export async function reconcileProvider(day: string, provider: ProviderId, ours: Ours, deps: ReconcileDeps, threshold: Threshold = DEFAULT_THRESHOLD): Promise<ReconcileRow> {
  const adapter = ADAPTERS[provider] ?? creditBalanceOnly;
  let theirs: Theirs;
  try {
    theirs = await adapter(day, deps);
  } catch (e) {
    theirs = { kind: "error", reason: e instanceof Error ? e.message : String(e) };
  }
  const notes: string[] = [];
  if (ours.unpricedEvents > 0) notes.push(`${ours.unpricedEvents} of our events for this day have no price, so ours_usd is low by their cost.`);
  const base = { day, provider, ours_usd: round6(ours.usd) };
  if (theirs.kind !== "usd") return { ...base, theirs_usd: null, status: theirs.kind, note: [theirs.reason, ...notes].join(" ") };
  if (theirs.note) notes.unshift(theirs.note);
  const status = compare(ours.usd, theirs.usd, threshold);
  const head = `${status === "ok" ? "Within" : "Outside"} the tolerance of max(${Math.round(threshold.pct * 1000) / 10}% of theirs, $${threshold.minUsd}).`;
  const scoped = theirs.note?.includes(OWN_KEYS_NOTE) || provider === "apify";
  return { ...base, theirs_usd: theirs.usd, status, note: [head, ...(scoped ? [] : [SHARED_NOTE]), ...notes].join(" ") };
}

export async function reconcileDay(day: string, ours: Partial<Record<ProviderId, Ours>>, deps: ReconcileDeps, threshold: Threshold = DEFAULT_THRESHOLD, providers: ProviderId[] = RECONCILED): Promise<ReconcileRow[]> {
  return Promise.all(providers.map((p) => reconcileProvider(day, p, ours[p] ?? { usd: 0, unpricedEvents: 0 }, deps, threshold)));
}

/** Our recorded spend for the day, by provider, from cost_summary (migration 20261123130000_cost_events.sql). */
export async function oursForDay(db: Db, day: string): Promise<Partial<Record<ProviderId, Ours>>> {
  const { start, end } = dayBounds(day);
  const { data, error } = await db.rpc("cost_summary", { p_from: start.toISOString(), p_to: end.toISOString(), p_group: ["provider"], p_filters: {} });
  if (error) throw new Error(`cost_summary failed: ${error.message}`);
  const out: Partial<Record<ProviderId, Ours>> = {};
  for (const raw of (data ?? []) as unknown[]) {
    const r = (typeof raw === "object" && raw && "cost_summary" in raw ? (raw as { cost_summary: unknown }).cost_summary : raw) as { provider?: string; cost_usd?: number | string; unpriced_events?: number | string; unattributed_usd?: number | string };
    if (!r?.provider || !(r.provider in PROVIDERS)) continue;
    out[r.provider as ProviderId] = { usd: Number(r.cost_usd ?? 0), unpricedEvents: Number(r.unpriced_events ?? 0), unattributedUsd: Number(r.unattributed_usd ?? 0) };
  }
  return out;
}

/** Writes the day's rows; a re-run of the same day replaces them. */
export async function saveRows(db: Db, rows: ReconcileRow[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await db.from("cost_reconciliation").upsert(rows.map((r) => ({ ...r, checked_at: new Date().toISOString() })), { onConflict: "day,provider" });
  if (error) throw new Error(`cost_reconciliation write failed: ${error.message}`);
}
