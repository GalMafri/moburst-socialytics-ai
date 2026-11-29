// A signal for the person's preferences (edit {before, after}, note {note,
// before?}, pin or drop {topic}), merged later by a tl_pref job, never by a
// model call in the request. One open job per person: a new signal waits for
// the next. The signal is kept with spend off; only the job needs spend.

import type { TlCaller } from "../access.ts";
import { queueJob, spendOn } from "../jobs.ts";
import { must, requester } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export async function addSignal(db: Db, caller: TlCaller, clientId: string, personId: string, kind: "edit" | "note" | "pin" | "drop", payload: Record<string, unknown>, now: Date) {
  must(await db.from("tl_signals").insert({ person_id: personId, client_id: clientId, kind, payload, at: now.toISOString() }), "save the signal");
  if (await spendOn(db, clientId)) await queueJob(db, "tl_pref", clientId, { person_id: personId, ...requester(caller) }, now);
}
