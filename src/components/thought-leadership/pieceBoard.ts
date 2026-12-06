import { shortDate } from "@/lib/calendarPosts";
import type { TlPiece } from "@/lib/thoughtLeadership";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayOf = (iso: string) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];

/** A piece's day as "Tue Dec 8", or "Not dated". */
export const when = (p: TlPiece) => (p.planned_for ? `${dayOf(p.planned_for)} ${shortDate(p.planned_for)}` : "Not dated");

/**
 * The one grid every group on the board uses (Date passed and each week), so cards have the same width and line up
 * from group to group: one column on a phone, two from small screens, three from large, four on a wide desktop.
 * Full class names, so Tailwind finds them.
 */
export const BOARD_GRID = "grid gap-inner sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4";

/**
 * Short weeks share a row (design pass 6 Dec 2026): consecutive weeks of one or two pieces are packed together, up to
 * three pieces to a run, so a week of one is never alone in a row of three. A week of three or more takes its own row.
 * Each week keeps its own label; cards keep the one column width.
 */
export function packWeeks<T>(weeks: Array<[string, T[]]>): Array<Array<[string, T[]]>> {
  const runs: Array<Array<[string, T[]]>> = [];
  let open: Array<[string, T[]]> | null = null;
  let size = 0;
  for (const w of weeks) {
    const n = w[1].length;
    if (n > 2) { runs.push([w]); open = null; continue; }
    if (open && size + n <= 3) { open.push(w); size += n; continue; }
    open = [w];
    size = n;
    runs.push(open);
  }
  return runs;
}
