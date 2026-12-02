/**
 * A post's editor (spec 7, piece editor). The piece's state and its actions
 * run in one row across the panel; below it a LinkedIn-style preview with the
 * person, the image and its own actions (New image, Upload image), and the
 * hook and body (folded after a few lines), beside the angle, why now, topic
 * and proof, every one shown in full. An idea has no copy to preview yet, so
 * its details take the panel's width. Edit saves a new version; Save and
 * Cancel stay in view at the foot of the panel while the fields grow with
 * their text. Any change by someone other than the person sends it back for
 * their approval.
 */

import { useState } from "react";
import { ExternalLink, Loader2, Pencil } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { tlImageUrl, useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, pieceStatusLabel, pieceStatusTone, snapshotOf, type TlPerson, type TlPiece, type TlProof, type TlViewer } from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";
import { OutsideSource } from "./ProofLibrary";
import { PieceActions, PieceImageActions } from "./PieceActions";

export interface EditorProps { piece: TlPiece; person: TlPerson; proof: Pick<TlProof, "id" | "url" | "title" | "outside_domain"> | null; viewer: TlViewer; onQueued?: () => void }

/** The image, whole, or where it stands while it is being made. */
export function PieceImage({ piece, alt, className }: { piece: TlPiece; alt: string; className?: string }) {
  if (piece.image_source === "pending") {
    return <p className={cn("t-secondary glass-inner p-inner flex w-full items-center gap-2", className)}><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Making the image</p>;
  }
  const url = tlImageUrl(piece.image_path);
  return url ? <img src={url} alt={alt} className={cn("h-auto w-full rounded-[8px]", className)} /> : null;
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
      <div className={cn("flex h-12 w-full items-center justify-center rounded-[8px] border border-primary/15 bg-primary/5", className)} data-testid="piece-thumb-making">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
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

/** One piece of context, the whole of it, wrapped. */
function Detail({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <dt className="t-label">{label}</dt>
      <dd className="t-body break-words">{text}</dd>
    </div>
  );
}

/** The angle, why now, the topic and the proof the piece rests on. */
export function PieceContext({ piece, proof }: { piece: TlPiece; proof: EditorProps["proof"] }) {
  const snap = snapshotOf(piece);
  const link = snap?.url ?? proof?.url ?? null;
  return (
    <dl className="min-w-0 space-y-4">
      {piece.angle && <Detail label="Angle" text={piece.angle} />}
      {piece.why_now && <Detail label="Why now" text={piece.why_now} />}
      {piece.topic && (
        <div className="min-w-0">
          <dt className="t-label">Topic</dt>
          <dd className="pt-1"><span className="inline-flex max-w-full break-words rounded-[12px] bg-[rgba(255,255,255,0.06)] px-3 py-0.5 t-label !text-white">{piece.topic}</span></dd>
        </div>
      )}
      {(snap || proof) && (
        <div>
          <dt className="t-label flex items-center gap-2">Proof{proof?.outside_domain && <OutsideSource />}</dt>
          <dd className="glass-inner mt-1 space-y-2 p-inner">
            {(snap?.facts ?? []).slice(0, 3).map((f) => <p key={f.quote} className="t-body border-l-2 border-primary/50 pl-3">"{f.quote}"</p>)}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1 break-all">
                {snap?.title || proof?.title || link}<ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            )}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Save and Cancel at the foot of the panel, in view however long the fields grow. */
export function EditFooter({ onSave, onCancel, busy }: { onSave: () => void; onCancel: () => void; busy: boolean }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-inner -mb-inner flex flex-wrap gap-2 border-t border-[rgba(255,255,255,0.08)] bg-[rgba(10,11,15,0.94)] px-inner py-3 [backdrop-filter:blur(60px)_saturate(1.4)]">
      <Button size="sm" onClick={onSave} disabled={busy}>Save</Button>
      <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
    </div>
  );
}

/** A body longer than this folds after six lines, with Show more. */
const LONG_BODY = 320;

export function PieceEditor({ piece, person, proof, viewer, onQueued }: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hook, setHook] = useState(piece.hook ?? "");
  const [body, setBody] = useState(piece.body ?? "");
  const { run, busy } = useTlAction();
  const name = person.full_name || person.linkedin_slug;
  const tags = (piece.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  const long = (piece.body ?? "").length > LONG_BODY || (piece.body ?? "").split("\n").length > 6;
  const bodyId = `body-text-${piece.id}`;
  // An idea has no copy to preview: its details and its image take the panel.
  const preview = editing || piece.status === "drafting" || !!piece.hook || !!piece.body;

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, hook, body })) setEditing(false);
  };
  const startEdit = () => { setHook(piece.hook ?? ""); setBody(piece.body ?? ""); setEditing(true); };

  return (
    <div className="space-y-section">
      <div role="group" aria-label="Piece actions" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StatusBadge tone={pieceStatusTone(piece.status)}>{pieceStatusLabel(piece.status, firstName(person.full_name))}</StatusBadge>
        <PieceActions piece={piece} person={person} viewer={viewer} onQueued={onQueued}>
          {!editing && <Button size="sm" variant="outline" onClick={startEdit}><Pencil aria-hidden />Edit</Button>}
        </PieceActions>
        {piece.published_url && (
          <a href={piece.published_url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open the post on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden /></a>
        )}
      </div>

      {preview ? (
        <div className="grid gap-section lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <article className="glass-inner min-w-0 space-y-4 p-inner" aria-label="LinkedIn preview">
            <div className="flex min-w-0 items-start gap-3">
              <Avatar name={name} />
              <div className="min-w-0">
                <p className="t-h4 break-words">{name}</p>
                {(person.headline || person.role) && <p className="t-label break-words">{person.headline || person.role}</p>}
              </div>
            </div>
            <PieceImage piece={piece} alt={`Image for ${name}'s post`} />
            <PieceImageActions piece={piece} onQueued={onQueued} />
            {piece.status === "drafting" ? (
              <p className="t-secondary inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Writing the draft</p>
            ) : editing ? (
              <div className="space-y-2">
                <Label htmlFor={`hook-${piece.id}`}>Opening line</Label>
                <Textarea id={`hook-${piece.id}`} value={hook} onChange={(e) => setHook(e.target.value)} rows={2} maxLength={1000} autoGrow />
                <Label htmlFor={`body-${piece.id}`}>Body</Label>
                <Textarea id={`body-${piece.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={10} autoGrow />
                <EditFooter onSave={() => void save()} onCancel={() => setEditing(false)} busy={!!busy} />
              </div>
            ) : (
              <div className="space-y-3">
                {piece.hook && <p className="t-body font-medium whitespace-pre-wrap break-words">{piece.hook}</p>}
                {piece.body && (
                  <div className="space-y-1">
                    <p id={bodyId} className={cn("t-body whitespace-pre-wrap break-words", long && !expanded && "line-clamp-6")}>{piece.body}</p>
                    {long && (
                      <Button type="button" variant="link" size="sm" className="h-auto px-0 py-1" aria-controls={bodyId} aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                        {expanded ? "Show less" : "Show more"}
                      </Button>
                    )}
                  </div>
                )}
                {tags && <p className="t-label !text-info break-words">{tags}</p>}
              </div>
            )}
          </article>
          <PieceContext piece={piece} proof={proof} />
        </div>
      ) : piece.status === "idea" || piece.image_path || piece.image_source === "pending" ? (
        <div className="grid gap-section lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <PieceContext piece={piece} proof={proof} />
          <div className="min-w-0 space-y-3">
            <p className="t-label">Image</p>
            <PieceImage piece={piece} alt={`Image for ${name}'s post`} />
            <PieceImageActions piece={piece} onQueued={onQueued} />
          </div>
        </div>
      ) : (
        <PieceContext piece={piece} proof={proof} />
      )}
    </div>
  );
}
