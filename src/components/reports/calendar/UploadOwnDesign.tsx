/**
 * "Upload your own" on a post's Design tab (Lital, 23 Dec 2026): a design or
 * a video made outside Socialytics becomes the post's design as it is, for
 * Moburst staff and for the client's own users. The window shows the files
 * first, in their order, and says what the post's network does not take
 * before anything is uploaded.
 */

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { ArrowLeft, ArrowRight, FileText, Loader2, Plus, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NotYet } from "@/components/ui/not-yet";
import { DesignNotAccepted, acceptedFiles, acceptedLine, fileKind, ownDesignProblems, ownFileOf, uploadOwnDesign, videoSeconds } from "@/lib/ownDesign";
import { pdfPages } from "@/lib/pdfPages";
import { schedulingTool } from "@/lib/display";
import { SLIDES_MAX } from "../../../../supabase/functions/_shared/picture/contract";

interface Chosen { id: string; file: File; kind: "image" | "video" | "pdf" | null; url: string; seconds: number | null }
/** A chosen PDF once it was read: its page count and its pages as pictures. */
interface Document { count: number; pages: Blob[]; cover: string | null }

const NOT_UPLOADED = "Not uploaded yet. Your files are still here.";
const NOT_READ = "This PDF can't be read. Save it again without a password and choose it again.";

interface Props {
  /** Opens the file picker: UploadOwnButton presses it. */
  pick: MutableRefObject<(() => void) | null>;
  clientId: string;
  reportId?: string;
  post: { _calendarPostKey?: string; platform?: string; format?: string; copy?: string; [k: string]: unknown };
  /** The post was already sent to Sprout: the draft there keeps its earlier media. */
  inSprout?: boolean;
  isClient?: boolean;
  /** The design is in use; resolves once the post's designs were read again. */
  onUploaded: () => Promise<unknown> | void;
}

/**
 * The window, kept apart from its button: the panel holds one of it for as
 * long as the post is open, so the chosen files stay when the Design tab
 * draws something else (a design finishing, another tab).
 */
export function UploadOwnDesign({ pick, clientId, reportId, post, inSprout, isClient = false, onUploaded }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [pdf, setPdf] = useState<Document | null>(null);
  const [reading, setReading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  /** Names this choice of files, so sending it again after a lost answer makes one design. A changed choice is a new one. */
  const uploadId = useRef("");
  /** The choice the last read belongs to: a PDF that finishes reading after the files changed is dropped. */
  const reads = useRef(0);
  const urls = useRef(new Set<string>());

  const preview = (body: Blob) => {
    const url = URL.createObjectURL(body);
    urls.current.add(url);
    return url;
  };
  const clearPreviews = () => {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current.clear();
  };
  useEffect(() => clearPreviews, []);
  useEffect(() => {
    pick.current = () => input.current?.click();
    return () => { pick.current = null; };
  }, [pick]);

  const change = (next: Chosen[]) => {
    uploadId.current = crypto.randomUUID();
    setChosen(next);
    setLine(null);
  };
  const close = () => {
    reads.current++;
    setOpen(false);
    setChosen([]);
    setPdf(null);
    setReading(false);
    setLine(null);
    clearPreviews();
  };

  /** Draws a PDF's pages, when it is the whole choice and its post takes one. */
  const readPdf = async (only: Chosen, read: number) => {
    if (only.kind !== "pdf" || ownDesignProblems(post, [ownFileOf(only.file)]).length) return;
    const made = await pdfPages(only.file, SLIDES_MAX);
    if (read === reads.current) setPdf({ ...made, cover: made.pages[0] ? preview(made.pages[0]) : null });
  };
  /** Runs one read of the files: a read the person has moved on from says nothing. */
  const whileReading = async (work: (read: number) => Promise<void>) => {
    const read = ++reads.current;
    setReading(true);
    try {
      await work(read);
    } catch (e) {
      console.warn("[upload] the PDF was not read", e);
      if (read === reads.current) setLine(NOT_READ);
    } finally {
      if (read === reads.current) setReading(false);
    }
  };

  const add = async (list: File[]) => {
    if (!list.length) return;
    const added: Chosen[] = list.map((file) => ({ id: crypto.randomUUID(), file, kind: fileKind(file)?.kind ?? null, url: preview(file), seconds: null }));
    const next = [...chosen, ...added];
    change(next);
    setPdf(null);
    setOpen(true);
    await whileReading(async (read) => {
      const seconds = await Promise.all(added.map((c) => (c.kind === "video" ? videoSeconds(c.file) : null)));
      if (read !== reads.current) return;
      setChosen((now) => now.map((c) => { const i = added.findIndex((a) => a.id === c.id); return i < 0 ? c : { ...c, seconds: seconds[i] }; }));
      if (next.length === 1) await readPdf(next[0], read);
    });
  };

  const move = (i: number, by: number) => {
    const next = [...chosen];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    change(next);
  };
  const remove = (id: string) => {
    const next = chosen.filter((c) => c.id !== id);
    if (!next.length) return close();
    reads.current++;
    setReading(false);
    setPdf(null);
    change(next);
    // What is left may be a PDF chosen together with other files: it is read now.
    if (next.length === 1) void whileReading((read) => readPdf(next[0], read));
  };

  const problems = chosen.length ? ownDesignProblems(post, chosen.map((c) => ownFileOf(c.file, c.seconds)), pdf?.count ?? null) : [];
  const isPdf = chosen.length === 1 && chosen[0].kind === "pdf";
  const unread = isPdf && !pdf;
  const allImages = chosen.length > 0 && chosen.every((c) => c.kind === "image");
  const held = problems.length > 0 || unread;

  const upload = async () => {
    setUploading(true);
    setLine(null);
    try {
      await uploadOwnDesign({ uploadId: uploadId.current, clientId, reportId, post, files: chosen.map((c) => c.file), pdfPages: isPdf ? pdf!.pages : null });
    } catch (e) {
      console.warn("[upload] the design was not uploaded yet", e);
      setLine(e instanceof DesignNotAccepted ? e.message : NOT_UPLOADED);
      return;
    } finally {
      setUploading(false);
    }
    close();
    await onUploaded();
  };

  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        accept={acceptedFiles(post.platform)}
        className="hidden"
        aria-label="Your own design"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          void add(list);
        }}
      />
      <Dialog open={open} onOpenChange={(o) => { if (!o && !uploading) close(); }}>
        {/* The window takes the focus itself: its first control can be the first image's turned-off arrow, whose reason would open with it. */}
        <DialogContent className="max-w-lg focus:outline-none" onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}>
          <DialogHeader>
            <DialogTitle className="t-h3">Upload your own design</DialogTitle>
            <DialogDescription>It's used exactly as you made it, and becomes the design for this post. Earlier designs stay on the post.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <ol className={chosen.length > 1 ? "grid grid-cols-2 sm:grid-cols-3 gap-3" : "grid gap-3"} aria-label="Files to upload">
              {chosen.map((c, i) => (
                <li key={c.id} className="glass-inner overflow-hidden border border-white/5">
                  <div className={`relative w-full bg-black flex items-center justify-center ${chosen.length > 1 ? "aspect-square" : "h-64"}`}>
                    {c.kind === "image" ? <img src={c.url} alt={c.file.name} className="w-full h-full object-contain" />
                      : c.kind === "video" ? <video src={c.url} controls muted playsInline preload="metadata" className="w-full h-full object-contain" aria-label={c.file.name} />
                      : pdf?.cover ? <img src={pdf.cover} alt={`First page of ${c.file.name}`} className="w-full h-full object-contain" />
                      : <FileText className="h-6 w-6 text-muted-foreground" aria-hidden />}
                    {chosen.length > 1 && <span className="absolute top-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 t-badge text-white tabular-nums">{i + 1}</span>}
                  </div>
                  <div className="p-2 space-y-2">
                    <p className="t-label break-words">{c.file.name}{c.kind === "pdf" && pdf ? ` (${pdf.count} ${pdf.count === 1 ? "page" : "pages"})` : ""}</p>
                    <div className="flex items-center gap-1">
                      {allImages && chosen.length > 1 && (
                        <>
                          <Button data-track="post.design.upload-earlier" size="icon-sm" variant="ghost" onClick={() => move(i, -1)} disabled={uploading || i === 0} why={i === 0 ? "This is the first image." : null} aria-label={`Move ${c.file.name} earlier`}><ArrowLeft /></Button>
                          <Button data-track="post.design.upload-later" size="icon-sm" variant="ghost" onClick={() => move(i, 1)} disabled={uploading || i === chosen.length - 1} why={i === chosen.length - 1 ? "This is the last image." : null} aria-label={`Move ${c.file.name} later`}><ArrowRight /></Button>
                        </>
                      )}
                      <Button data-track="post.design.upload-remove" size="icon-sm" variant="ghost" className="ml-auto" onClick={() => remove(c.id)} disabled={uploading} aria-label={`Remove ${c.file.name}`}><X /></Button>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            {allImages && (
              <Button data-track="post.design.upload-add" size="sm" variant="outline" onClick={() => input.current?.click()} disabled={uploading}>
                <Plus />Add images
              </Button>
            )}
            {problems.length > 0 && (
              <ul className="space-y-1" role="status">
                {problems.map((p) => <li key={p} className="t-secondary">{p}</li>)}
              </ul>
            )}
            {reading && isPdf && !problems.length && <p className="t-secondary inline-flex items-center gap-1.5" role="status"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Reading the PDF</p>}
            {inSprout && <p className="t-secondary">This post is already in {schedulingTool(isClient)}. The draft there keeps its earlier media, so send the post again after you upload.</p>}
            {line && <NotYet>{line}</NotYet>}
          </div>
          <DialogFooter>
            <Button data-track="post.design.upload-cancel" variant="outline" onClick={close} disabled={uploading}>Cancel</Button>
            <Button data-track="post.design.upload-confirm" onClick={upload} disabled={uploading || held} why={problems.length ? "Fix the line above first." : unread ? (reading ? "The PDF is being read." : "Choose a PDF that can be read.") : null}>
              {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
              {uploading ? "Uploading" : "Upload"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The button that opens the file picker, wherever the Design tab has room for it. */
export function UploadOwnButton({ pick }: { pick: MutableRefObject<(() => void) | null> }) {
  return (
    <Button data-track="post.design.upload-own" size="sm" variant="outline" className="h-9" onClick={() => pick.current?.()}>
      <Upload className="h-3.5 w-3.5 mr-1.5" />Upload your own
    </Button>
  );
}

/** What the post's upload takes, in one line under its button. */
export function UploadOwnHint({ platform }: { platform?: string | null }) {
  return <p className="t-label">{acceptedLine(platform)}</p>;
}
