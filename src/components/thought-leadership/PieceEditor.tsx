/**
 * A post's editor (spec 7, piece editor): a LinkedIn-style preview with the
 * person, the image and the hook and body (folded after a few lines), beside
 * the piece's state, its actions and the angle, proof, topic and why now.
 * Edit saves a new version; any change by someone other than the person sends
 * it back for their approval.
 */

import { useState } from "react";
import { ExternalLink, FileText, ImageIcon, Loader2, Pencil } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import { tlImageUrl, useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, pieceStatusLabel, pieceStatusTone, snapshotOf, type TlPerson, type TlPiece, type TlProof, type TlViewer } from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";
import { OutsideSource } from "./ProofLibrary";
import { PieceActions } from "./PieceActions";

export interface EditorProps { piece: TlPiece; person: TlPerson; proof: Pick<TlProof, "id" | "url" | "title" | "outside_domain"> | null; viewer: TlViewer; onQueued?: () => void }

/** The image, or where it stands while it is being made. */
export function PieceImage({ piece, alt, className }: { piece: TlPiece; alt: string; className?: string }) {
  if (piece.image_source === "pending") {
    return <p className={cn("t-secondary glass-inner p-inner flex w-full items-center gap-2", className)}><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Making the image</p>;
  }
  const url = tlImageUrl(piece.image_path);
  return url ? <img src={url} alt={alt} className={cn("w-full rounded-[8px] object-cover", className)} /> : null;
}

/**
 * A card's picture: the piece's image in a fixed-height frame, or, without
 * one, a short lime-on-dark band with the piece's kind. A spinner shows only
 * while an image is being made.
 */
export function PieceThumb({ piece, className }: { piece: TlPiece; className?: string }) {
  const url = tlImageUrl(piece.image_path);
  const Icon = piece.kind === "article" ? FileText : ImageIcon;
  const making = piece.image_source === "pending";
  if (!url) {
    return (
      <div
        className={cn("relative flex h-24 w-full items-center justify-center overflow-hidden rounded-[8px] border border-primary/15 bg-[linear-gradient(135deg,rgba(185,224,69,0.16)_0%,rgba(185,224,69,0.04)_45%,rgba(11,12,16,0.55)_100%)]", className)}
        data-testid="piece-thumb-empty"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 ring-1 ring-inset ring-primary/25">
          {making ? <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden /> : <Icon className="h-5 w-5 text-primary/80" aria-hidden />}
        </span>
      </div>
    );
  }
  return (
    <div className={cn("relative h-40 w-full overflow-hidden rounded-[8px] bg-black", className)}>
      <img src={url} alt="" className="h-full w-full object-cover" data-testid="piece-thumb" />
      {making && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />
        </div>
      )}
    </div>
  );
}

/** One line of context, the whole of it on hover or focus. */
function OneLine({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0">
      <dt className="t-label">{label}</dt>
      <Hint text={text}>
        <dd className="t-body truncate" tabIndex={0}>{text}</dd>
      </Hint>
    </div>
  );
}

/** The angle, why now, the topic and the proof the piece rests on. */
export function PieceContext({ piece, proof }: { piece: TlPiece; proof: EditorProps["proof"] }) {
  const snap = snapshotOf(piece);
  const link = snap?.url ?? proof?.url ?? null;
  return (
    <dl className="space-y-4">
      {piece.angle && <OneLine label="Angle" text={piece.angle} />}
      {piece.why_now && <OneLine label="Why now" text={piece.why_now} />}
      {piece.topic && (
        <div className="min-w-0">
          <dt className="t-label">Topic</dt>
          <dd className="pt-1"><span className="inline-flex max-w-full rounded-full bg-[rgba(255,255,255,0.06)] px-3 py-0.5 t-label !text-white"><span className="truncate">{piece.topic}</span></span></dd>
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

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, hook, body })) setEditing(false);
  };
  const startEdit = () => { setHook(piece.hook ?? ""); setBody(piece.body ?? ""); setEditing(true); };

  return (
    <div className="grid gap-section lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <article className="glass-inner space-y-4 p-inner" aria-label="LinkedIn preview">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={name} />
          <div className="min-w-0">
            <p className="t-h4 truncate">{name}</p>
            {(person.headline || person.role) && <p className="t-label truncate">{person.headline || person.role}</p>}
          </div>
        </div>
        <PieceImage piece={piece} alt={`Image for ${name}'s post`} />
        {piece.status === "drafting" ? (
          <p className="t-secondary inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Writing the draft</p>
        ) : editing ? (
          <div className="space-y-2">
            <Label htmlFor={`hook-${piece.id}`}>Opening line</Label>
            <Textarea id={`hook-${piece.id}`} value={hook} onChange={(e) => setHook(e.target.value)} rows={2} maxLength={1000} />
            <Label htmlFor={`body-${piece.id}`}>Body</Label>
            <Textarea id={`body-${piece.id}`} value={body} onChange={(e) => setBody(e.target.value)} rows={10} />
            <div className="flex gap-2">
              <Button size="sm" onClick={save} disabled={!!busy}>Save</Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(false)} disabled={!!busy}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {piece.hook && <p className="t-body font-medium whitespace-pre-wrap">{piece.hook}</p>}
            {piece.body && (
              <div className="space-y-1">
                <p className={cn("t-body whitespace-pre-wrap", long && !expanded && "line-clamp-6")}>{piece.body}</p>
                {long && (
                  <button type="button" className="t-link" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                    {expanded ? "Show less" : "Show more"}
                  </button>
                )}
              </div>
            )}
            {tags && <p className="t-label !text-info">{tags}</p>}
            {!piece.hook && !piece.body && <p className="t-secondary">{piece.angle || "No copy yet."}</p>}
          </div>
        )}
      </article>
      <div className="min-w-0 space-y-section">
        <StatusBadge tone={pieceStatusTone(piece.status)}>{pieceStatusLabel(piece.status, firstName(person.full_name))}</StatusBadge>
        <PieceActions piece={piece} person={person} viewer={viewer} onQueued={onQueued}>
          {!editing && <Button size="sm" variant="outline" onClick={startEdit}><Pencil aria-hidden />Edit</Button>}
        </PieceActions>
        {piece.published_url && (
          <a href={piece.published_url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open the post on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden /></a>
        )}
        <PieceContext piece={piece} proof={proof} />
      </div>
    </div>
  );
}
