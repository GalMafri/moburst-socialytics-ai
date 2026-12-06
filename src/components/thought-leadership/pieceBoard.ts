import { shortDate } from "@/lib/calendarPosts";
import type { TlPiece } from "@/lib/thoughtLeadership";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayOf = (iso: string) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];

/** A piece's day as "Tue Dec 8", or "Not dated". */
export const when = (p: TlPiece) => (p.planned_for ? `${dayOf(p.planned_for)} ${shortDate(p.planned_for)}` : "Not dated");

/**
 * The board's list: one agenda row per piece (PieceCard), full width, the same in Date passed, every week and
 * Published, so rows line up from group to group (6 Dec 2026: the 16:9 card grid read as a wall of text).
 */
export const BOARD_LIST = "grid gap-2";
