/**
 * An article's editor (spec 7): the title, the SEO title and description,
 * the headings and body and the cover image. Copy article puts the article on
 * the clipboard as formatted text (headings, lists and links survive
 * LinkedIn's editor) with a plain text copy beside it; Download cover saves
 * the image; then the article's live link marks it as posted. The body is
 * always drawn as text, never as markup. Laid out as a post is: the state and
 * every action in one row across the panel, the cover with its own actions
 * (New image, Upload image), and Save and Cancel in view while editing.
 */

import { useState } from "react";
import { Copy, Download, ExternalLink, Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { tlImageUrl, useTlAction } from "@/hooks/useThoughtLeadership";
import {
  articleHtml, articlePlain, blocksOf, canMarkPosted, coverFileName, firstName, isLinkedInUrl, LINKEDIN_ARTICLE_EDITOR, pieceStatusLabel, pieceStatusTone, sectionsOf,
  type Inline, type Section, type TlPiece,
} from "@/lib/thoughtLeadership";
import { PieceActions, PieceImageActions } from "./PieceActions";
import { EditFooter, PieceContext, PieceImage, type EditorProps } from "./PieceEditor";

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
        ? <p key={i} className="t-body"><Text parts={b.parts} /></p>
        : <ul key={i} className="t-body list-disc pl-5">{b.items.map((it, j) => <li key={j}><Text parts={it} /></li>)}</ul>))}
    </>
  );
}

export function ArticleEditor({ piece, person, proof, viewer, onQueued }: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(piece.title ?? "");
  const [hook, setHook] = useState(piece.hook ?? "");
  const [sections, setSections] = useState<Section[]>(sectionsOf(piece));
  const [live, setLive] = useState("");
  const { run, busy } = useTlAction();
  const cover = tlImageUrl(piece.image_path);
  const saved = sectionsOf(piece);

  const save = async () => {
    if (await run("piece.edit", { piece_id: piece.id, title, hook, sections })) setEditing(false);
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

  return (
    <div className="space-y-section">
      <div role="group" aria-label="Piece actions" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StatusBadge tone={pieceStatusTone(piece.status)}>{pieceStatusLabel(piece.status, firstName(person.full_name))}</StatusBadge>
        <PieceActions piece={piece} person={person} viewer={viewer} markPosted={false} onQueued={onQueued}>
          {!editing && <Button size="sm" variant="outline" onClick={() => { setTitle(piece.title ?? ""); setHook(piece.hook ?? ""); setSections(sectionsOf(piece)); setEditing(true); }}><Pencil className="h-3.5 w-3.5 mr-1.5" aria-hidden />Edit</Button>}
        </PieceActions>
        {/* The ways to post it: not for an idea, a draft being written or an article put aside (owner, 2 Dec 2026). */}
        {piece.status !== "idea" && piece.status !== "drafting" && piece.status !== "discarded" && (
          <>
            <Button size="sm" variant="outline" onClick={copy}><Copy className="h-3.5 w-3.5 mr-1.5" aria-hidden />Copy article</Button>
            {cover && <Button size="sm" variant="outline" onClick={() => void downloadCover(cover, piece.title)}><Download className="h-3.5 w-3.5 mr-1.5" aria-hidden />Download cover</Button>}
            <Button asChild size="sm" variant="outline">
              <a href={LINKEDIN_ARTICLE_EDITOR} target="_blank" rel="noopener noreferrer">Open LinkedIn's editor<ExternalLink className="h-3 w-3 ml-1.5" aria-hidden /></a>
            </Button>
          </>
        )}
      </div>
      <div className="grid gap-section lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <article className="glass-inner min-w-0 space-y-4 p-inner" aria-label="Article">
          <PieceImage piece={piece} alt="Article cover" />
          <PieceImageActions piece={piece} onQueued={onQueued} />
          {editing ? (
            <div className="space-y-3">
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
              <EditFooter onSave={() => void save()} onCancel={() => setEditing(false)} busy={!!busy} />
            </div>
          ) : piece.status === "drafting" ? (
            <p className="t-secondary inline-flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Writing the draft</p>
          ) : (
            <>
              <h2 className="t-h2 break-words">{piece.title || piece.angle || "Untitled article"}</h2>
              {(piece.seo_title || piece.seo_description) && (
                <dl className="space-y-1">
                  {piece.seo_title && <div><dt className="t-label">Search title</dt><dd className="t-body">{piece.seo_title}</dd></div>}
                  {piece.seo_description && <div><dt className="t-label">Search description</dt><dd className="t-body">{piece.seo_description}</dd></div>}
                </dl>
              )}
              {piece.hook && <Body text={piece.hook} />}
              {saved.map((s, i) => (
                <section key={i} className="space-y-2">
                  <h3 className="t-h4">{s.heading}</h3>
                  <Body text={s.body} />
                </section>
              ))}
            </>
          )}
        </article>
        <div className="min-w-0 space-y-section">
          {canMarkPosted(piece, person, viewer) && (
            <div className="space-y-1">
              <Label htmlFor={`live-${piece.id}`}>The article's link once it is live</Label>
              <div className="flex flex-wrap gap-2">
                <Input id={`live-${piece.id}`} className="min-w-0 flex-1" value={live} onChange={(e) => setLive(e.target.value)} placeholder="https://www.linkedin.com/pulse/..." />
                <Button size="sm" disabled={!!busy || !isLinkedInUrl(live)} onClick={async () => { if (await run("piece.mark_posted", { piece_id: piece.id, url: live.trim() })) setLive(""); }}>Save the link</Button>
              </div>
            </div>
          )}
          {piece.published_url && (
            <a href={piece.published_url} target="_blank" rel="noopener noreferrer" className="t-link inline-flex items-center gap-1">Open the article on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden /></a>
          )}
          <PieceContext piece={piece} proof={proof} />
        </div>
      </div>
    </div>
  );
}
