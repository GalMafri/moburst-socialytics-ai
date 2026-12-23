// supabase/functions/schedule-sprout-post/ownMedia.ts
//
// The files a send may carry (Lital, 23 Dec 2026: the client's own users send
// their posts to Sprout too). A client's user sends only what is on one of
// that client's posts, so nobody hands Sprout, or this server, an address of
// their own. A PDF a person uploaded as the post's design is found by its
// pages, and goes to LinkedIn as the file it is.

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** What a client's user reads when a file is not on one of their posts. */
export const NOT_ON_A_POST = "The media isn't one of this post's designs any more. Close this and open the post again.";

/** Whether every file is on one of this client's posts, on a design nobody deleted or turned down. */
export async function onTheClientsPosts(db: Db, clientId: string, urls: string[]): Promise<boolean> {
  if (!urls.length) return true;
  const { data, error } = await db.from("post_iterations").select("media_urls")
    .eq("client_id", clientId).is("archived_at", null).is("rejected_at", null).overlaps("media_urls", urls);
  if (error) throw new Error("Could not check the post's media.");
  const theirs = new Set(((data ?? []) as Array<{ media_urls: string[] | null }>).flatMap((r) => r.media_urls ?? []));
  return urls.every((u) => theirs.has(u));
}

/** The PDF whose pages these are, when a person uploaded one to this post; null for any other media. */
export async function uploadedDocument(db: Db, clientId: string, postKey: string | null | undefined, urls: string[]): Promise<string | null> {
  if (!postKey || !urls.length) return null;
  const { data, error } = await db.from("post_iterations").select("media_urls, document_url")
    .eq("client_id", clientId).eq("calendar_post_key", postKey).eq("source", "upload").is("archived_at", null);
  if (error) throw new Error("Could not read the post's design.");
  const pages = JSON.stringify(urls);
  const row = ((data ?? []) as Array<{ media_urls: string[] | null; document_url: string | null }>).find((r) => r.document_url && JSON.stringify(r.media_urls) === pages);
  return row?.document_url ?? null;
}
