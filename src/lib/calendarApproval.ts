// What the calendar reads from the client's answers on approval links (Lital,
// 17 Dec 2026; docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
// The rules that write the answers live in
// supabase/functions/_shared/calendar/approval.ts; this file only reads them.

import { snapshotPosts, type ApprovalSnapshot, type FeedbackKind, type SnapshotPost } from "../../supabase/functions/_shared/calendar/approval.ts";

export type { ApprovalSnapshot, FeedbackKind, SnapshotPost };

/** One answer the client gave on a link (calendar_approval_feedback). */
export interface FeedbackRow {
  id: string;
  link_id: string;
  client_id: string;
  post_key: string;
  kind: FeedbackKind;
  comment: string | null;
  author_name: string;
  created_at: string;
}

/** One approval link (calendar_approval_links). */
export interface LinkRow {
  id: string;
  client_id: string;
  token: string;
  date_from: string;
  date_to: string;
  platforms: string[] | null;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  closed_at: string | null;
  snapshot: ApprovalSnapshot;
}

/** The address of a link's page on this site. */
export function approvalUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/approve/${token}`;
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
/** "Dec 22", in the reader's own time zone. */
export const shortDay = (iso: string) => DAY.format(new Date(iso));

const newestFirst = <T extends { created_at: string }>(rows: T[]) => [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));

/** The client's latest decision on a post, across every link: a comment alone is not one. */
export function clientLine(rows: FeedbackRow[], postKey: string): { kind: "approve" | "changes"; at: string; text: string } | null {
  const latest = newestFirst(rows).find((r) => r.post_key === postKey && r.kind !== "comment");
  if (!latest) return null;
  const kind = latest.kind as "approve" | "changes";
  const what = kind === "approve" ? "Client approved" : "Client asked for changes";
  return { kind, at: latest.created_at, text: `${what}, ${shortDay(latest.created_at)}` };
}

/** The post as the newest link holding it showed it to the client, or null when no link holds it. */
export function seenPost(links: Array<Pick<LinkRow, "created_at" | "snapshot">>, postKey: string): SnapshotPost | null {
  for (const link of newestFirst(links)) {
    const found = snapshotPosts(link.snapshot).find((p) => p.key === postKey);
    if (found) return found;
  }
  return null;
}

const sameList = (a: string[], b: string[]) => {
  const x = [...a].sort();
  const y = [...b].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** True once the post's copy or its design in use differs from what the client saw. */
export function changedSinceSeen(seen: SnapshotPost | null, now: { copy: string; media: string[] }): boolean {
  if (!seen) return false;
  if ((seen.copy ?? "").trim() !== (now.copy ?? "").trim()) return true;
  return !sameList((seen.media ?? []).map((m) => m.url), now.media ?? []);
}

export interface LinkSummary {
  state: "open" | "closed" | "expired";
  approved: number;
  changes: number;
  waiting: number;
  /** When the client last answered on this link, or null. */
  lastAnswer: string | null;
}

/** How a link stands: each post (a Story counts as one) by its newest decision on this link. */
export function linkSummary(link: LinkRow, rows: FeedbackRow[], now: Date): LinkSummary {
  const mine = newestFirst(rows.filter((r) => r.link_id === link.id));
  let approved = 0;
  let changes = 0;
  let waiting = 0;
  for (const post of snapshotPosts(link.snapshot)) {
    const latest = mine.find((r) => r.post_key === post.key && r.kind !== "comment");
    if (latest?.kind === "approve") approved += 1;
    else if (latest?.kind === "changes") changes += 1;
    else waiting += 1;
  }
  const state = link.closed_at ? "closed" : new Date(link.expires_at).getTime() <= now.getTime() ? "expired" : "open";
  return { state, approved, changes, waiting, lastAnswer: mine[0]?.created_at ?? null };
}
