// supabase/functions/_shared/lookback.ts
//
// How far back a client's past posts count for its writing style, example
// posts and artwork (clients.posts_lookback_months, set on Client setup;
// Social AI sync, 23 Dec 2026). Performance figures do not follow it: they
// stay on 90 days. Free of Deno and network imports so it can be tested.

const DAY = 86_400_000;

/** The choices Client setup offers, in months (src/components/onboarding/PostsLookback.tsx; the table's check holds the same). */
export const LOOKBACK_MONTHS = [1, 2, 3, 6, 12];
const DAYS: Record<number, number> = { 1: 30, 2: 60, 3: 90, 6: 180, 12: 365 };
/** 3 months, what every client had before the setting. */
export const DEFAULT_LOOKBACK_DAYS = 90;

/** A client's look-back in days. Anything that is not one of the choices is the default. */
export function lookbackDays(months: unknown): number {
  return DAYS[Number(months)] ?? DEFAULT_LOOKBACK_DAYS;
}

/** The look-back a sample is taken from. */
export interface Lookback { now: Date; days: number }

/**
 * At most `take` items, spread over the period: the period is cut into `take`
 * equal parts, and each part gives its first item in turn, newest part first,
 * then its second. The items' own order says which of a part's come first.
 */
export function spreadOver<T>(items: T[], dateOf: (item: T) => string | null | undefined, o: Lookback & { take: number }): T[] {
  const parts: T[][] = Array.from({ length: o.take }, () => []);
  for (const item of items) {
    const age = (o.now.getTime() - Date.parse(String(dateOf(item) ?? ""))) / DAY;
    const part = Number.isFinite(age) ? Math.floor((age / o.days) * o.take) : o.take - 1;
    parts[Math.min(o.take - 1, Math.max(0, part))].push(item);
  }
  const out: T[] = [];
  for (let n = 0; out.length < o.take && parts.some((p) => n < p.length); n++) for (const p of parts) if (n < p.length) out.push(p[n]);
  return out.slice(0, o.take);
}
