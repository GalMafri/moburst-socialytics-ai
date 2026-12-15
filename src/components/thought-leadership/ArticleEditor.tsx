/**
 * An article's editor (spec 7): the title, the SEO title and description,
 * the headings and body and the cover image. Copy article puts the article on
 * the clipboard as formatted text (headings, lists and links survive
 * LinkedIn's editor) with a plain text copy beside it; Download cover saves
 * the image; then the article's live link marks it as posted. The body is
 * always drawn as text, never as markup. Laid out as a post is (2 Dec 2026,
 * "article suggestions are still a wall of text"): one pinned toolbar, then
 * the article as LinkedIn shows one at a reading width (cover or a calm
 * placeholder, title, author, opening, sections under their headings) and the
 * context in the slim rail as short labelled lines. An idea is its short
 * title and the angle on one line that opens on a press.
 */

import { useState } from "react";
import { Copy, Download, ExternalLink, FileText, Lightbulb, Pencil } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { tlImageUrl, useAsked, useTlAction } from "@/hooks/useThoughtLeadership";
import {
  articleHtml, articlePlain, blocksOf, canMarkPosted, coverFileName, firstName, isLinkedInUrl, LINKEDIN_ARTICLE_EDITOR, pieceHeadline, pieceStatusLabel, pieceStatusTone, sameText, sectionsOf,
  type Inline, type Section, type TlPiece,
} from "@/lib/thoughtLeadership";
import { JobProgress } from "./JobProgress";
import { PieceActions, PieceImageActions, writingKey } from "./PieceActions";
import { PieceContext, PieceImage, SummaryRow, type EditorProps } from "./PieceEditor";
import { articleText, useEditSession } from "./editSession";

/** The longest opening the server keeps: a drafted one runs up to this (actions/pieces.ts ARTICLE_OPENING_MAX). QA 2 Dec 2026, T1-01. */
const ARTICLE_OPENING_MAX = 3000;

async function copyArticle(piece: TlPiece) {
  const html = articleHtml(piece);
  const plain = articlePlain(piece);
  const Item = (globalThis as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  if (Item && typeof navigator.clipboard?.write === "function") {
    await navigator.clipboard.write([new Item({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([plain], { type: "text/plain" }) })]);
  } else {
    await navigator.clipboard.writeText(plain);
  }
}

async function downloadCover(url: string, title: string | null) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`the image answered ${res.status}`);
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = coverFileName(title, blob.type);
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Released later: the browser may still be reading it when it asks where to save.
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  } catch (e) {
    console.warn("[thought leadership] cover opened instead of saved:", e);
    window.open(url, "_blank", "noopener");
  }
}

function Text({ parts }: { parts: Inline[] }) {
  return <>{parts.map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="t-link">{p.text}</a> : <span key={i}>{p.text}</span>))}</>;
}

function Body({ text }: { text: string }) {
  return (
    <>
      {blocksOf(text).map((b, i) => (b.kind === "p"
        ? <p key={i} className="t-read"><Text parts={b.parts} /></p>
        : <ul key={i} className="t-read list-disc space-y-1 pl-5">{b.items.map((it, j) => <li key={j}><Text parts={it} /></li>)}</ul>))}
    </>
  );
}

export function ArticleEditor({ piece, person, proof, ownPost = null, viewer, onQueued, onUnsaved }: EditorProps) {
  const [title, setTitle] = useState(piece.title ?? "");
  const [hook, setHook] = useState(piece.hook ?? "");
  const [sections, setSections] = useState<Section[]>(sectionsOf(piece));
  // The version the editor opened on: a Save names it, and the server refuses it once the piece has moved on (QA 8 Dec 2026, A8-02).
  // It follows the piece when only the cover changed, and says so when someone else changed the words (QA 15 Dec 2026, TL1).
  const { editing, base, changedByOthers, begin, end } = useEditSession(piece, articleText, JSON.stringify([title, hook, sections.map((s) => [s.heading, s.body])]), onUnsaved);
  const [live, setLive] = useState("");
  const { run, busy } = useTlAction();
  const cover = tlImageUrl(piece.image_path);
  const saved = sectionsOf(piece);
  const writing = useAsked(writingKey(piece));

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, version_id: base, title, hook, sections }, { done: "Saved" })) end();
  };
  const copy = async () => {
    try {
      await copyArticle(piece);
      toast({ title: "Article copied. Paste it into LinkedIn's editor." });
    } catch (e) {
      console.warn("[thought leadership] article not copied:", e);
      toast({ title: "Not copied yet." });
    }
  };
  const setSection = (i: number, patch: Partial<Section>) => setSections((all) => all.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const idea = piece.status === "idea";
  const underWay = piece.status === "drafting" || writing.waiting;
  const name = person.full_name || person.linkedin_slug;
  const heading = pieceHeadline(piece);
  const summary = piece.angle && !sameText(piece.angle, heading) ? piece.angle : null;
  const ways = !idea && piece.status !== "drafting" && piece.status !== "discarded";

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-[1100px] flex-col gap-section" data-testid="article-workspace">
      <div role="group" aria-label="Piece actions" className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center gap-x-3 gap-y-2 bg-[rgb(10,11,15)] px-2 pb-2 pt-section">
        <StatusBadge tone={pieceStatusTone(underWay && idea ? "drafting" : piece.status)}>{pieceStatusLabel(underWay && idea ? "drafting" : piece.status, firstName(person.full_name))}</StatusBadge>
        <span className="flex-1" />
        {editing ? (
          <>
            <Button size="sm" onClick={() => void save()} disabled={!!busy}>Save</Button>
            <Button size="sm" variant="outline" onClick={end} disabled={!!busy}>Cancel</Button>
          </>
        ) : (
          <PieceActions piece={piece} person={person} viewer={viewer} markPosted={false} onQueued={onQueued} writing={writing}>
            {!idea && piece.status !== "drafting" && <Button size="sm" variant="outline" onClick={() => { setTitle(piece.title ?? ""); setHook(piece.hook ?? ""); setSections(sectionsOf(piece)); begin(); }}><Pencil aria-hidden />Edit</Button>}
          </PieceActions>
        )}
        {/* The ways to post it: not for an idea, a draft being written or an article put aside (owner, 2 Dec 2026). */}
        {ways && !editing && (
          <>
            <Button size="sm" variant="outline" onClick={copy}><Copy aria-hidden />Copy article</Button>
            {cover && <Button size="sm" variant="outline" onClick={() => void downloadCover(cover, piece.title)}><Download aria-hidden />Download cover</Button>}
            <Button asChild size="sm" variant="outline">
              <a href={LINKEDIN_ARTICLE_EDITOR} target="_blank" rel="noopener noreferrer">Open LinkedIn's editor<ExternalLink className="h-3 w-3 ml-1.5" aria-hidden /></a>
            </Button>
          </>
        )}
      </div>

      <div className="grid min-w-0 gap-section lg:grid-cols-[minmax(0,720px)_minmax(280px,1fr)]">
        <div className="flex min-w-0 justify-center lg:justify-start">
          <article className="glass-inner w-full max-w-[720px] min-w-0 overflow-hidden !rounded-[12px] p-0" aria-label="Article">
            {piece.image_source === "pending" ? (
              <PieceImage piece={piece} alt="Article cover" className="m-4 w-auto" />
            ) : cover ? (
              <PieceImage piece={piece} alt="Article cover" />
            ) : (
              <div className="flex aspect-[3/1] w-full items-center justify-center bg-gradient-to-br from-primary/10 via-transparent to-info/10" data-testid="cover-placeholder">
                <FileText className="h-10 w-10 text-muted-foreground" aria-hidden />
              </div>
            )}
            <div className="px-4 pt-3 sm:px-8"><PieceImageActions piece={piece} person={person} onQueued={onQueued} /></div>
            <div className="space-y-5 px-4 py-6 sm:px-8">
              {editing ? (
                <div className="space-y-3">
                  {changedByOthers && <p role="status" className="t-secondary">Someone changed this piece while you were editing, so Save will be refused. Copy what you wrote, press Cancel, then Edit to start from their version.</p>}
                  <Label htmlFor={`title-${piece.id}`}>Title</Label>
                  <Input id={`title-${piece.id}`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
                  <Label htmlFor={`hook-${piece.id}`}>Opening</Label>
                  <Textarea id={`hook-${piece.id}`} value={hook} onChange={(e) => setHook(e.target.value)} rows={3} maxLength={ARTICLE_OPENING_MAX} autoGrow />
                  {sections.map((s, i) => (
                    <div key={i} className="space-y-1">
                      <Input value={s.heading} onChange={(e) => setSection(i, { heading: e.target.value })} aria-label={`Heading ${i + 1}`} maxLength={200} />
                      <Textarea value={s.body} onChange={(e) => setSection(i, { body: e.target.value })} aria-label={`Section ${i + 1}`} rows={6} autoGrow />
                    </div>
                  ))}
                </div>
              ) : underWay ? (
                <>
                  <h2 className="t-h1 break-words">{heading}</h2>
                  <JobProgress label="Writing the article" usually="Usually 2 to 4 minutes" hint="You can close this and come back." typicalMs={3 * 60_000} since={writing.since ?? piece.updated_at} />
                </>
              ) : idea ? (
                <>
                  <p className="t-subhead inline-flex items-center gap-1.5 text-info"><Lightbulb className="h-3.5 w-3.5" aria-hidden />Article idea</p>
                  <h2 className="t-h1 break-words">{heading}</h2>
                  {summary && <SummaryRow label="The angle" text={summary} />}
                </>
              ) : (
                <>
                  <h2 className="t-h1 break-words">{piece.title || piece.angle || "Untitled article"}</h2>
                  <div className="flex items-center gap-3">
                    <Avatar name={name} src={tlImageUrl(person.photo_path)} size="sm" />
                    <div className="min-w-0">
                      <p className="t-h4 break-words">{name}</p>
                      {(person.headline || person.role) && <p className="t-label line-clamp-1 break-words">{person.headline || person.role}</p>}
                    </div>
                  </div>
                  {piece.hook && <div className="space-y-4 border-t border-[rgba(255,255,255,0.06)] pt-5"><Body text={piece.hook} /></div>}
                  {saved.map((s, i) => (
                    <section key={i} className="space-y-3">
                      <h3 className="t-h2">{s.heading}</h3>
                      <Body text={s.body} />
                    </section>
                  ))}
                </>
              )}
            </div>
          </article>
        </div>
        <aside className="min-w-0 space-y-section lg:border-l lg:border-[rgba(255,255,255,0.06)] lg:pl-section" aria-label="About this piece">
          {canMarkPosted(piece, person, viewer) && (
            <div className="space-y-1">
              <Label htmlFor={`live-${piece.id}`}>The article's link once it is live</Label>
              <div className="flex flex-wrap gap-2">
                <Input id={`live-${piece.id}`} className="min-w-0 flex-1" value={live} onChange={(e) => setLive(e.target.value)} placeholder="https://www.linkedin.com/pulse/..." />
                <Button size="sm" disabled={!!busy || !isLinkedInUrl(live)} why={!isLinkedInUrl(live) ? "Paste the article's LinkedIn link first." : null} onClick={async () => { if (await run("piece.mark_posted", { piece_id: piece.id, url: live.trim() }, { done: "Marked as posted" })) setLive(""); }}>Save the link</Button>
              </div>
            </div>
          )}
          {piece.published_url && (
            <a href={piece.published_url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open the article on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden /></a>
          )}
          <PieceContext piece={piece} proof={proof} ownPost={ownPost} who={firstName(person.full_name)} angleShown={idea && !!summary} />
          {(piece.seo_title || piece.seo_description) && (
            <dl className="divide-y divide-[rgba(255,255,255,0.06)]">
              {piece.seo_title && <SummaryRow label="Search title" text={piece.seo_title} />}
              {piece.seo_description && <SummaryRow label="Search description" text={piece.seo_description} />}
            </dl>
          )}
        </aside>
      </div>
    </div>
  );
}
