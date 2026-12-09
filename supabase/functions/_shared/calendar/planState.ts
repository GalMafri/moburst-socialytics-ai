// supabase/functions/_shared/calendar/planState.ts
//
// What a week's plan (calendar_plans.status) lets people do, one rule for
// the calendar-posts function and the calendar screen (Lital, 3 Nov 2026).
// The database decides what happens (calendar_request_week,
// calendar_stop_plan); this only says what to offer.
//
//   queued, planning  the plan is on its way; "Stop planning" stops it
//   ready             planned; "Revise this week" and "Remove this week's plan"
//   canceled          a person stopped it or removed it: the week has no plan
//   expired           the week ended before it was planned
//   failed            only on plans from before 20 Oct 2026

/** A week "Plan next week" may plan: no plan yet, a plan that failed, or one a person stopped or removed. */
export function plannable(status: string | null | undefined): boolean {
  return !status || status === "failed" || status === "canceled";
}

/** A plan on its way: queued for its job, or being written by it. */
export function planInFlight(status: string | null | undefined): boolean {
  return status === "queued" || status === "planning";
}

/** How far ahead "Plan next week" goes: a month. */
export const WEEKS_AHEAD = 4;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** The day it is in the time zone (yyyy-mm-dd); UTC's when the runtime does not know the zone. */
function dayIn(timeZone: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/**
 * The Mondays "Plan next week" may plan, in the client's time zone (calendar-posts plan_next_week, and the
 * Satellite week route, which refuses any other): this week while a day of it is left after today, and the
 * WEEKS_AHEAD weeks after it.
 */
export function plannableWeeks(timeZone: string, now: Date): string[] {
  const today = dayIn(timeZone, now);
  const tomorrow = addDays(today, 1);
  const thisWeek = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  return Array.from({ length: WEEKS_AHEAD + 1 }, (_, i) => addDays(thisWeek, i * 7)).filter((w) => addDays(w, 6) >= tomorrow);
}
