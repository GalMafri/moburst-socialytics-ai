import { supabase } from "@/integrations/supabase/client";
import { mondayOf } from "@/lib/calendarPosts";

/** The address that opens a post on its Design tab, on its week of the client's calendar; the calendar itself when the post is no longer there. */
export async function postDesignUrl(clientId: string, postKey: string | null): Promise<string> {
  const calendar = `/clients/${clientId}/calendar`;
  if (!postKey) return calendar;
  // calendar_posts is not in the generated types yet.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase.from("calendar_posts" as never) as any).select("id, post_date").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
  const there = data as { id: string; post_date: string } | null;
  return there ? `${calendar}?week=${mondayOf(there.post_date)}&post=${there.id}&tab=design` : calendar;
}
