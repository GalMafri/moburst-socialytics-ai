/**
 * A post's editor (spec 7, piece editor): a LinkedIn-style preview of the
 * hook, body and image beside the angle, the proof it rests on and its
 * topic, with the actions under them. Edit saves a new version; any change
 * by someone other than the person sends it back for their approval.
 */

import { useState } from "react";
import { ExternalLink, Loader2, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { tlImageUrl, useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, pieceStatusLabel, snapshotOf, type TlPerson, type TlPiece, type TlProof, type TlViewer } from "@/lib/thoughtLeadership";
import { OutsideSource } from "./ProofLibrary";
import { PieceActions } from "./PieceActions";

export interface EditorProps { piece: TlPiece; person: TlPerson; proof: Pick<TlProof, "id" | "url" | "title" | "outside_domain"> | null; viewer: TlViewer; onQueued?: () => void }

/** The image, or where it stands while it is being made. */
export function PieceImage({ piece, alt }: { piece: TlPiece; alt: string }) {
  if (piece.image_source === "pending") return <p className="t-secondary glass-inner p-inner">Making the image</p>;
  const url = tlImageUrl(piece.image_path);
  return url ? <img src={url} alt={alt} className="w-full rounded-[8px] object-cover" /> : null;
}

/** The angle, the proof the piece rests on, and its topic. */
export function PieceContext({ piece, proof }: { piece: TlPiece; proof: EditorProps["proof"] }) {
  const snap = snapshotOf(piece);
  const link = snap?.url ?? proof?.url ?? null;
  return (
    <dl className="space-y-3">
      {piece.angle && <div><dt className="t-label">Angle</dt><dd className="t-body">{piece.angle}</dd></div>}
      {(snap || proof) && (
        <div>
          <dt className="t-label flex items-center gap-2">Proof{proof?.outside_domain && <OutsideSource />}</dt>
          <dd className="space-y-1">
            {(snap?.facts ?? []).slice(0, 3).map((f) => <p key={f.quote} className="t-body">"{f.quote}"</p>)}
            {link && (
              <a href={link} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1 break-all">
                {snap?.title || proof?.title || link}<ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            )}
          </dd>
        </div>
      )}
      {piece.topic && <div><dt className="t-label">Topic</dt><dd className="t-body">{piece.topic}</dd></div>}
      {piece.why_now && <div><dt className="t-label">Why now</dt><dd className="t-body">{piece.why_now}</dd></div>}
    </dl>
  );
}

export function PieceEditor({ piece, person, proof, viewer, onQueued }: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [hook, setHook] = useState(piece.hook ?? "");
  const [body, setBody] = useState(piece.body ?? "");
  const { run, busy } = useTlAction();
  const name = person.full_name || person.linkedin_slug;
  const tags = (piece.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, hook, body })) setEditing(false);
  };
  const startEdit = () => { setHook(piece.hook ?? ""); setBody(piece.body ?? ""); setEditing(true); };

  return (
    <div className="grid gap-section lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <article className="glass-inner space-y-3 p-inner" aria-label="LinkedIn preview">
        <div>
          <p className="t-h4">{name}</p>
          {(person.headline || person.role) && <p className="t-label">{person.headline || person.role}</p>}
        </div>
        {piece.status === "drafting" ? (
          <p className="t-secondary inline-flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Writing the draft</p>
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
          <>
            {piece.hook && <p className="t-body font-medium whitespace-pre-wrap">{piece.hook}</p>}
            {piece.body && <p className="t-body whitespace-pre-wrap">{piece.body}</p>}
            {tags && <p className="t-secondary">{tags}</p>}
            {!piece.hook && !piece.body && <p className="t-secondary">{piece.angle || "No copy yet."}</p>}
          </>
        )}
        <PieceImage piece={piece} alt={`Image for ${name}'s post`} />
      </article>
      <div className="space-y-section">
        <Badge variant="secondary">{pieceStatusLabel(piece.status, firstName(person.full_name))}</Badge>
        <PieceContext piece={piece} proof={proof} />
        <PieceActions piece={piece} person={person} viewer={viewer} onQueued={onQueued}>
          {!editing && <Button size="sm" variant="outline" onClick={startEdit}><Pencil className="h-3.5 w-3.5 mr-1.5" aria-hidden />Edit</Button>}
        </PieceActions>
        {piece.published_url && (
          <a href={piece.published_url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open the post on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden /></a>
        )}
      </div>
    </div>
  );
}
