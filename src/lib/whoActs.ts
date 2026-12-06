/**
 * Who can do each piece of work on a client's posts and plan (QA 2 Dec 2026, F2-02).
 *
 * One definition, read by the calendar to show its controls and by the
 * Dashboard to word its items, so the Dashboard never asks someone for work
 * the calendar gives them nothing to press for. A client's Dashboard said
 * "N posts ... are not approved yet" and linked to a calendar where approving
 * is Moburst's.
 *
 * - approve: the approve chip on a post (PostStatusChip). Moburst staff only:
 *   post_iterations writes are staff-only.
 * - design: making a post's design and choosing the one in use. Once the
 *   client's design setup is confirmed, the client's own users can too
 *   (PostDesign; design-request checks membership, requireMember). Before
 *   that, only staff can put an older design in use (PostPanel's tiles).
 * - topics: taking a topic competitors post about (the feed is staff-only).
 * - tests: endorsing the competitive analysis's suggested tests
 *   (competitive_insight_feedback writes are staff-only).
 *
 * Staff previewing as a client hold the client role for the preview
 * (role-preview), so they read as a client here, as on the calendar.
 */

export type Work = "approve" | "design" | "topics" | "tests";

/** The person looking, by their role (useAuth). */
export interface Viewer { isClient: boolean }

export function canAct(work: Work, viewer: Viewer, opts: { designsReady?: boolean } = {}): boolean {
  if (!viewer.isClient) return true;
  return work === "design" && !!opts.designsReady;
}
