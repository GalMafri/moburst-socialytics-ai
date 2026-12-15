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
import { BadgeCheck, CalendarDays, Clock, ExternalLink, Globe, Hash, Lightbulb, Loader2, MessageSquare, Pencil, Repeat2, Send, Target, ThumbsUp, type LucideIcon } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { tlImageUrl, useAsked, useTlAction } from "@/hooks/useThoughtLeadership";
import { shortDate } from "@/lib/calendarPosts";
import { firstName, ideaAngle, pieceHeadline, pieceStatusLabel, pieceStatusTone, postOpening, proofFactUsed, sameText, sectionsOf, snapshotOf, type TlOwnPost, type TlPerson, type TlPiece, type TlProof, type TlViewer } from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";
import { JobProgress } from "./JobProgress";
import { OutsideSource } from "./ProofLibrary";
import { PieceActions, PieceImageActions, writingKey } from "./PieceActions";
import { postText, useEditSession } from "./editSession";

export interface EditorProps { piece: TlPiece; person: TlPerson; proof: Pick<TlProof, "id" | "url" | "title" | "outside_domain"> | null; ownPost?: TlOwnPost | null; viewer: TlViewer; onQueued?: () => void; onUnsaved?: (unsaved: boolean) => void }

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

/** One labelled line of context, shown whole (2 Dec 2026, owner: lines cut off). */
export function SummaryRow({ label, text }: { label: string; text: string }) {
  return (
    <div className="min-w-0 space-y-0.5 py-2.5">
      <dt className="t-subhead">{label}</dt>
      <dd className="t-body whitespace-pre-wrap break-words" data-testid={`summary-${label}`}>{text}</dd>
    </div>
  );
}

/** The source link's words: its title, or the site's name when the title only repeats the line above it. */
function linkLabel(title: string | null, url: string, shown: string | null): string {
  if (title && !sameText(title, shown)) return title;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return title || url; }
}

/** Longest quote shown in the rail; a longer one is summed up by its claim. */
const QUOTE_MAX = 240;

/** One fact about the piece as a tile: an icon, a short name, what it says, and anything that goes with it. */
function ContextTile({ icon: Icon, label, extra, accent = false, children }: { icon: LucideIcon; label: string; extra?: React.ReactNode; accent?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("glass-inner min-w-0 space-y-2 p-3", accent && "border-[rgba(185,224,69,0.35)]")} role="group" aria-label={label}>
      <p className="t-subhead flex items-center gap-2">
        <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px]", accent ? "bg-primary/15 text-primary" : "bg-[rgba(255,255,255,0.06)] text-muted-foreground")}><Icon className="h-3.5 w-3.5" aria-hidden /></span>
        {label}{extra}
      </p>
      {children}
    </div>
  );
}

/**
 * Why the piece exists, as tiles (6 Dec 2026, owner: "a wall of text"): the topic and the date as chips, then the
 * angle (accented), why now, the proof and the person's own post it builds on, each a small tile with an icon.
 * Every line is shown whole; nothing is said twice.
 */
export function PieceContext({ piece, proof, ownPost = null, who, angleShown = false }: { piece: TlPiece; proof: EditorProps["proof"]; ownPost?: TlOwnPost | null; who: string; angleShown?: boolean }) {
  const snap = snapshotOf(piece);
  const link = snap?.url ?? proof?.url ?? null;
  const headline = pieceHeadline(piece);
  const angle = !angleShown && piece.angle && !sameText(piece.angle, headline) && !sameText(piece.angle, piece.title) ? piece.angle : null;
  const whyNow = piece.why_now && !sameText(piece.why_now, angle ?? headline) ? piece.why_now : null;
  // The proof in one or two lines: the fact the piece states, its quote when short, else what it shows (a quote can be a
  // whole post, 2 Dec 2026). With none stated, the page's name alone (TL01, 8 Dec 2026).
  const used = proofFactUsed(snap?.facts ?? [], [piece.angle, piece.title, piece.hook, piece.body, ...sectionsOf(piece).map((x) => x.body)]);
  const quoted = !!(used?.quote && used.quote.length <= QUOTE_MAX);
  const fact = quoted ? `"${used!.quote}"` : used?.claim || null;
  // A piece built on the person's own post names that post: when, how it opens, and where it is.
  const own = piece.proof_kind === "own_post" && ownPost ? ownPost : null;
  const opening = own ? postOpening(own.text) : "";
  const ownLabel = own ? (own.published_at ? `${who}'s post, ${shortDate(own.published_at.slice(0, 10))}` : `${who}'s post`) : "";
  const chip = "inline-flex max-w-full items-center gap-1.5 break-words rounded-full border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.05)] px-2.5 py-1 t-label !text-white";
  return (
    <section aria-label="Why this piece" className="min-w-0 space-y-3">
      <h3 className="t-subhead">Why this piece</h3>
      {(piece.topic || piece.planned_for) && (
        <div className="flex flex-wrap gap-1.5">
          {piece.topic && <span className={chip} title="Topic"><Hash className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden /><span className="sr-only">Topic: </span><span>{piece.topic}</span></span>}
          {piece.planned_for && <span className={chip} title="Planned for"><CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden /><span className="sr-only">Planned for </span>{shortDate(piece.planned_for)}</span>}
        </div>
      )}
      {angle && (
        <ContextTile icon={Target} label="Angle" accent>
          <p className="t-body break-words !text-white" data-testid="summary-Angle">{angle}</p>
        </ContextTile>
      )}
      {whyNow && (
        <ContextTile icon={Clock} label="Why now">
          <p className="t-body break-words" data-testid="summary-Why now">{whyNow}</p>
        </ContextTile>
      )}
      {(snap || proof) && (
        <ContextTile icon={BadgeCheck} label="Proof" extra={proof?.outside_domain ? <OutsideSource /> : undefined}>
          {fact && <p className={cn("t-body break-words", quoted && "border-l-2 border-primary/60 pl-3 italic")} data-testid="summary-What it shows">{fact}</p>}
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer" className="t-link inline-flex max-w-full items-center gap-1 break-words">
              {linkLabel(snap?.title || proof?.title || null, link, fact)}<ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            </a>
          )}
        </ContextTile>
      )}
      {own && (opening || own.url) && (
        <ContextTile icon={Repeat2} label="Builds on">
          <p className="t-label">{ownLabel}</p>
          {opening && <p className="t-body break-words border-l-2 border-[rgba(255,255,255,0.12)] pl-3 italic" data-testid={`summary-${ownLabel}`}>{opening}</p>}
          {own.url && (
            <a href={own.url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex max-w-full items-center gap-1 break-words">
              See the post<ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            </a>
          )}
        </ContextTile>
      )}
    </section>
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

export function PieceEditor({ piece, person, proof, ownPost = null, viewer, onQueued, onUnsaved }: EditorProps) {
  const [hook, setHook] = useState(piece.hook ?? "");
  const [body, setBody] = useState(piece.body ?? "");
  // The version the editor opened on: a Save names it, and the server refuses it once the piece has moved on (QA 8 Dec 2026, A8-02).
  // It follows the piece when only the image changed, and says so when someone else changed the words (QA 15 Dec 2026, TL1).
  const { editing, base, changedByOthers, begin, end } = useEditSession(piece, postText, JSON.stringify([hook, body]), onUnsaved);
  const { run, busy } = useTlAction();
  const writing = useAsked(writingKey(piece));
  const name = person.full_name || person.linkedin_slug;
  const tags = (piece.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  const idea = piece.status === "idea";
  const underWay = piece.status === "drafting" || writing.waiting;
  const hasImage = !!piece.image_path || piece.image_source === "pending";

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, version_id: base, hook, body }, { done: "Saved" })) end();
  };
  const startEdit = () => { setHook(piece.hook ?? ""); setBody(piece.body ?? ""); begin(); };

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[960px] flex-col gap-section" data-testid="piece-workspace">
      <div role="group" aria-label="Piece actions" className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center gap-x-3 gap-y-2 bg-[rgb(10,11,15)] px-2 pb-2 pt-section">
        <StatusBadge tone={pieceStatusTone(underWay && idea ? "drafting" : piece.status)}>{pieceStatusLabel(underWay && idea ? "drafting" : piece.status, firstName(person.full_name))}</StatusBadge>
        <span className="flex-1" />
        {editing ? (
          <>
            <Button size="sm" onClick={() => void save()} disabled={!!busy}>{busy ? <Loader2 className="animate-spin" aria-hidden /> : null}Save</Button>
            <Button size="sm" variant="outline" onClick={end} disabled={!!busy}>Cancel</Button>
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

      <div className="grid min-w-0 gap-section lg:grid-cols-[minmax(0,555px)_minmax(280px,1fr)]">
        <div className="flex min-w-0 justify-center lg:justify-start">
          <article className="glass-inner w-full max-w-[555px] min-w-0 overflow-hidden !rounded-[12px] p-0" aria-label={idea ? "Idea" : "LinkedIn preview"}>
            <header className="flex min-w-0 items-start gap-3 px-4 pt-4">
              <Avatar name={name} src={tlImageUrl(person.photo_path)} size="lg" />
              <div className="min-w-0">
                <p className="t-h4 break-words">{name}</p>
                {(person.headline || person.role) && <p className="t-label break-words">{person.headline || person.role}</p>}
                <p className="t-label inline-flex items-center gap-1">{piece.planned_for ? shortDate(piece.planned_for) : "Not dated"}<span aria-hidden>·</span><Globe className="h-3 w-3" aria-hidden /></p>
              </div>
            </header>

            <div className="space-y-3 px-4 py-3">
              {editing ? (
                <div className="space-y-2">
                  {changedByOthers && <p role="status" className="t-secondary">Someone changed this piece while you were editing, so Save will be refused. Copy what you wrote, press Cancel, then Edit to start from their version.</p>}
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
                  {ideaAngle(piece) && <p className="t-body !max-w-none break-words" data-testid="idea-angle">{ideaAngle(piece)}</p>}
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
              <PieceImageActions piece={piece} person={person} onQueued={onQueued} />
              {!idea && <LinkedInBar />}
            </div>
          </article>
        </div>
        <aside className="min-w-0 lg:border-l lg:border-[rgba(255,255,255,0.06)] lg:pl-section" aria-label="About this piece">
          <PieceContext piece={piece} proof={proof} ownPost={ownPost} who={firstName(person.full_name)} angleShown={idea && !!ideaAngle(piece)} />
        </aside>
      </div>
    </div>
  );
}
