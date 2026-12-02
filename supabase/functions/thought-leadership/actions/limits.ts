// Action helpers and the spec 7 limits. Job limits count tagged dedupe keys, which the worker never rewrites.

import type { TlCaller } from "../access.ts";
import { HttpError } from "../http.ts";
import type { TlJobKind } from "../jobs.ts";
import type { LinkedInConfig } from "../../_shared/linkedin/oauth.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const LIMITS = { people: 10, proofPerDay: 20, newCopyPerDay: 5, newImagePerDay: 5, refreshDays: 7, readsPerDay: 10, personReadsPerDay: 3 } as const;
export const DAY = 86_400_000;
export const TAG = {
  draft: "draft", newCopy: "new_copy", newImage: "new_image", editImage: "edit_image", read: "read", userRead: "user_read", extend: "extend", userExtend: "user_extend", refresh: "refresh", userRefresh: "user_refresh",
} as const;
export const NOT_FOUND = "That was not found.";

export interface ActionDeps {
  now(): Date;
  /** The LinkedAI app, for connecting a person's LinkedIn and posting (actions/linkedin.ts). Absent, or config() null: not set up. */
  linkedin?: {
    config(): LinkedInConfig | null;
    redirectUri(): string;
    fetch(url: string, init?: RequestInit): Promise<Response>;
  };
}

export function must<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
}

export const ago = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();
export const requester = (c: TlCaller) => ({ requested_by: c.userId, requested_by_staff: c.staff });

// ref null: every ref of the client.
export async function limitJobs(db: Db, kind: TlJobKind, clientId: string, ref: string | null, tag: string, ms: number, limit: number, now: Date, message: string): Promise<void> {
  const rows = (must(await db.from("scheduled_jobs").select("dedupe_key").eq("kind", kind).eq("client_id", clientId).gte("created_at", ago(now, ms)), "count the jobs") ?? []) as Array<{ dedupe_key: string | null }>;
  const hit = (k: string) => (ref ? k.startsWith(`${kind}:${ref}:${tag}:`) : k.startsWith(`${kind}:`) && k.split(":")[2] === tag);
  if (rows.filter((r) => r.dedupe_key && hit(r.dedupe_key)).length >= limit) throw new HttpError(429, message);
}

export function textField(body: Record<string, unknown>, key: string, max: number): string | null | undefined {
  const v = body[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new HttpError(400, `The ${key.replace(/_/g, " ")} must be text.`);
  return v.trim().slice(0, max) || null;
}
