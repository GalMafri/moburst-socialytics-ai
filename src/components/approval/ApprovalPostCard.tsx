/**
 * One post on the client's approval page (Lital, 17 Dec 2026): the post as it
 * will go out, the client's latest decision on it, their comments, and the
 * controls to approve it, ask for changes, or comment. A Story made from the
 * post sits inside its card with controls of its own.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NotYet } from "@/components/ui/not-yet";
import { shortDay, type FeedbackKind, type SnapshotPost } from "@/lib/calendarApproval";

export interface PageEntry { post_key: string; kind: FeedbackKind; comment: string | null; author_name: string; created_at: string }

/** Sends one answer; resolves to null when it went through, the line to show when it did not, or undefined when the person stepped back. */
export type Answer = (postKey: string, kind: FeedbackKind, comment: string | null) => Promise<string | null | undefined> | void;

function Media({ media }: { media: SnapshotPost["media"] }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  if (!media?.length) return null;
  const lose = (url: string) => setGone((g) => new Set(g).add(url));
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: media.length > 1 ? "repeat(2, minmax(0, 1fr))" : "1fr" }}>
      {media.map((m) => gone.has(m.url)
        ? <p key={m.url} className="t-secondary rounded-[8px] border p-4">This design is no longer available.</p>
        : m.kind === "video"
          ? <video key={m.url} src={m.url} controls playsInline className="w-full rounded-[8px] bg-black" onError={() => lose(m.url)} />
          : <img key={m.url} src={m.url} alt="" loading="lazy" className="w-full rounded-[8px] border" onError={() => lose(m.url)} />)}
    </div>
  );
}

function decisionLine(e: PageEntry): string {
  const who = e.kind === "approve" ? "Approved by" : "Changes asked by";
  return `${who} ${e.author_name}, ${shortDay(e.created_at)}`;
}

export function ApprovalPostCard({ post, entries, answer }: { post: SnapshotPost; entries: PageEntry[]; answer: Answer }) {
  const [comment, setComment] = useState("");
  const [line, setLine] = useState<string | null>(null);
  const mine = entries.filter((e) => e.post_key === post.key).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const decision = mine.find((e) => e.kind !== "comment");
  const comments = mine.filter((e) => e.kind === "comment");
  const text = comment.trim();

  const send = (kind: FeedbackKind) => {
    setLine(null);
    const out = answer(post.key, kind, text || null);
    if (!out) return;
    return out.then((said) => {
      if (said) setLine(said);
      else if (said === null) setComment("");
    });
  };

  const meta = [post.platform, post.format, post.time].filter(Boolean).join(" · ");
  return (
    <article data-post-card className="space-y-3 rounded-[12px] border bg-card p-4">
      <p className="t-secondary">{post.isStory ? `Story · ${meta}` : meta}</p>
      <Media media={post.media} />
      {post.copy && <p className="t-body whitespace-pre-wrap">{post.copy}</p>}
      {post.hashtags?.length > 0 && <p className="t-secondary">{post.hashtags.join(" ")}</p>}
      {post.cta && <p className="t-secondary">{`Call to action: ${post.cta}`}</p>}

      {decision && (
        <div className="rounded-[8px] bg-muted p-3">
          <p className="t-subhead">{decisionLine(decision)}</p>
          {decision.comment && <p className="t-body whitespace-pre-wrap">{decision.comment}</p>}
        </div>
      )}
      {comments.length > 0 && (
        <ul className="space-y-1">
          {comments.map((c, i) => (
            <li key={`${c.created_at}-${i}`} className="t-secondary">
              <span className="font-medium">{`${c.author_name}, ${shortDay(c.created_at)}: `}</span>{c.comment}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`comment-${post.key}`}>Comment</Label>
        <Textarea id={`comment-${post.key}`} value={comment} maxLength={2000} rows={2} onChange={(e) => setComment(e.target.value)} placeholder="What should change, or anything else to say" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" data-track="approval.approve" onClick={() => send("approve")}>Approve</Button>
        <Button size="sm" variant="outline" data-track="approval.changes" onClick={() => send("changes")} disabled={!text} why={!text ? "Say what to change first." : null}>Ask for changes</Button>
        <Button size="sm" variant="ghost" data-track="approval.comment" onClick={() => send("comment")} disabled={!text} why={!text ? "Write a comment first." : null}>Add comment</Button>
      </div>
      {line && <NotYet>{line}</NotYet>}

      {post.stories?.map((st) => <ApprovalPostCard key={st.key} post={st} entries={entries} answer={answer} />)}
    </article>
  );
}
