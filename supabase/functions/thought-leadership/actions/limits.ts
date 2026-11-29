// What the actions share, and the limits of spec section 7. "A day" is the 24
// hours before now, "a week" the 7 days before. Job limits count scheduled_jobs
// by the tag in their dedupe key (jobs.ts queueJob), which the worker never
// rewrites; a click that queues nothing (job already open, spend off) counts nothing.

import type { TlCaller } from "../access.ts";
import { HttpError } from "../http.ts";
import type { TlJobKind } from "../jobs.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const LIMITS = { people: 10, proofPerDay: 20, newCopyPerDay: 5, newImagePerDay: 5, refreshDays: 7 } as const;
export const DAY = 86_400_000;
/** Dedupe-key tags. A client user's refresh and extension are tagged apart: only theirs are limited. */
export const TAG = { draft: "draft", newCopy: "new_copy", newImage: "new_image", read: "read", extend: "extend", userExtend: "user_extend", refresh: "refresh", userRefresh: "user_refresh" } as const;
export const NOT_FOUND = "That was not found.";

export interface ActionDeps {
  now(): Date;
}

export function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
}

export const ago = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();
export const requester = (c: TlCaller) => ({ requested_by: c.userId, requested_by_staff: c.staff });

/** Refuses with 429 once `limit` jobs of the kind were queued for `ref` with `tag` in the last `ms`. */
export async function limitJobs(db: Db, kind: TlJobKind, clientId: string, ref: string, tag: string, ms: number, limit: number, now: Date, message: string): Promise<void> {
  const rows = (must(await db.from("scheduled_jobs").select("dedupe_key").eq("kind", kind).eq("client_id", clientId).gte("created_at", ago(now, ms)), "count the jobs") ?? []) as Array<{ dedupe_key: string | null }>;
  const prefix = `${kind}:${ref}:${tag}:`;
  if (rows.filter((r) => r.dedupe_key?.startsWith(prefix)).length >= limit) throw new HttpError(429, message);
}

/** A trimmed string cut to `max` (null when empty or null), undefined when absent; anything else is refused. */
export function textField(body: Record<string, unknown>, key: string, max: number): string | null | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new HttpError(400, `The ${key.replace(/_/g, " ")} must be text.`);
  return v.trim().slice(0, max) || null;
}
