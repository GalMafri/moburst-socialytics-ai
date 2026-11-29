// A preferences signal; a tl_pref job merges it 10 minutes later (one open per person), so signals batch.

import type { TlCaller } from "../access.ts";
import { queueJob, spendOn } from "../jobs.ts";
import { must, requester } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const PREF_WAIT_MS = 10 * 60_000;

export async function addSignal(db: Db, caller: TlCaller, clientId: string, personId: string, kind: "edit" | "note" | "pin" | "drop", payload: Record<string, unknown>, now: Date) {
  must(await db.from("tl_signals").insert({ person_id: personId, client_id: clientId, kind, payload, at: now.toISOString() }), "save the signal");
  if (await spendOn(db, clientId)) await queueJob(db, "tl_pref", clientId, { person_id: personId, ...requester(caller) }, new Date(now.getTime() + PREF_WAIT_MS));
}
