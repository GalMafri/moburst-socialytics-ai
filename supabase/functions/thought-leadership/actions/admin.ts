// The switches (admin, spec 7) and the sweep. client.switch on queues the
// waiting proof while spend is on. spend.switch (global without client_id,
// else the client's) on queues, for the client or every allowed client: reads
// of active people never read (`new`) or skipped for spend (`read_failed`, no
// good read, latest read job skipped spend_off), and the waiting proof of a
// client whose tab is on. The global switch sweeps each client first (the door
// sweeps only a named client). client.sweep answers sweepStuck's counts.

import type { TlActionTable, TlCaller } from "../access.ts";
import { HttpError } from "../http.ts";
import { spendOn, sweepStuck } from "../jobs.ts";
import { startRead } from "./people.ts";
import { queueWaitingProof } from "./proof.ts";
import { type ActionDeps, must } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

function onOf(body: Record<string, unknown>): boolean {
  if (typeof body.on !== "boolean") throw new HttpError(400, "Say whether to turn it on or off.");
  return body.on;
}

async function waitingReads(db: Db, clientId: string): Promise<string[]> {
  const people = (must(await db.from("tl_people").select("id, status, last_good_read_at").eq("client_id", clientId).is("archived_at", null).in("status", ["new", "read_failed"]), "read the people") ?? []) as
    Array<{ id: string; status: string; last_good_read_at: string | null }>;
  const failed = people.filter((p) => p.status === "read_failed" && !p.last_good_read_at);
  const latest = new Map<string, { status: string; reason: string | null; created_at: string }>();
  if (failed.length) {
    const jobs = (must(await db.from("scheduled_jobs").select("status, reason, payload, created_at").eq("client_id", clientId).eq("kind", "tl_read"), "read the read jobs") ?? []) as
      Array<{ status: string; reason: string | null; payload: { person_id?: string } | null; created_at: string }>;
    for (const j of jobs) {
      const id = j.payload?.person_id;
      if (id && !(String(latest.get(id)?.created_at ?? "") > String(j.created_at ?? ""))) latest.set(id, j);
    }
  }
  return people.filter((p) => p.status === "new" || (failed.includes(p) && latest.get(p.id)?.status === "skipped" && latest.get(p.id)?.reason === "spend_off")).map((p) => p.id);
}

async function queueWaiting(db: Db, caller: TlCaller, clientId: string, now: Date) {
  let reads = 0;
  for (const id of await waitingReads(db, clientId)) if (await startRead(db, caller, clientId, id, now)) reads++;
  const c = must(await db.from("clients").select("thought_leadership_enabled").eq("id", clientId).maybeSingle(), "read the client") as { thought_leadership_enabled: boolean } | null;
  return { reads, proof: c?.thought_leadership_enabled && (await queueWaitingProof(db, caller, clientId, now)) ? 1 : 0 };
}

export function adminActions(deps: ActionDeps): TlActionTable {
  return {
    "client.switch": async (db, caller, t, body) => {
      const on = onOf(body), clientId = t.clientId!;
      must(await db.from("clients").update({ thought_leadership_enabled: on }).eq("id", clientId), "turn the tab");
      const proof = on && (await spendOn(db, clientId)) && (await queueWaitingProof(db, caller, clientId, deps.now())) ? 1 : 0;
      return { on, queued: { proof } };
    },

    "spend.switch": async (db, caller, t, body) => {
      const on = onOf(body), now = deps.now();
      if (t.clientId) must(await db.from("clients").update({ tl_spend_allowed: on }).eq("id", t.clientId), "turn the client's spend");
      else must(await db.from("app_settings").upsert({ key: "tl_spend_approved", value: String(on), updated_at: now.toISOString() }, { onConflict: "key" }), "turn the spend");
      const queued = { reads: 0, proof: 0 };
      if (!on) return { on, queued };
      const clients = t.clientId
        ? [t.clientId]
        : ((must(await db.from("clients").select("id").eq("tl_spend_allowed", true).is("archived_at", null), "read the clients") ?? []) as Array<{ id: string }>).map((c) => c.id);
      for (const clientId of clients) {
        if (!(await spendOn(db, clientId))) continue;
        if (!t.clientId) await sweepStuck(db, clientId, now);
        const n = await queueWaiting(db, caller, clientId, now);
        queued.reads += n.reads;
        queued.proof += n.proof;
      }
      return { on, queued };
    },

    "client.sweep": async (db, _c, t) => await sweepStuck(db, t.clientId!, deps.now()),
  };
}
