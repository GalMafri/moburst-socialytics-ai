/**
 * One post on the client's approval page (Lital, 17 Dec 2026): the post as it
 * will look on its platform, the client's latest decision on it, their
 * comments, and the controls. A post with no decision has Approve, Ask for
 * changes and Add comment; once it has one, the card says so and offers one
 * button, Change my answer, which brings the other two back. A Story made from
 * the post sits inside its card with controls of its own.
 */

import { useState } from "react";
import { Check, MessageSquare } from "lucide-react";
import { PlatformPostFrame, type FrameAccount } from "./PlatformPostFrame";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NotYet } from "@/components/ui/not-yet";
import { shortDay, type FeedbackKind, type SnapshotPost } from "@/lib/calendarApproval";

export interface PageEntry { post_key: string; kind: FeedbackKind; comment: string | null; author_name: string; created_at: string }

/** Sends one answer; resolves to null when it went through, the line to show when it did not, or undefined when the person stepped back. */
export type Answer = (postKey: string, kind: FeedbackKind, comment: string | null) => Promise<string | null | undefined> | void;

function decisionLine(e: PageEntry): string {
  const who = e.kind === "approve" ? "Approved by" : "Changes asked by";
  return `${who} ${e.author_name}, ${shortDay(e.created_at)}`;
}

export function ApprovalPostCard({ post, entries, answer, account }: { post: SnapshotPost; entries: PageEntry[]; answer: Answer; account: FrameAccount }) {
  const [comment, setComment] = useState("");
  const [line, setLine] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const mine = entries.filter((e) => e.post_key === post.key).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const decision = mine.find((e) => e.kind !== "comment");
  const comments = mine.filter((e) => e.kind === "comment");
  const text = comment.trim();
  // A post with an answer shows it; only "Change my answer" brings the choices back.
  const deciding = !decision || changing;

  const send = (kind: FeedbackKind) => {
    setLine(null);
    const out = answer(post.key, kind, text || null);
    if (!out) return;
    return out.then((said) => {
      if (said) setLine(said);
      else if (said === null) {
        setComment("");
        if (kind !== "comment") setChanging(false);
      }
    });
  };

  const approved = decision?.kind === "approve";
  return (
    <article id={`post-${post.key}`} data-post-card data-answered={decision ? decision.kind : "none"} className="glass-inner scroll-mt-4 space-y-4 p-inner">
      {post.isStory && <p className="t-subhead text-muted-foreground">Story</p>}
      <PlatformPostFrame post={post} account={account} />
      {post.cta && <p className="t-secondary">{`Call to action: ${post.cta}`}</p>}

      {decision && (
        <div role="status" className={`flex items-start gap-3 rounded-[8px] border p-3 ${approved ? "border-primary/40 bg-primary/10" : "border-warning/40 bg-warning/10"}`}>
          {approved ? <Check className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden /> : <MessageSquare className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />}
          <div className="min-w-0 space-y-1">
            <p className={`t-h4 ${approved ? "text-primary" : "text-warning"}`}>{decisionLine(decision)}</p>
            {decision.comment && <p className="t-body whitespace-pre-wrap">{decision.comment}</p>}
          </div>
        </div>
      )}
      {comments.length > 0 && (
        <ul aria-label="Comments" className="space-y-1">
          {comments.map((c, i) => (
            <li key={`${c.created_at}-${i}`} className="t-secondary">
              <span className="font-medium">{`${c.author_name}, ${shortDay(c.created_at)}: `}</span>{c.comment}
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`comment-${post.key}`}>Comment</Label>
        <Textarea id={`comment-${post.key}`} value={comment} maxLength={2000} rows={2} onChange={(e) => setComment(e.target.value)} placeholder={deciding ? "What should change, or anything else to say" : "Anything to add"} />
      </div>
      <div className="flex flex-wrap gap-2">
        {deciding ? (
          <>
            <Button size="sm" data-track="approval.approve" onClick={() => send("approve")}>Approve</Button>
            <Button size="sm" variant="outline" data-track="approval.changes" onClick={() => send("changes")} disabled={!text} why={!text ? "Say what to change first." : null}>Ask for changes</Button>
          </>
        ) : (
          <Button size="sm" variant="outline" data-track="approval.change" onClick={() => setChanging(true)}>Change my answer</Button>
        )}
        <Button size="sm" variant="ghost" data-track="approval.comment" onClick={() => send("comment")} disabled={!text} why={!text ? "Write a comment first." : null}>Add comment</Button>
        {decision && changing && <Button size="sm" variant="ghost" data-track="approval.keep" onClick={() => setChanging(false)}>Keep my answer</Button>}
      </div>
      {line && <NotYet>{line}</NotYet>}

      {post.stories?.map((st) => <ApprovalPostCard key={st.key} post={st} entries={entries} answer={answer} account={account} />)}
    </article>
  );
}
