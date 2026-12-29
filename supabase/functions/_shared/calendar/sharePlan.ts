// supabase/functions/_shared/calendar/sharePlan.ts
//
// A week that shares Facebook and Instagram posts (clients.share_meta_posts,
// off by default; approved by Lital, 29 Dec 2026). Spec: docs/superpowers/specs/2026-12-29-shared-post-and-reference-choice-design.md
//
// The week follows one line for both platforms, Instagram's, with as many
// posts as the busier of the two, and each planned Instagram post also goes to
// Facebook. Posts people made are never merged. Free of Deno and network imports.

import type { RhythmLine } from "./evidence.ts";
import type { PlannedPost } from "./weekPlan.ts";
import { canShare } from "./bothPages.ts";
import { networkKey } from "../sprout/publishRules.ts";

/** The week's rhythm with Instagram and Facebook as one line. A week that posts on only one of them is left as it is. */
export function shareRhythm(rhythm: RhythmLine[]): RhythmLine[] {
  const line = (key: string) => rhythm.find((r) => networkKey(r.platform) === key);
  const instagram = line("instagram"), facebook = line("facebook");
  if (!instagram || !facebook) return rhythm;
  return rhythm.filter((r) => r !== facebook).map((r) => (r === instagram ? { ...r, perWeek: Math.max(r.perWeek, facebook.perWeek), also: "Facebook" } : r));
}

/** The planned posts, each on a shared line's platform marked with the other platform it goes to. */
export function markShared(posts: PlannedPost[], rhythm: RhythmLine[]): PlannedPost[] {
  const also = new Map(rhythm.flatMap((r) => (r.also ? [[networkKey(r.platform), r.also] as const] : [])));
  if (!also.size) return posts;
  return posts.map((p) => {
    const other = canShare(p) ? also.get(networkKey(p.platform)) : undefined;
    return other ? { ...p, also_on: other } : p;
  });
}
