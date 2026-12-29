/**
 * "Client feedback" at the top of a client's calendar (Lital, 17 Dec 2026, staff):
 * every answer the client gave since the person last looked, newest first, each
 * with its post's date, what the client did and who. Pressing one opens that
 * post. "Mark as seen" clears the bar until the client answers again; when the
 * person last looked is kept per client in this browser.
 */

import { useState } from "react";
import { Check, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { platformLabel } from "@/lib/platform";
import { firstWords, postDay, readSeen, unseenFeedback, writeSeen, type FeedbackRow } from "@/lib/calendarApproval";
import { useClientFeedbackQuery } from "./ClientFeedbackContext";
import { pagesOf } from "../../../../supabase/functions/_shared/calendar/bothPages";

/** What the bar needs of a calendar post, to date an answer and to open its post. */
export interface FeedbackPost { id: string; post_key: string; post_date: string; platform: string; also_on?: string | null; story_of?: string | null }

const WHAT = { approve: "Approved", changes: "Asked for changes", comment: "Commented" } as const;
const SHOWN = 6;

export function ClientFeedbackBar({ clientId, posts, onOpen }: { clientId: string; posts: FeedbackPost[]; onOpen: (post: FeedbackPost) => void }) {
  const q = useClientFeedbackQuery(clientId);
  const [seenAt, setSeenAt] = useState<string | null>(() => readSeen(clientId));
  const byKey = new Map(posts.map((p) => [p.post_key, p]));
  // An answer on a Story opens the post the Story was made from; one on a post that is gone has nowhere to open.
  const target = (key: string) => {
    const row = byKey.get(key);
    return row?.story_of ? byKey.get(row.story_of) ?? row : row;
  };
  const rows: Array<{ row: FeedbackRow; post: FeedbackPost; shown: FeedbackPost }> = [];
  for (const row of unseenFeedback(q.data?.feedback ?? [], seenAt)) {
    const post = byKey.get(row.post_key);
    const shown = target(row.post_key);
    if (post && shown) rows.push({ row, post, shown });
  }
  if (!rows.length) return null;

  const markSeen = () => {
    // Looked "now", or at the newest answer when this browser's clock is behind the server's.
    const newest = new Date(rows[0].row.created_at);
    const now = new Date();
    const at = (newest > now ? newest : now).toISOString();
    writeSeen(clientId, at);
    setSeenAt(at);
  };

  return (
    <section aria-label="Client feedback" className="glass-inner space-y-3 p-inner">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="t-h4">Client feedback</h2>
          <p className="t-label text-muted-foreground">{rows.length === 1 ? "1 new answer from the client" : `${rows.length} new answers from the client`}</p>
        </div>
        <Button size="sm" variant="outline" data-track="client-feedback.seen" onClick={markSeen}>Mark as seen</Button>
      </div>
      <ul className="space-y-1.5">
        {rows.slice(0, SHOWN).map(({ row, post, shown }) => {
          const Icon = row.kind === "approve" ? Check : MessageSquare;
          return (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onOpen(shown)}
                className="flex w-full items-start gap-3 rounded-[8px] border border-white/[0.08] bg-white/[0.03] p-2.5 text-left transition-colors hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${row.kind === "approve" ? "text-primary" : row.kind === "changes" ? "text-warning" : "text-foreground"}`} aria-hidden />
                <span className="min-w-0 space-y-0.5">
                  <span className="t-label block font-medium">{`${postDay(post.post_date)} · ${pagesOf(post).map((p) => platformLabel(p)).join(" and ")} · ${WHAT[row.kind]} by ${row.author_name}`}</span>
                  {row.comment && <span className="t-secondary block break-words">{firstWords(row.comment, 140)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length > SHOWN && <p className="t-label text-muted-foreground">{`and ${rows.length - SHOWN} more`}</p>}
    </section>
  );
}
