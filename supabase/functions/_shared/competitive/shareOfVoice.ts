// supabase/functions/_shared/competitive/shareOfVoice.ts
//
// Share of voice: the client's posts among every tracked company's in the
// period. It says something only when a competitor posted too. With none (three
// competitors with no post in the month, QA 30 Dec 2026) the client's own posts
// read as "100%", so there is no figure at all then.
// Free of Deno and network imports so the screens can use it too.

/** The client's share, 0 to 1, or null when it has no figure: no posts of its own counted, or no competitor posted. */
export function shareOfVoice(client: number | null | undefined, competitors: Array<number | null | undefined>): number | null {
  if (typeof client !== "number" || !Number.isFinite(client)) return null;
  const theirs = competitors.reduce<number>((sum, n) => sum + (typeof n === "number" && Number.isFinite(n) ? n : 0), 0);
  return theirs > 0 ? client / (client + theirs) : null;
}
