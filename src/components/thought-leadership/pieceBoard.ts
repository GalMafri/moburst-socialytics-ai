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
