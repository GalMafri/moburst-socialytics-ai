/**
 * One piece on a person's board (design pass 6 Dec 2026). Every card has the same parts: a 16:9 media area, a title
 * of at most two lines, and one meta row (the date and one status pill). The media is the piece's design when it
 * has one; otherwise a typographic cover in the house palette that carries the heading itself, so no card shows a
 * grey box of cut-off copy. A piece whose date passed gets its New date button as a small control on the media.
 * Looks and layout only: opening a piece, the dates and the statuses are what they were.
 */

import { CalendarDays, FileText, Lightbulb, Loader2, MessageSquareText } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { PieceThumb } from "@/components/thought-leadership/PieceEditor";
import { RedatePiece } from "@/components/thought-leadership/RedatePiece";
import { ideaAngle, pieceHeadline, pieceStatusLabel, pieceStatusShort, pieceStatusTone, sameText, type TlPiece } from "@/lib/thoughtLeadership";
import { when } from "./pieceBoard";
import { cn } from "@/lib/utils";

/** A heading's size follows its length, so a long one fits the cover whole. */
function coverSize(title: string): string {
  return title.length > 110 ? "text-[16px] leading-[22px]" : title.length > 60 ? "text-[19px] leading-6" : "text-[22px] leading-7";
}

/** The first line of a draft's copy, for the cover's muted line; an idea shows its angle. Nothing when it only repeats the heading. */
function coverLine(piece: TlPiece, title: string, idea: boolean): string | null {
  const line = idea ? ideaAngle(piece) : (piece.body ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? null;
  return line && !sameText(line, title) ? line : null;
}

/**
 * The typographic cover: the piece's heading, large, in the upper middle of a glass panel, a big faint graphic behind
 * it (a quote mark for a post, the kind's icon for an article or an idea), and a draft's first line of copy in muted
 * text beneath. Ideas keep a dashed edge and the info colour so they never pass for drafts.
 */
function Cover({ piece, title, idea, working }: { piece: TlPiece; title: string; idea: boolean; working?: string }) {
  const Icon = idea ? Lightbulb : piece.kind === "article" ? FileText : MessageSquareText;
  const line = working ? null : coverLine(piece, title, idea);
  const quote = !idea && piece.kind !== "article";
  return (
    <span
      className={cn(
        "relative flex aspect-video w-full flex-1 flex-col gap-2 rounded-[12px] border p-4",
        "bg-[linear-gradient(135deg,rgba(185,224,69,0.12)_0%,rgba(255,255,255,0.03)_55%,rgba(56,189,248,0.08)_100%)]",
        idea ? "border-dashed border-info/40" : "border-[rgba(255,255,255,0.08)]",
      )}
      data-testid="piece-cover"
    >
      {/* The graphic is clipped on its own layer, so the cover itself can grow with its text instead of cutting it. */}
      <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[11px]" aria-hidden>
        {quote ? (
        <span className="pointer-events-none absolute -right-1 -top-5 select-none font-serif text-[150px] leading-none text-primary/15" data-testid="cover-graphic">&ldquo;</span>
      ) : (
        <Icon className={cn("pointer-events-none absolute -bottom-4 -right-3 h-28 w-28", idea ? "text-info/15" : "text-primary/15")} data-testid="cover-graphic" />
      )}
      </span>
      <span className={cn("t-subhead relative inline-flex items-center gap-1.5", idea && "text-info")}>
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {piece.kind === "article" ? "Article" : "LinkedIn post"}
      </span>
      <span className="relative flex flex-1 flex-col justify-center gap-1.5 pb-3">
        {working ? (
          <span className="inline-flex items-center gap-2" data-testid="piece-writing">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden /><span className="t-label">{working}</span>
          </span>
        ) : null}
        <span className={cn("line-clamp-4 break-words font-semibold tracking-[-0.5px] text-white", coverSize(title))} title={title}>{title}</span>
        {line && <span className="line-clamp-2 break-words text-[13px] leading-[18px] text-[#9ca3af]" data-testid="cover-line">{line}</span>}
      </span>
    </span>
  );
}

export function PieceCard({ piece, first, late, canRedate, onOpen }: { piece: TlPiece; first: string; late: boolean; canRedate: boolean; onOpen: () => void }) {
  const title = pieceHeadline(piece);
  const idea = piece.status === "idea";
  const hasPicture = !idea && (!!piece.image_path || piece.image_source === "pending");
  return (
    <li className="flex min-w-0 flex-col" data-kind={idea ? "idea" : "written"}>
      {/* The card is a frame; opening is the button inside it, so New date can sit on it as a button of its own (QA 6 Dec 2026). */}
      <div className="glass-inner hover-lift relative flex w-full flex-1 flex-col gap-3 rounded-[16px] p-3 focus-within:ring-2 focus-within:ring-primary">
        <button type="button" onClick={onOpen} aria-label={`Open ${title}`} className="flex w-full flex-1 flex-col gap-3 rounded-[12px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          {hasPicture ? (
            <>
              <PieceThumb piece={piece} />
              <span className="t-h4 line-clamp-2 break-words px-1" title={title}>{title}</span>
            </>
          ) : (
            <Cover piece={piece} title={title} idea={idea} working={!idea && piece.status === "drafting" ? "Writing the draft" : undefined} />
          )}
        </button>
        {late && canRedate && <RedatePiece piece={piece} className="absolute right-5 top-5 z-10 border border-[rgba(255,255,255,0.12)] !bg-[rgba(11,12,16,0.75)] backdrop-blur-md" />}
        <div className="flex w-full items-center justify-between gap-2 px-1 pb-0.5">
          <span className="t-label inline-flex min-w-0 items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />{when(piece)}</span>
          {late ? (
            <StatusBadge tone="warning">Date passed</StatusBadge>
          ) : idea ? (
            <StatusBadge tone="info">Idea</StatusBadge>
          ) : (
            <StatusBadge tone={pieceStatusTone(piece.status)} title={pieceStatusLabel(piece.status, first)}>{pieceStatusShort(piece.status)}</StatusBadge>
          )}
        </div>
      </div>
    </li>
  );
}
