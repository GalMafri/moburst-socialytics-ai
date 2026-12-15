/**
 * One piece on a person's board, as an agenda row (6 Dec 2026, owner: "this page is just a wall of text"). The 16:9
 * typographic covers put the whole hook and a second paragraph on every card, repeated "LinkedIn post" on each, and
 * left half the board empty. A row reads at a glance: a date tile, a small media tile (the design, the image being
 * made, or the kind's icon), the topic as a short label, the title on at most two lines, and one status pill. The
 * whole copy stays in the piece's panel. Looks and layout only: opening, New date and the statuses are what they were.
 */

import { FileText, Lightbulb, Loader2, MessageSquareText } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { RedatePiece } from "@/components/thought-leadership/RedatePiece";
import { pieceHeadline, pieceStatusLabel, pieceStatusShort, pieceStatusTone, type TlPiece } from "@/lib/thoughtLeadership";
import { tlImageUrl } from "@/hooks/useThoughtLeadership";
import { cn } from "@/lib/utils";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The day as a calendar tile: weekday, day of the month, month. "No date" for a piece without one. */
function DateTile({ iso, late }: { iso: string | null; late: boolean }) {
  const d = iso ? new Date(`${iso}T00:00:00Z`) : null;
  return (
    <span
      className={cn(
        "flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-[12px] border",
        late ? "border-warning/30 bg-warning/10" : "border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.04)]",
      )}
      data-testid="piece-date"
    >
      {d ? (
        <>
          <span className={cn("t-badge uppercase", late ? "text-warning" : "text-muted-foreground")}>{DAYS[d.getUTCDay()]}</span>
          <span className="t-h3 tabular-nums leading-none">{d.getUTCDate()}</span>
          <span className="sr-only">{MONTHS[d.getUTCMonth()]}</span>
        </>
      ) : <span className="t-badge text-muted-foreground">No date</span>}
    </span>
  );
}

/** The piece's design when it has one, a spinner while it is made, else the kind's icon on a tinted tile. */
function MediaTile({ piece, idea }: { piece: TlPiece; idea: boolean }) {
  const url = idea ? null : tlImageUrl(piece.image_path);
  const making = !idea && piece.image_source === "pending";
  const Icon = idea ? Lightbulb : piece.kind === "article" ? FileText : MessageSquareText;
  const frame = "relative hidden aspect-video w-[112px] shrink-0 overflow-hidden rounded-[12px] sm:block";
  if (url) {
    return (
      <span className={cn(frame, "bg-black")}>
        <img src={url} alt="" className="h-full w-full object-contain" data-testid="piece-thumb" />
        {making && <span className="absolute inset-0 flex items-center justify-center bg-black/60"><Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden /></span>}
      </span>
    );
  }
  if (making) {
    return (
      <span className={cn(frame, "flex items-center justify-center border border-primary/15 bg-primary/5")} data-testid="piece-thumb-making">
        <span className="flex h-full items-center justify-center"><Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden /></span>
        <span className="sr-only">Making the image</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        frame,
        "border",
        idea
          ? "border-dashed border-info/40 bg-info/5"
          : "border-[rgba(255,255,255,0.08)] bg-[linear-gradient(135deg,rgba(185,224,69,0.14)_0%,rgba(255,255,255,0.03)_60%,rgba(56,189,248,0.08)_100%)]",
      )}
      data-testid="piece-cover"
    >
      <span className="flex h-full items-center justify-center">
        <Icon className={cn("h-6 w-6", idea ? "text-info" : "text-primary/80")} aria-hidden />
      </span>
    </span>
  );
}

export function PieceCard({ piece, first, late, canRedate, onOpen }: { piece: TlPiece; first: string; late: boolean; canRedate: boolean; onOpen: () => void }) {
  const title = pieceHeadline(piece);
  const idea = piece.status === "idea";
  const drafting = !idea && piece.status === "drafting";
  const kind = piece.kind === "article" ? "Article" : idea ? "Idea" : "Post";
  // The label above the title: the topic when it says something the title does not, else the kind.
  const label = piece.topic && piece.topic.toLowerCase() !== title.toLowerCase() ? piece.topic : kind;
  return (
    <li className="min-w-0" data-kind={idea ? "idea" : "written"}>
      <div className="glass-inner hover-lift flex min-w-0 items-center gap-3 rounded-[16px] p-3 focus-within:ring-2 focus-within:ring-primary sm:gap-4">
        <button data-track="person.piece.open" type="button" onClick={onOpen} aria-label={`Open ${title}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] text-left focus-visible:outline-none sm:gap-4">
          <DateTile iso={piece.planned_for} late={late} />
          <MediaTile piece={piece} idea={idea} />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className={cn("t-subhead flex min-w-0 items-center gap-1.5", idea && "text-info")}>
              {piece.kind === "article" && !idea && <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              <span className="truncate">{label}</span>
            </span>
            <span className="t-h4 line-clamp-2 break-words" title={title}>{title}</span>
            {drafting && (
              <span className="t-label inline-flex items-center gap-1.5" data-testid="piece-writing">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden />Writing the draft
              </span>
            )}
          </span>
        </button>
        <span className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
          {late && canRedate && <RedatePiece piece={piece} />}
          {late ? (
            <StatusBadge tone="warning">Date passed</StatusBadge>
          ) : idea ? (
            <StatusBadge tone="info">Idea</StatusBadge>
          ) : (
            <StatusBadge tone={pieceStatusTone(piece.status)} title={pieceStatusLabel(piece.status, first)}>{pieceStatusShort(piece.status)}</StatusBadge>
          )}
        </span>
      </div>
    </li>
  );
}
