// supabase/functions/_shared/lifecycle/policy.ts
//
// When a step of a client's lifecycle runs (Lital, 19 Oct 2026: a self-serve
// app, nothing waits for a person or a developer session). Every step stores
// the inputs it last ran on. It runs again when those inputs change, when its
// result is older than the step's refresh period, or when a failure's retry
// time comes. A step whose input does not exist yet waits for it and shows
// nothing. Free of Deno and network imports so it can be tested.

export type StepStatus = "running" | "done" | "waiting" | "failed";

export interface StepRow {
  client_id: string;
  step: string;
  inputs_key: string | null;
  status: StepStatus;
  attempts: number;
  attempted_at: string | null;
  done_at: string | null;
  next_attempt_at: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface StepPolicy {
  /** A finished result is refreshed after this many days, with the same inputs. */
  refreshDays?: number;
  /** A wait for more data (too few posts) is looked at again after this many days. */
  recheckDays?: number;
}

export interface Decision {
  due: boolean;
  /** Run even when the stored result looks current (a refresh or a recheck). */
  force: boolean;
  why: "new" | "inputs_changed" | "refresh" | "retry" | "recheck" | "stale_run" | "current" | "no_input" | "running" | "later";
}

const DAY = 86_400_000;
/** A run that has not reported for this long died; the next sweep starts it again. */
export const STALE_RUN_MS = 30 * 60_000;
/** Waits between attempts after a failure, then once a week for as long as it keeps failing. */
export const RETRY_MINUTES = [60, 6 * 60, 24 * 60];
export const LONG_RETRY_MINUTES = 7 * 24 * 60;

export function retryAfterMinutes(attempts: number): number {
  return RETRY_MINUTES[Math.max(0, attempts - 1)] ?? LONG_RETRY_MINUTES;
}

/**
 * How early a refresh, a recheck or a retry counts as due: a tenth of its
 * period, at most 12 hours. The daily lifecycle run (07:15 UTC) then takes a
 * weekly step on the run closest to its mark. Before (16 Dec 2026), Moburst's
 * check done on 9 Dec at 07:18:02 was three minutes short on the 16th and
 * waited an eighth day.
 */
export const EARLY_SHARE = 0.1;
export const EARLY_MAX_MS = 12 * 3_600_000;
const early = (spanMs: number) => Math.min(Math.max(0, spanMs) * EARLY_SHARE, EARLY_MAX_MS);

const due = (why: Decision["why"], force = false): Decision => ({ due: true, force, why });
const notDue = (why: Decision["why"]): Decision => ({ due: false, force: false, why });
/** The time has come: no time set, or `now` within the allowance before it (the allowance counts from the attempt). */
const passed = (iso: string | null, now: Date, from: string | null = null) => {
  if (!iso) return true;
  const at = Date.parse(iso);
  const span = from ? at - Date.parse(from) : 0;
  return at - early(Number.isFinite(span) ? span : 0) <= now.getTime();
};

export function decide(row: StepRow | null, inputsKey: string | null, policy: StepPolicy, now: Date): Decision {
  if (inputsKey === null) return notDue("no_input");
  if (!row) return due("new");
  if (row.status === "running") {
    return row.attempted_at && now.getTime() - Date.parse(row.attempted_at) > STALE_RUN_MS ? due("stale_run") : notDue("running");
  }
  if (row.inputs_key !== inputsKey) return due("inputs_changed");
  if (row.status === "failed") return passed(row.next_attempt_at, now, row.attempted_at) ? due("retry", true) : notDue("later");
  if (row.status === "waiting") return row.next_attempt_at && passed(row.next_attempt_at, now, row.attempted_at) ? due("recheck", true) : notDue("later");
  if (policy.refreshDays && row.done_at && now.getTime() - Date.parse(row.done_at) >= policy.refreshDays * DAY - early(policy.refreshDays * DAY)) return due("refresh", true);
  return notDue("current");
}

/** What a step's run came to, as the lifecycle stores it. */
export type StepOutcome =
  /** `doneAt`: when the result was really produced, if earlier (a stored result reused). */
  | { status: "done"; result: Record<string, unknown>; doneAt?: string | null }
  /**
   * Waiting: for data (`recheckDays`), for work under way elsewhere to move
   * on (`recheckMinutes`, such as RivalIQ adding companies), or, with neither,
   * until the inputs change.
   */
  | { status: "waiting"; reason: string; recheckDays?: number; recheckMinutes?: number; result?: Record<string, unknown> }
  /**
   * A passing failure: tried again later with backoff. `soon` retries in
   * minutes. `result`, when given, is kept on the row as it is: a step whose
   * failure came before any of its own work hands back the work its row
   * already held, so a failure under changed inputs does not throw it away.
   */
  | { status: "failed"; error: string; soonMinutes?: number; result?: Record<string, unknown> };

export function rowAfter(prev: StepRow | null, base: { client_id: string; step: string; inputs_key: string }, outcome: StepOutcome, now: Date): StepRow {
  const at = now.toISOString();
  const sameInputs = prev?.inputs_key === base.inputs_key;
  if (outcome.status === "done") {
    const producedAt = outcome.doneAt && Date.parse(outcome.doneAt) <= now.getTime() ? new Date(outcome.doneAt).toISOString() : at;
    return { ...base, status: "done", attempts: 0, attempted_at: at, done_at: producedAt, next_attempt_at: null, result: outcome.result, error: null };
  }
  if (outcome.status === "waiting") {
    // A wait of minutes is one try going through its stages (a strategy is
    // written, checked and fixed over several runs), so it keeps the failures
    // in a row; only a result, new inputs or a wait for data clears them.
    // Cleared here until 31 Dec 2026, a strategy that failed its last stage was
    // written again every hour (Bader Law, 25 to 28 Dec: 219 paid calls).
    return {
      ...base, status: "waiting", attempts: outcome.recheckMinutes && sameInputs ? prev?.attempts ?? 0 : 0, attempted_at: at, done_at: sameInputs ? prev?.done_at ?? null : null,
      next_attempt_at: outcome.recheckMinutes ? new Date(now.getTime() + outcome.recheckMinutes * 60_000).toISOString()
        : outcome.recheckDays ? new Date(now.getTime() + outcome.recheckDays * DAY).toISOString() : null,
      result: { ...(sameInputs ? prev?.result ?? {} : {}), ...(outcome.result ?? {}), waiting_for: outcome.reason }, error: null,
    };
  }
  // The failures in a row survive the "running" mark and the waits between a try's stages.
  const attempts = (sameInputs ? prev?.attempts ?? 0 : 0) + 1;
  const minutes = outcome.soonMinutes ?? retryAfterMinutes(attempts);
  // The earlier work is kept, never what an earlier wait waited for: a failed
  // row is not waiting (QA 22 Nov 2026, P39-01: a failed tracking row kept
  // saying it waited for a free place on the plan).
  const kept = outcome.result ?? (sameInputs ? prev?.result ?? null : null);
  const { waiting_for: _waited, ...result } = kept ?? {};
  return {
    ...base, status: "failed", attempts, attempted_at: at, done_at: sameInputs ? prev?.done_at ?? null : null,
    next_attempt_at: new Date(now.getTime() + minutes * 60_000).toISOString(),
    result: kept ? result : null, error: outcome.error.slice(0, 500),
  };
}
