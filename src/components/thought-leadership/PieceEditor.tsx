/**
 * A post's workspace (spec 7, piece editor; rebuilt 2 Dec 2026 after the
 * owner's "a wall of text and a tiny pop up"). One toolbar across the top
 * holds the piece's state, its one leading action and the rest; below it the
 * post as LinkedIn shows it, at LinkedIn's own feed width: the person, the
 * whole text (never folded), the image large with New image and Upload image
 * right under it, and LinkedIn's action bar. Beside it a slim rail says why
 * the post exists in short labelled lines that open on a press.
 *
 * Work that takes minutes shows while it runs (JobProgress): writing the
 * draft or new copy, and making the image. Edit turns the text into fields in
 * place and puts Save and Cancel in the toolbar, where nothing scrolls under
 * them. Any change by someone other than the person sends it back for their
 * approval.
 */

import { useState } from "react";
import { ChevronDown, ExternalLink, Globe, Lightbulb, Loader2, MessageSquare, Pencil, Repeat2, Send, ThumbsUp } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { tlImageUrl, useAsked, useTlAction } from "@/hooks/useThoughtLeadership";
import { shortDate } from "@/lib/calendarPosts";
import { firstName, pieceHeadline, pieceStatusLabel, pieceStatusTone, sameText, snapshotOf, type TlPerson, type TlPiece, type TlProof, type TlViewer } from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";
import { JobProgress } from "./JobProgress";
import { OutsideSource } from "./ProofLibrary";
import { PieceActions, PieceImageActions, writingKey } from "./PieceActions";

export interface EditorProps { piece: TlPiece; person: TlPerson; proof: Pick<TlProof, "id" | "url" | "title" | "outside_domain"> | null; viewer: TlViewer; onQueued?: () => void }

/** How long the work usually takes, for the progress bar. */
export const DRAFT_MS = 120_000;
export const IMAGE_MS = 60_000;

/** The image, whole, or where it stands while it is being made. */
export function PieceImage({ piece, alt, className }: { piece: TlPiece; alt: string; className?: string }) {
  if (piece.image_source === "pending") {
    return <JobProgress label="Making the image" usually="Usually about a minute" typicalMs={IMAGE_MS} since={piece.updated_at} className={className} />;
  }
  const url = tlImageUrl(piece.image_path);
  return url ? <img src={url} alt={alt} className={cn("h-auto w-full", className)} /> : null;
}

/**
 * A card's picture: the piece's image whole, in a 16:9 frame (the images'
 * own shape, made 2752x1536) on a dark ground; another shape shows whole
 * too (the images are designed with their headline in them, so nothing is
 * cropped). A piece without an image shows nothing in its place; a spinner
 * band shows only while an image is being made.
 */
export function PieceThumb({ piece, className }: { piece: TlPiece; className?: string }) {
  const url = tlImageUrl(piece.image_path);
  const making = piece.image_source === "pending";
  if (!url) {
    if (!making) return null;
    return (
      <div className={cn("flex aspect-video w-full items-center justify-center gap-2 rounded-[8px] border border-primary/15 bg-primary/5", className)} data-testid="piece-thumb-making">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
        <span className="t-label">Making the image</span>
      </div>
    );
  }
  return (
    <div className={cn("relative aspect-video w-full overflow-hidden rounded-[8px] bg-black", className)}>
      <img src={url} alt="" className="h-full w-full object-contain" data-testid="piece-thumb" />
      {making && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
        </div>
      )}
    </div>
  );
}

/** Text longer than this opens on a press; shorter shows whole at once. */
const ONE_LINE = 70;

/** One labelled line of context: the label, then the text on one line; a press opens the whole of it. */
export function SummaryRow({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > ONE_LINE;
  if (!long) {
    return (
      <div className="min-w-0 space-y-0.5 py-2.5">
        <dt className="t-subhead">{label}</dt>
        <dd className="t-body break-words">{text}</dd>
      </div>
    );
  }
  return (
    <div className="min-w-0 py-2.5">
      <dt className="sr-only">{label}</dt>
      <dd>
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${label}: ${open ? "show less" : "show all"}`}
          onClick={() => setOpen((v) => !v)}
          className="group w-full space-y-0.5 rounded-[8px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="t-subhead flex items-center justify-between gap-2">
            {label}
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
          </span>
          <span className={cn("t-body break-words", open ? "whitespace-pre-wrap" : "line-clamp-1")} data-testid={`summary-${label}`}>{text}</span>
        </button>
      </dd>
    </div>
  );
}

/** Why the piece exists, in short lines: angle, why now, topic, date and the proof it rests on. Nothing is said twice. */
export function PieceContext({ piece, proof }: { piece: TlPiece; proof: EditorProps["proof"] }) {
  const snap = snapshotOf(piece);
  const link = snap?.url ?? proof?.url ?? null;
  const headline = pieceHeadline(piece);
  const angle = piece.angle && !sameText(piece.angle, headline) && !sameText(piece.angle, piece.title) ? piece.angle : null;
  const whyNow = piece.why_now && !sameText(piece.why_now, angle ?? headline) ? piece.why_now : null;
  const fact = (snap?.facts ?? [])[0]?.quote;
  return (
    <section aria-label="Why this piece" className="min-w-0 space-y-4">
      <h3 className="t-subhead">Why this piece</h3>
      <dl className="min-w-0 divide-y divide-[rgba(255,255,255,0.06)]">
        {angle && <SummaryRow label="Angle" text={angle} />}
        {whyNow && <SummaryRow label="Why now" text={whyNow} />}
        {piece.topic && (
          <div className="min-w-0 space-y-1 py-2.5">
            <dt className="t-subhead">Topic</dt>
            <dd><span className="inline-flex max-w-full break-words rounded-[12px] bg-[rgba(255,255,255,0.06)] px-3 py-0.5 t-label !text-white">{piece.topic}</span></dd>
          </div>
        )}
        {piece.planned_for && (
          <div className="min-w-0 space-y-0.5 py-2.5">
            <dt className="t-subhead">Planned for</dt>
            <dd className="t-body">{shortDate(piece.planned_for)}</dd>
          </div>
        )}
      </dl>
      {(snap || proof) && (
        <div className="space-y-2">
          <h3 className="t-subhead flex items-center gap-2">Proof{proof?.outside_domain && <OutsideSource />}</h3>
          <div className="glass-inner space-y-2 p-3">
            {fact && <SummaryRow label="Quote" text={`"${fact}"`} />}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="t-link inline-flex max-w-full items-center gap-1 break-all">
                {snap?.title || proof?.title || link}<ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Save and Cancel at the foot of a form, in view however long the fields grow; drawn on the pop-up glass so text never shows under them. */
export function EditFooter({ onSave, onCancel, busy }: { onSave: () => void; onCancel: () => void; busy: boolean }) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap gap-2 border-t border-[rgba(255,255,255,0.08)] bg-[rgb(10,11,15)] py-3">
      <Button size="sm" onClick={onSave} disabled={busy}>Save</Button>
      <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
    </div>
  );
}

/** LinkedIn's own row under a post, drawn so the preview reads as the real thing. Not buttons. */
function LinkedInBar() {
  const items: Array<[typeof ThumbsUp, string]> = [[ThumbsUp, "Like"], [MessageSquare, "Comment"], [Repeat2, "Repost"], [Send, "Send"]];
  return (
    <div className="grid grid-cols-4 border-t border-[rgba(255,255,255,0.08)] pt-1" aria-hidden>
      {items.map(([Icon, word]) => (
        <span key={word} className="t-label inline-flex items-center justify-center gap-1.5 py-2 font-semibold"><Icon className="h-4 w-4" />{word}</span>
      ))}
    </div>
  );
}

export function PieceEditor({ piece, person, proof, viewer, onQueued }: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [hook, setHook] = useState(piece.hook ?? "");
  const [body, setBody] = useState(piece.body ?? "");
  const { run, busy } = useTlAction();
  const writing = useAsked(writingKey(piece));
  const name = person.full_name || person.linkedin_slug;
  const tags = (piece.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  const idea = piece.status === "idea";
  const underWay = piece.status === "drafting" || writing.waiting;
  const hasImage = !!piece.image_path || piece.image_source === "pending";

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, hook, body }, { done: "Saved" })) setEditing(false);
  };
  const startEdit = () => { setHook(piece.hook ?? ""); setBody(piece.body ?? ""); setEditing(true); };

  return (
    <div className="flex min-w-0 flex-col gap-section" data-testid="piece-workspace">
      <div role="group" aria-label="Piece actions" className="sticky top-0 z-10 -mx-2 -mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 bg-[rgb(10,11,15)] px-2 py-2">
        <StatusBadge tone={pieceStatusTone(underWay && idea ? "drafting" : piece.status)}>{pieceStatusLabel(underWay && idea ? "drafting" : piece.status, firstName(person.full_name))}</StatusBadge>
        <span className="flex-1" />
        {editing ? (
          <>
            <Button size="sm" onClick={() => void save()} disabled={!!busy}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : null}Save</Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)} disabled={!!busy}>Cancel</Button>
          </>
        ) : (
          <PieceActions piece={piece} person={person} viewer={viewer} onQueued={onQueued} writing={writing}>
            {!idea && piece.status !== "drafting" && <Button size="sm" variant="outline" onClick={startEdit}><Pencil aria-hidden />Edit</Button>}
          </PieceActions>
        )}
        {piece.published_url && (
          <a href={piece.published_url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open the post on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden /></a>
        )}
      </div>

      <div className="grid min-w-0 gap-section lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)]">
        <div className="flex min-w-0 justify-center">
          <article className="glass-inner w-full max-w-[555px] min-w-0 overflow-hidden !rounded-[12px] p-0" aria-label={idea ? "Idea" : "LinkedIn preview"}>
            <header className="flex min-w-0 items-start gap-3 px-4 pt-4">
              <Avatar name={name} size="lg" />
              <div className="min-w-0">
                <p className="t-h4 break-words">{name}</p>
                {(person.headline || person.role) && <p className="t-label break-words">{person.headline || person.role}</p>}
                <p className="t-label inline-flex items-center gap-1">{piece.planned_for ? shortDate(piece.planned_for) : "Not dated"}<span aria-hidden>·</span><Globe className="h-3 w-3" aria-hidden /></p>
              </div>
            </header>

            <div className="space-y-3 px-4 py-3">
              {editing ? (
                <div className="space-y-2">
                  <Label htmlFor={`hook-${piece.id}`}>Opening line</Label>
                  <Textarea id={`hook-${piece.id}`} value={hook} onChange={(e) => setHook(e.target.value)} rows={2} maxLength={1000} autoGrow />
                  <Label htmlFor={`body-${piece.id}`}>Body</Label>
                  <Textarea id={`body-${piece.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={10} autoGrow />
                </div>
              ) : underWay ? (
                <>
                  {idea && <p className="t-h3 break-words">{pieceHeadline(piece)}</p>}
                  <JobProgress label={idea ? "Writing the draft" : "Writing new copy"} usually="Usually 1 to 3 minutes" hint="You can close this and come back." typicalMs={DRAFT_MS} since={writing.since ?? piece.updated_at} />
                </>
              ) : idea ? (
                <div className="space-y-3">
                  <p className="t-subhead inline-flex items-center gap-1.5 text-info"><Lightbulb className="h-3.5 w-3.5" aria-hidden />Idea</p>
                  <p className="t-h3 break-words">{pieceHeadline(piece)}</p>
                </div>
              ) : (
                <>
                  {piece.hook && <p className="t-body font-semibold whitespace-pre-wrap break-words">{piece.hook}</p>}
                  {piece.body && <p className="t-body !max-w-none whitespace-pre-wrap break-words" data-testid="post-body">{piece.body}</p>}
                  {tags && <p className="t-label !text-info break-words">{tags}</p>}
                </>
              )}
            </div>

            {hasImage && <PieceImage piece={piece} alt={`Image for ${name}'s post`} className={piece.image_source === "pending" ? "mx-4 mb-3 w-auto" : undefined} />}
            <div className="space-y-3 px-4 py-3">
              <PieceImageActions piece={piece} onQueued={onQueued} />
              {!idea && <LinkedInBar />}
            </div>
          </article>
        </div>
        <aside className="min-w-0 lg:border-l lg:border-[rgba(255,255,255,0.06)] lg:pl-section" aria-label="About this piece">
          <PieceContext piece={piece} proof={proof} />
        </aside>
      </div>
    </div>
  );
}
