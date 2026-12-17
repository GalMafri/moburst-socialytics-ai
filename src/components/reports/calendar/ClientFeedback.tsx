/**
 * The client's answers on a post (Lital, 17 Dec 2026): a line on its card with
 * the client's newest answer (a decision or a comment), and the full list in the post's panel, with a
 * note when the post changed after the client saw it on a link.
 */

import { Check, MessageSquare } from "lucide-react";
import { useClientFeedback } from "./ClientFeedbackContext";
import { changedSinceSeen, clientLine, seenPost, shortDay } from "@/lib/calendarApproval";

const CHANGED = "Changed since the client saw it";
const KIND_WORD = { approve: "Approved", changes: "Asked for changes", comment: "Comment" } as const;

function useChanged(postKey: string | null | undefined, copy: string, media: string[]) {
  const ctx = useClientFeedback();
  if (!ctx || !postKey) return { ctx, changed: false };
  return { ctx, changed: changedSinceSeen(seenPost(ctx.links, postKey), { copy, media }) };
}

const LINE_STYLE = {
  approve: "bg-[rgba(185,224,69,0.12)] text-[#b9e045]",
  changes: "bg-warning/15 text-warning",
  comment: "bg-white/[0.08] text-foreground",
} as const;

/** The card's line: the client's newest answer, and whether the post changed since. */
export function ClientFeedbackLine({ postKey, copy, media }: { postKey: string | null | undefined; copy: string; media: string[] }) {
  const { ctx, changed } = useChanged(postKey, copy, media);
  if (!ctx || !postKey) return null;
  const line = clientLine(ctx.feedback, postKey);
  if (!line) return null;
  const Icon = line.kind === "approve" ? Check : MessageSquare;
  return (
    <p data-client-line={line.kind} className={`t-badge inline-flex min-w-0 max-w-full items-start gap-1.5 rounded-[8px] px-2.5 py-1 ${LINE_STYLE[line.kind]}`}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {line.text}
        {changed && <span className="text-muted-foreground">{` · ${CHANGED}`}</span>}
      </span>
    </p>
  );
}

/** The panel's list of every answer the client gave on the post, newest first. */
export function ClientFeedback({ postKey, copy, media }: { postKey: string | null | undefined; copy: string; media: string[] }) {
  const { ctx, changed } = useChanged(postKey, copy, media);
  if (!ctx || !postKey) return null;
  const mine = ctx.feedback.filter((r) => r.post_key === postKey).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (!mine.length) return null;
  return (
    <section className="mt-4 space-y-2 rounded-[8px] border border-white/[0.08] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="t-subhead">Client feedback</p>
        {changed && <p className="t-label">{CHANGED}</p>}
      </div>
      <ul aria-label="Client feedback" className="space-y-2">
        {mine.map((r) => (
          <li key={r.id} className="space-y-0.5">
            <p className="t-label">{`${r.author_name} · ${shortDay(r.created_at)} · ${KIND_WORD[r.kind]}`}</p>
            {r.comment && <p className="t-body whitespace-pre-wrap">{r.comment}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
