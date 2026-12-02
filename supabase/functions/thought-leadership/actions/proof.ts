// The proof library: add (20 a day), soft remove, refresh.

import type { TlActionTable, TlCaller } from "../access.ts";
import { HttpError, Reply } from "../http.ts";
import { dedupeKey, queueJob, spendOn } from "../jobs.ts";
import { httpUrl, ownDomain, pageKey } from "../proof/normalise.ts";
import { ago, type ActionDeps, DAY, LIMITS, limitJobs, must, requester, TAG } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export async function queueWaitingProof(db: Db, caller: TlCaller, clientId: string, now: Date): Promise<boolean> {
  const rows = (must(await db.from("tl_proof").select("status").eq("client_id", clientId).is("removed_at", null), "read the proof") ?? []) as Array<{ status: string }>;
  const site = !rows.some((r) => r.status === "read");
  if (!site && !rows.some((r) => r.status === "pending")) return false;
  return (await queueJob(db, "tl_proof", clientId, { ...(site ? { site: true } : {}), ...requester(caller) }, now, site ? TAG.refresh : undefined)).queued;
}

// The client's one open proof job may be reading an added link. A waiting one is asked to read the site too
// (its key carries the refresh's tag, so a client user's weekly refresh still counts); one at work this moment
// refuses with its reason. QA 2 Dec 2026, T1-04: the press queued nothing and the screen showed the site being read.
async function readSiteToo(db: Db, clientId: string, tag: string, payload: Record<string, unknown>, now: Date): Promise<boolean> {
  const open = must(await db.from("scheduled_jobs").select("id, status, payload").eq("kind", "tl_proof").eq("client_id", clientId).in("status", ["queued", "running"]).limit(1).maybeSingle(), "read the open proof job") as
    { id: string; status: string; payload: Record<string, unknown> | null } | null;
  if (!open) return (await queueJob(db, "tl_proof", clientId, payload, now, tag)).queued; // it finished meanwhile
  if (open.payload?.site === true) return true;
  if (open.status === "queued") {
    const moved = (must(await db.from("scheduled_jobs").update({ payload: { ...(open.payload ?? {}), site: true }, dedupe_key: dedupeKey("tl_proof", clientId, tag) })
      .eq("id", open.id).eq("status", "queued").select("id"), "ask the proof job to read the site") ?? []) as unknown[];
    if (moved.length) return true;
  }
  throw new HttpError(409, "A page of the library is being read right now. Try again in a few minutes.");
}

export function proofActions(deps: ActionDeps): TlActionTable {
  return {
    "proof.add": async (db, caller, t, body) => {
      const clientId = t.clientId!;
      const url = httpUrl(typeof body.url === "string" ? body.url : null);
      const key = url && pageKey(url);
      if (!url || !key) throw new HttpError(400, "That is not a web address. Paste a link that starts with https://.");
      const now = deps.now();
      const today = (must(await db.from("tl_proof").select("id").eq("client_id", clientId).eq("kind", "manual_url").gte("created_at", ago(now, DAY)), "count the proof") ?? []) as unknown[];
      if (today.length >= LIMITS.proofPerDay) throw new HttpError(429, `At most ${LIMITS.proofPerDay} proof links can be added a day. Try again tomorrow.`);
      const rows = (must(await db.from("tl_proof").select("id, url, status, removed_at, created_at").eq("client_id", clientId), "read the proof") ?? []) as
        Array<{ id: string; url: string; status: string; removed_at: string | null; created_at: string | null }>;
      const same = rows.filter((r) => pageKey(r.url) === key);
      if (same.some((r) => !r.removed_at)) throw new HttpError(409, "This page is already in the proof library.");
      let id: string, pending = true;
      if (same.length) {
        // A re-add counts as an add (manual_url, created_at now); a row that failed since an add in the last day stays failed.
        const r = same[0];
        id = r.id;
        pending = r.status === "pending" || (r.status === "failed" && String(r.created_at ?? "") < ago(now, DAY));
        must(await db.from("tl_proof").update({ removed_at: null, kind: "manual_url", created_at: now.toISOString(), ...(pending ? { status: "pending" } : {}) }).eq("id", id), "restore the proof");
      } else {
        const c = must(await db.from("clients").select("website_url").eq("id", clientId).maybeSingle(), "read the client") as { website_url: string | null } | null;
        id = (must(await db.from("tl_proof").insert({
          client_id: clientId, person_id: typeof body.person_id === "string" ? body.person_id : null, kind: "manual_url", status: "pending", url, outside_domain: !ownDomain(url, c?.website_url),
          created_at: now.toISOString(),
        }).select("id").single(), "add the proof") as { id: string }).id;
      }
      const queued = pending && (await spendOn(db, clientId)) && (await queueJob(db, "tl_proof", clientId, requester(caller), now)).queued;
      return new Reply({ proof_id: id, queued }, 202);
    },

    "proof.remove": async (db, _c, t, body) => {
      must(await db.from("tl_proof").update({ removed_at: deps.now().toISOString() }).eq("id", String(body.proof_id)).eq("client_id", t.clientId).is("removed_at", null), "remove the proof");
      return { ok: true };
    },

    "proof.refresh": async (db, caller, t) => {
      const clientId = t.clientId!, now = deps.now();
      const tag = caller.staff ? TAG.refresh : TAG.userRefresh;
      if (!caller.staff) await limitJobs(db, "tl_proof", clientId, clientId, TAG.userRefresh, LIMITS.refreshDays * DAY, 1, now, "The proof library can be refreshed once a week. Try again later this week.");
      if (!(await spendOn(db, clientId))) return new Reply({ queued: false }, 202);
      const payload = { site: true, ...requester(caller) };
      if ((await queueJob(db, "tl_proof", clientId, payload, now, tag)).queued) return new Reply({ queued: true }, 202);
      return new Reply({ queued: await readSiteToo(db, clientId, tag, payload, now) }, 202);
    },
  };
}
