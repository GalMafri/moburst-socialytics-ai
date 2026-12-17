// supabase/functions/design-request/postReferences.ts
//
// References the team uploaded for one post (New post, several at once): the
// pictures kept on the calendar post (raw.reference_paths, in the
// design-references bucket under the client's own folder). The planner is
// shown them first, labeled as supplied for this post, so the design is built
// on them (library.ts, index.ts planNow). Free of Deno globals.

// deno-lint-ignore no-explicit-any
type Db = any;

/** Most references one post carries. */
export const MAX_POST_REFERENCES = 6;

/** The post's reference paths, in the order they were added; only files under the client's own folder are ever read. */
export async function postReferencePaths(db: Db, clientId: string, postKey: string): Promise<string[]> {
  if (!clientId || !postKey) return [];
  const { data } = await db.from("calendar_posts").select("raw").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
  const raw = data?.raw?.reference_paths;
  if (!Array.isArray(raw)) return [];
  const own = raw.filter((p: unknown): p is string => typeof p === "string" && p.startsWith(`${clientId}/`) && !p.includes(".."));
  return [...new Set(own)].slice(0, MAX_POST_REFERENCES);
}

/** The planner's note with a line about the references, or the note as it was when the post has none. */
export function postReferenceNote(count: number, note: string | null | undefined): string | null {
  if (count <= 0) return note ?? null;
  const which = count === 1 ? "Post 1" : count === 2 ? "Post 1 and Post 2" : `Posts 1 to ${count}`;
  const line = `The team supplied ${which} as reference${count === 1 ? "" : "s"} for this very post. Build the design on ${count === 1 ? "it" : "them"}: take the subject, the look and the layout from ${count === 1 ? "it" : "them"}.`;
  return note ? `${note} ${line}` : line;
}
