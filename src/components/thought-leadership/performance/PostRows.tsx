/** A person's LinkedIn posts as rows: the words, the date, the counts and the way to the post. */

import { ExternalLink, MessageCircle, Repeat2, ThumbsUp } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/ui/status-badge";
import { compactNumber, formatDate } from "@/lib/display";
import { hasSettled } from "@/lib/tlPerformance";
import type { TlPersonPost } from "@/lib/thoughtLeadership";

const FORMAT: Record<string, string> = { text: "Text", image: "Image", carousel: "Carousel", video: "Video", article: "Article", link: "Link" };

function Count({ icon, value, label }: { icon: ReactNode; value: number | null; label: string }) {
  if (value === null || value === undefined) return null;
  return (
    <span className="inline-flex items-center gap-1.5 t-label tabular-nums [&_svg]:h-3.5 [&_svg]:w-3.5" title={`${value.toLocaleString("en-US")} ${label}`}>
      <span aria-hidden>{icon}</span><span className="font-semibold !text-white">{compactNumber(value)}</span><span className="sr-only">{label}</span>
    </span>
  );
}

export function PostRows({ posts, label }: { posts: TlPersonPost[]; label: string }) {
  return (
    <ul className="space-y-2" aria-label={label}>
      {posts.map((p) => {
        const text = p.text?.trim() || `${FORMAT[p.format ?? "text"] ?? "Post"} with no words of its own`;
        return (
          <li key={p.id} className="glass-inner flex flex-col gap-3 p-inner sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 space-y-1">
              <p className="t-body line-clamp-2 break-words !text-white">{text}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="t-label">{formatDate(p.published_at)}</span>
                <span className="t-label">{FORMAT[p.format ?? "text"] ?? "Post"}</span>
                {p.topic && <span className="t-label">{p.topic}</span>}
                {p.piece_id && <StatusBadge tone="accent">Written in Socialytics</StatusBadge>}
                {!hasSettled(p) && <StatusBadge tone="info">Still collecting</StatusBadge>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-4">
              <Count icon={<ThumbsUp />} value={p.reactions} label="reactions" />
              <Count icon={<MessageCircle />} value={p.comments} label="comments" />
              <Count icon={<Repeat2 />} value={p.reposts} label="reposts" />
              {p.url && (
                <a href={p.url} target="_blank" rel="noreferrer" className="t-link inline-flex items-center gap-1 hover:underline" aria-label={`Open the post of ${formatDate(p.published_at)} on LinkedIn`}>
                  Open<ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
