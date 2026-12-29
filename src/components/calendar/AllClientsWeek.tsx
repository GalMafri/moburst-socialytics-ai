/**
 * Every client's posts for one week, side by side (staff). Each card shows the
 * client, platform, time, the post's design and its opening line; opening a
 * card takes you to that client's board with the post open. A Story shows a
 * "Story" label and a 9:16 frame, right after its post (3 Nov 2026).
 */

import { pagesOf } from "../../../supabase/functions/_shared/calendar/bothPages";
import { useMemo } from "react";
import { isVideoMedia } from "@/lib/designRequests";
import { isStoryPost, isTextOnlyFormat } from "@/lib/platform";
import { platformName } from "@/lib/display";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PlatformBadge } from "@/lib/platform-config";
import { readAll } from "@/lib/readAll";
import { byPostingTime, postingTimeText } from "@/lib/calendarDate";
import { DAYS, addDays, shortDate, storiesAfterTheirPosts, type CalendarPostRow } from "@/lib/calendarPosts";
import { DesignFrame } from "./DesignFrame";
import { VideoFrame } from "./VideoFrame";
import { copyOpening } from "@/lib/postCopy";

export type ClientPost = CalendarPostRow & { client_name: string; /** The client's timezone, shown beside a post's time. */ client_timezone: string | null };

export function AllClientsWeek({ posts, week }: { posts: ClientPost[]; week: string }) {
  const navigate = useNavigate();
  const keys = useMemo(() => new Set(posts.map((p) => p.post_key)), [posts]);
  const clientIds = useMemo(() => [...new Set(posts.map((p) => p.client_id))], [posts]);
  // The design shown on each card: the one in use, else the newest. Matched
  // by key in code: a report post's key is JSON text, which an in() filter
  // on the key does not survive.
  const { data: designs = {} } = useQuery({
    queryKey: ["calendar-week-designs", week, keys.size, clientIds.join(",")],
    enabled: keys.size > 0,
    queryFn: async () => {
      // Every design of these clients, page by page: one request answers at most 1,000 rows.
      const data = await readAll((from, to) => supabase.from("post_iterations")
        .select("calendar_post_key, media_urls, is_selected, created_at")
        .in("client_id", clientIds)
        .not("calendar_post_key", "is", null)
        .not("media_urls", "is", null)
        .is("rejected_at", null)
        .is("archived_at", null)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to));
      const out: Record<string, string> = {};
      for (const r of data) {
        // A still if the post has one, else its video.
        const media: string[] = r.media_urls || [];
        const url = media.find((u) => !isVideoMedia(u)) ?? media[0];
        if (!url || !r.calendar_post_key || !keys.has(r.calendar_post_key)) continue;
        if (r.is_selected || !out[r.calendar_post_key]) out[r.calendar_post_key] = url;
      }
      return out;
    },
  });

  // Video posts with a real person on camera are filmed, so they never get a design.
  const { data: filmed = new Set<string>() } = useQuery({
    queryKey: ["calendar-week-filmed", week, clientIds.join(",")],
    enabled: clientIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase.from("design_requests" as any) as any)
        .select("calendar_post_key").in("client_id", clientIds).eq("status", "needs_filming").limit(5000);
      if (error) throw error;
      return new Set<string>((data || []).map((r: { calendar_post_key: string }) => r.calendar_post_key));
    },
  });

  return (
    // The same day columns as a client's own board, compact enough for seven
    // across on a wide screen.
    <div className="grid gap-3 items-start grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      {DAYS.map((day, i) => {
        const date = addDays(week, i);
        const dayPosts = storiesAfterTheirPosts(posts.filter((p) => p.post_date === date).sort((a, b) => a.client_name.localeCompare(b.client_name) || byPostingTime(a.posting_time, b.posting_time)));
        return (
          <section key={day} className="glass p-2.5 space-y-2 min-w-0" aria-label={`${day} ${shortDate(date)}`}>
            <header className="flex items-baseline justify-between gap-1 px-1">
              <span className="t-h4">{day.slice(0, 3)}</span>
              <span className="t-label">{shortDate(date)}</span>
            </header>
            {dayPosts.length === 0 ? (
              <p className="t-label px-1">No posts</p>
            ) : dayPosts.map((p) => {
              const story = isStoryPost(p);
              return (
              <button
                key={p.id}
                type="button"
                onClick={() => navigate(`/clients/${p.client_id}/calendar?week=${week}&post=${encodeURIComponent(p.id)}`)}
                className="w-full text-left glass-inner p-2 space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                aria-label={`Open ${p.client_name}'s ${pagesOf(p).map((page) => platformName(page)).join(" and ")} ${story ? "Story" : "post"}`}
              >
                {designs[p.post_key] ? (
                  isVideoMedia(designs[p.post_key]) ? (
                    // The whole video in a frame of its own shape (its platform's upload size), never cropped.
                    <VideoFrame src={designs[p.post_key]} fallback={story ? "aspect-[9/16]" : "aspect-[4/5]"} className={`${story ? "w-2/3 mx-auto " : ""}rounded-[8px] overflow-hidden bg-black/60`} video={{ muted: true, playsInline: true, preload: "metadata" }} />
                  ) : (
                    // The whole design in a frame of its own shape (its platform's upload size), never cropped.
                    <DesignFrame src={designs[p.post_key]} lazy fallback={story ? "aspect-[9/16]" : "aspect-[4/5]"} className={`${story ? "w-2/3 mx-auto " : ""}rounded-[8px] overflow-hidden bg-black/60`} />
                  )
                ) : isTextOnlyFormat(p.format) ? (
                  <p className="t-label">Text post</p>
                ) : filmed.has(p.post_key) ? (
                  <p className="t-label">Filmed video</p>
                ) : null /* QA 2 Dec 2026: no design, nothing in its place (as the client calendar and TL cards). */}
                <p className="t-label font-semibold !text-white break-words">{p.client_name}</p>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {pagesOf(p).map((page) => <PlatformBadge key={page} platform={page} size="sm" />)}
                  {story && <span className="inline-flex items-center px-1.5 py-0.5 rounded-full border border-white/15 t-badge text-white">Story</span>}
                  {p.posting_time && <span className="t-label inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden />{postingTimeText(p.posting_time, p.client_timezone, p.post_date)}</span>}
                </div>
                <p className="t-label whitespace-pre-line !text-[#b1b7c1]">{copyOpening(p.copy, 120)}</p>
              </button>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
