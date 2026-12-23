/**
 * A post's design, in its Design tab: one design per post (Lital, 13 Oct),
 * shown large. A carousel shows every slide, with arrows, a slide count and
 * a full-screen view. "Regenerate" makes a new design from the post as it is
 * now, with a note the person can leave in the box it opens (notes on
 * regenerate, 3 Nov 2026); the current design stays until the new one is
 * ready, and earlier designs can be put back in use. A Story says it is posted by hand, and its
 * Download saves the PNG under the Story's own name.
 */

import { Hint } from "@/components/ui/hint";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download, Expand, Loader2, RefreshCw, Sparkles, ThumbsDown, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { NotYet } from "@/components/ui/not-yet";
import { DesignProgressCard } from "./DesignProgressCard";
import { DesignNote } from "./DesignNote";
import { NoteBox } from "./NoteBox";
import { useDesignRequests } from "./DesignRequestsContext";
import { NOTE_PLACEHOLDER, notStartedLine, spotFromNote } from "@/lib/postNotes";
import { DESIGN_FEEDBACK_REASONS, currentDesign, isVideoMedia, notMadeLine, type DesignRequest, type DesignVersion, type ShotBrief } from "@/lib/designRequests";
import { STORY_POSTED_BY_HAND, storageDownloadUrl } from "@/lib/story";
import { useVideoRatio } from "@/lib/naturalRatio";

interface Props {
  versions: DesignVersion[];
  /** The post's latest request, when one is being prepared. */
  preparing: DesignRequest | null;
  /** The post's latest request, when it ended without a design: the tab says so until another is asked for. */
  notMade?: DesignRequest | null;
  isStaff: boolean;
  /** Tailwind aspect class for the post's format, e.g. "aspect-[4/5]". */
  aspect: string;
  filenameStub: string;
  onCreate: () => void;
  /** Regenerate with the note and the logo spot left in its box: true once the new design has started. */
  onRegenerate?: (note: string, logoSpot: string | null) => Promise<boolean>;
  /** The brand, for the line that says what a note taught it. */
  brand?: string | null;
  creating: boolean;
  onUse: (iterationId: string) => void;
  usingId: string | null;
  /** Turn a design down with a reason the client's next designs learn from (and start a new one), or delete it. */
  onFeedback: (iterationId: string, verdict: "rejected" | "deleted", reason?: string, note?: string, makeNew?: boolean) => Promise<boolean>;
  /** What Not right says inside its dialog when the feedback got no answer. */
  feedbackLine?: string | null;
  /** The post has no copy yet (a trend post not yet written), so there is nothing to design. */
  waitingForCopy?: boolean;
  /** A video filmed with this person on camera: nothing is made here. */
  onCamera?: string | null;
  /** A post of words alone: it has no design. */
  textOnly?: boolean;
  /** Upload the filmed clip for a video with a real person on camera. */
  onUploadClip?: (file: File) => void;
  uploadingClip?: boolean;
  /** Instead of filming: a generated video in the look of the client's posts. */
  onMakeFromPosts?: () => void;
  /** Why the post's video is filmed, kept after a video from the posts was made. */
  filmedReason?: string | null;
  /** What to film, for Moburst staff and admins only (null for everyone else). */
  shotBrief?: ShotBrief | null;
  /** No shot brief was written, and asking for one did not bring it: say so, with a way to ask again. */
  shotBriefMissing?: boolean;
  onAskShotBrief?: () => void;
  /** A Story: posted by hand, its design downloaded under this name ("brand-story-2026-11-05.png"). */
  storyFileName?: string | null;
  /** Why this person cannot ask for a design here (a Satellite site's posts are designed by an admin): the buttons say so, turned off. */
  heldWhy?: string | null;
  /** Whether a design can be made here for this client: its design setup is ready. */
  canMake?: boolean;
  /** "Upload your own", with the line under it that says what it takes. */
  upload?: ReactNode;
  uploadHint?: ReactNode;
}

export function PostDesign({ versions, preparing, notMade, isStaff, aspect, filenameStub, onCreate, onRegenerate, brand, creating, onUse, usingId, onFeedback, feedbackLine, waitingForCopy, onCamera, textOnly, onUploadClip, uploadingClip, onMakeFromPosts, filmedReason, shotBrief, shotBriefMissing, onAskShotBrief, storyFileName, heldWhy, canMake = true, upload, uploadHint }: Props) {
  const clipInput = useRef<HTMLInputElement>(null);
  const requests = useDesignRequests()?.requests;
  /** Regenerate's note box: open, its note, and whether the last press did not start. */
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  /**
   * The logo spot for this design only (team sync, 2 Dec 2026): "" is Client setup's spot. A note that clearly says
   * where the logo goes picks it, until the person picks one in the box themselves.
   */
  const [logoSpot, setLogoSpot] = useState("");
  const [spotPicked, setSpotPicked] = useState(false);
  const changeNote = (value: string) => {
    setNote(value);
    if (!spotPicked) setLogoSpot(spotFromNote(value) ?? "");
  };
  const closeBox = () => { setNoteOpen(false); setNote(""); setLogoSpot(""); setSpotPicked(false); };
  const [notStarted, setNotStarted] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const design = currentDesign(versions);
  const isVideo = !!design && isVideoMedia(design.urls[0]);
  const regenerate = async () => {
    if (!onRegenerate) return onCreate();
    setRegenerating(true);
    setNotStarted(false);
    const started = await onRegenerate(note, isVideo ? null : logoSpot || null).catch(() => false);
    setRegenerating(false);
    if (started) closeBox(); else setNotStarted(true);
  };
  const earlier = versions.filter((v) => v !== design);
  const [showEarlier, setShowEarlier] = useState(false);
  const [lightbox, setLightbox] = useState<{ urls: string[]; index: number } | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const isCarousel = (design?.urls.length ?? 0) > 1;
  const noun = isVideo ? "video" : isCarousel ? "carousel" : "design";

  if (!design) {
    return (
      <div className="space-y-4">
        {!preparing && notMade && <NotYet>{notMadeLine(notMade, false)}</NotYet>}
        {preparing ? (
          <DesignProgressCard request={preparing} isStaff={isStaff} brand={brand} />
        ) : (
          <div className="rounded-[12px] border border-dashed border-white/10 bg-[rgba(255,255,255,0.02)] p-8 text-center space-y-3">
            <Sparkles className="h-6 w-6 mx-auto text-muted-foreground/60" aria-hidden />
            {waitingForCopy ? (
              <p className="t-secondary">This post has no copy yet. Its design can be made once it does.</p>
            ) : onCamera ? (
              // Two ways to make this video, side by side: film it, or make it from the posts.
              <div className="grid gap-3 sm:grid-cols-2 text-left">
                <div className="glass-inner p-4 space-y-3 flex flex-col">
                  <p className="t-h4">Film it</p>
                  <p className="t-secondary flex-1">This video is filmed: {onCamera}. Upload the vertical clip and it's edited the way your own videos are.</p>
                  {isStaff && <ShotBriefCard brief={shotBrief ?? null} missing={!!shotBriefMissing} onAsk={onAskShotBrief} />}
                  {onUploadClip && <ClipUpload input={clipInput} onUploadClip={onUploadClip} uploadingClip={uploadingClip} />}
                </div>
                {onMakeFromPosts && (
                  <div className="glass-inner p-4 space-y-3 flex flex-col">
                    <p className="t-h4">Make it from your posts</p>
                    <p className="t-secondary flex-1">A generated video in the look of your static posts, with the post's hook, your logo and sound. Nobody needs to film.</p>
                    <Button data-track="post.design.make-video" size="sm" variant="outline" onClick={onMakeFromPosts} disabled={creating}>
                      {creating ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
                      Make this video
                    </Button>
                  </div>
                )}
              </div>
            ) : textOnly ? (
              <p className="t-secondary">This is a text post, so it needs no design.</p>
            ) : (
              <>
                <p className="t-secondary">No design for this post yet.</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button data-track="post.design.create" size="sm" onClick={onCreate} disabled={creating || !!heldWhy} why={heldWhy ?? null}>
                    {creating ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
                    Create design
                  </Button>
                  {upload}
                </div>
                {uploadHint}
              </>
            )}
            {(waitingForCopy || onCamera || textOnly) && upload && <div className="space-y-2">{upload}{uploadHint}</div>}
          </div>
        )}
        {preparing && upload && <div className="flex flex-wrap items-center gap-3">{upload}{uploadHint}</div>}
        {storyFileName && <p className="t-secondary">{STORY_POSTED_BY_HAND}</p>}
      </div>
    );
  }

  // The request that made this design, for its note.
  const madeBy = design.requestId ? requests?.find((r) => r.id === design.requestId) ?? null : null;

  return (
    <div className="space-y-4">
      {preparing && <DesignProgressCard request={preparing} isStaff={isStaff} replacing brand={brand} />}
      {/* Asked for after the design shown, and ended without one. */}
      {!preparing && notMade && notMade.created_at > design.createdAt && <NotYet>{notMadeLine(notMade, true)}</NotYet>}

      {isVideo ? (
        <VideoViewer key={design.iterationId} url={design.urls[0]} aspect={aspect} />
      ) : (
        <SlideViewer
          key={design.iterationId}
          urls={design.urls}
          aspect={aspect}
          onOpen={(index) => setLightbox({ urls: design.urls, index })}
        />
      )}

      <div className="flex items-center gap-2 flex-wrap">
        {design.isSelected ? (
          <span className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[12px] bg-[rgba(185,224,69,0.10)] text-[#b9e045] text-sm font-medium">
            <Check className="h-3.5 w-3.5" aria-hidden /> In use for this post
          </span>
        ) : (
          <Button data-track="post.design.use" size="sm" className="h-9" onClick={() => onUse(design.iterationId)} disabled={usingId === design.iterationId}>
            {usingId === design.iterationId ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
            Use this {noun}
          </Button>
        )}
        {canMake && !(design.uploaded && textOnly) && <Hint text={`Makes a new ${noun} from the current copy. This one stays until it's ready.`}>
          {/* The wrapper keeps the tooltip working while the button is disabled. */}
          <span className="inline-flex">
            <Button data-track="post.design.regenerate" size="sm" variant="outline" className="h-9" onClick={() => (onRegenerate && !design.uploaded ? setNoteOpen(true) : onCreate())} disabled={creating || regenerating || !!preparing || noteOpen || !!heldWhy} why={heldWhy ? heldWhy : preparing ? `A new ${noun} is being prepared.` : noteOpen ? "Say what to change in the note below, or close it." : null}>
              {creating ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : design.uploaded ? <Sparkles className="h-3.5 w-3.5 mr-1.5" /> : <RefreshCw className="h-3.5 w-3.5 mr-1.5" />}
              {design.uploaded ? "Create design" : "Regenerate"}
            </Button>
          </span>
        </Hint>}
        {upload}
        {storyFileName && !design.uploaded ? <StoryDownload url={design.urls[0]} filename={storyFileName} /> : <DownloadButton urls={design.documentUrl ? [design.documentUrl] : design.urls} filenameStub={filenameStub} />}
        {/* A filmed post keeps the way to film it after a video was made from the posts. */}
        {filmedReason && onUploadClip && <ClipUpload input={clipInput} onUploadClip={onUploadClip} uploadingClip={uploadingClip} compact />}
        <div className="ml-auto flex items-center gap-1">
          {/* Not right teaches the designs made here; an uploaded one says nothing about them. */}
          {!design.uploaded && <Button data-track="post.design.reject" size="sm" variant="ghost" className="h-9" onClick={() => setRejecting(design.iterationId)} aria-label="Not right: tell us why">
            <ThumbsDown className="h-3.5 w-3.5 mr-1.5" />Not right
          </Button>}
          <Button data-track="post.design.delete" size="icon" variant="ghost" className="h-9 w-9 text-muted-foreground hover:text-white" onClick={() => setDeleting(design.iterationId)} aria-label={`Delete this ${noun}`}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {design.uploaded && <p className="t-label">{uploadedLine(design)}</p>}
      {noteOpen && !preparing && (
        <NoteBox
          track="post.design.note"
          value={note}
          onChange={changeNote}
          // A video's logo follows the client's own videos: no spot is offered for it.
          logoSpot={isVideo ? undefined : { value: logoSpot, onChange: (v) => { setLogoSpot(v); setSpotPicked(true); } }}
          onSubmit={() => void regenerate()}
          onCancel={() => { closeBox(); setNotStarted(false); }}
          busy={regenerating || creating}
          kept={notStarted ? notStartedLine("design", note) : null}
          placeholder={NOTE_PLACEHOLDER.design}
        />
      )}
      {madeBy && !preparing && <DesignNote request={madeBy} brand={brand} made />}
      {storyFileName && <p className="t-secondary">{STORY_POSTED_BY_HAND}</p>}

      {earlier.length > 0 && (
        <div className="space-y-2">
          <button data-track="post.design.toggle-earlier"
            type="button"
            onClick={() => setShowEarlier((v) => !v)}
            className="inline-flex items-center gap-1.5 t-label hover:!text-white transition-colors"
            aria-expanded={showEarlier}
          >
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showEarlier ? "rotate-180" : ""}`} aria-hidden />
            Earlier designs ({earlier.length})
          </button>
          {showEarlier && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {earlier.map((v) => (
                <div key={v.iterationId} className="glass-inner overflow-hidden border border-white/5">
                  <button data-track="post.design.open-earlier"
                    type="button"
                    onClick={() => setLightbox({ urls: v.urls, index: 0 })}
                    className={`relative block w-full bg-black group ${aspect}`}
                    aria-label={`Open the design from ${dateLabel(v.createdAt)}`}
                  >
                    {isVideoMedia(v.urls[0])
                      ? <video src={`${v.urls[0]}#t=1`} muted playsInline preload="metadata" className="w-full h-full object-contain" />
                      : <img src={v.urls[0]} alt="" className="w-full h-full object-contain" />}
                    {v.urls.length > 1 && <span className="absolute top-1.5 right-1.5 rounded-full bg-black/70 px-1.5 py-0.5 t-badge text-white">{v.urls.length} slides</span>}
                    <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                      <Expand className="h-4 w-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden />
                    </span>
                  </button>
                  <div className="p-2 space-y-1.5 bg-[rgba(0,0,0,0.4)]">
                    <div className="flex items-center justify-between gap-1">
                      <p className="t-label">{v.uploaded ? uploadedLine(v) : dateLabel(v.createdAt)}</p>
                      <button data-track="post.design.delete-earlier" type="button" onClick={() => setDeleting(v.iterationId)} className="text-muted-foreground hover:text-white p-1 rounded" aria-label={`Delete the design from ${dateLabel(v.createdAt)}`}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <Button data-track="post.design.use-earlier" size="sm" variant="outline" className="w-full h-8" onClick={() => onUse(v.iterationId)} disabled={usingId === v.iterationId}>
                      {usingId === v.iterationId ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
                      Use this one
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <SlideLightbox state={lightbox} onClose={() => setLightbox(null)} />
      <FeedbackDialog
        open={!!rejecting}
        isCurrent={rejecting === design.iterationId}
        noun={noun}
        line={feedbackLine}
        onOpenChange={(o) => !o && setRejecting(null)}
        onSubmit={async (reason, note, makeNew) => { if (rejecting && await onFeedback(rejecting, "rejected", reason, note, makeNew)) setRejecting(null); }}
      />
      <ConfirmDialog
        track="post.design.delete"
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete this ${noun}?`}
        description={versions.find((v) => v.iterationId === deleting)?.uploaded ? "It's removed from this post." : "It's removed from this post. To say what was wrong so the next designs improve, use Not right instead."}
        confirmLabel="Delete"
        onConfirm={async () => { if (deleting) await onFeedback(deleting, "deleted"); setDeleting(null); }}
      />
    </div>
  );
}

/** What was wrong with a design, in a few clicks; the client's next designs learn from it. One dialog and one reasons list for every design and older media tile. */
export function FeedbackDialog({ open, isCurrent, noun, line, onOpenChange, onSubmit }: {
  open: boolean;
  isCurrent: boolean;
  noun: string;
  /** The state line for a send that got no answer, shown above the button the person pressed. */
  line?: string | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (reason: string, note: string, makeNew: boolean) => Promise<void>;
}) {
  const [reason, setReason] = useState("wrong_style");
  const [note, setNote] = useState("");
  const [makeNew, setMakeNew] = useState(true);
  const [busy, setBusy] = useState(false);
  // The line belongs to the send made in this dialog, not to an earlier one.
  const [sent, setSent] = useState(false);
  useEffect(() => { if (open) { setReason("wrong_style"); setNote(""); setMakeNew(true); setSent(false); } }, [open]);
  const submit = async () => {
    setBusy(true);
    setSent(true);
    try { await onSubmit(reason, note.trim(), isCurrent && makeNew); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="t-h3">What's not right?</DialogTitle>
          <DialogDescription>This {noun} is removed, and every next design for this brand takes your feedback into account.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <RadioGroup value={reason} onValueChange={setReason} className="grid gap-2">
            {DESIGN_FEEDBACK_REASONS.map((r) => (
              <div key={r.value} className="flex items-center gap-2">
                <RadioGroupItem data-track="post.design.feedback-reason" value={r.value} id={`design-reason-${r.value}`} />
                <Label htmlFor={`design-reason-${r.value}`} className="font-normal">{r.label}</Label>
              </div>
            ))}
          </RadioGroup>
          <div className="space-y-1.5">
            <Label htmlFor="design-feedback-note">Anything specific? (optional)</Label>
            <Textarea id="design-feedback-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: we never use rockets; show our product instead" />
          </div>
          {isCurrent && (
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="design-feedback-new" className="font-normal">Make a new {noun} with this feedback</Label>
              <Switch data-track="post.design.feedback-new" id="design-feedback-new" checked={makeNew} onCheckedChange={setMakeNew} />
            </div>
          )}
          {sent && !busy && line && <NotYet>{line}</NotYet>}
        </div>
        <DialogFooter>
          <Button data-track="post.design.send-feedback" className="w-full" onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ThumbsDown className="h-4 w-4 mr-2" />}
            Send feedback
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A video design: footage in the client's own video style with its hook and logo, played in place at its own shape
 * (its platform's upload size: tall for a Reel, wide for a YouTube video), with sound. Until it loads, the frame has
 * the shape the post's platform is uploaded in (`aspect`).
 */
function VideoViewer({ url, aspect }: { url: string; aspect: string }) {
  const { ratio: measured, onLoadedMetadata } = useVideoRatio();
  // A vertical video keeps the frame it always had; only a landscape one takes its own shape.
  const ratio = measured !== null && measured > 1 ? measured : null;
  const wide = ratio !== null || (measured === null && aspect === "aspect-video");
  return (
    <div
      className={`relative mx-auto w-full ${wide ? "max-w-[560px]" : "max-w-[320px]"} ${ratio ? "" : aspect} rounded-[12px] overflow-hidden bg-black border border-white/[0.06]`}
      style={ratio ? { aspectRatio: String(ratio) } : undefined}
      data-video-viewer
    >
      <video src={url} controls playsInline loop preload="metadata" className="w-full h-full object-contain" aria-label="Post video" onLoadedMetadata={onLoadedMetadata} />
    </div>
  );
}

/** The design at a readable size; a carousel adds arrows, the slide count and every slide below. */
function SlideViewer({ urls, aspect, onOpen }: { urls: string[]; aspect: string; onOpen: (index: number) => void }) {
  const [index, setIndex] = useState(0);
  // The frame takes the design's own proportions once it loads, so a 4:5
  // design is never boxed into a square (or the other way round).
  const [ratio, setRatio] = useState<number | null>(null);
  const count = urls.length;
  const go = useCallback((d: number) => setIndex((i) => Math.min(count - 1, Math.max(0, i + d))), [count]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
  };
  const carousel = count > 1;

  return (
    <div
      className="space-y-2 outline-none"
      tabIndex={carousel ? 0 : -1}
      onKeyDown={carousel ? onKey : undefined}
      role={carousel ? "region" : undefined}
      aria-roledescription={carousel ? "carousel" : undefined}
      aria-label={carousel ? `Carousel, ${count} slides` : undefined}
    >
      <div
        className={`relative mx-auto w-full max-w-[440px] ${ratio ? "" : aspect} rounded-[12px] overflow-hidden bg-black border border-white/[0.06]`}
        style={ratio ? { aspectRatio: String(ratio) } : undefined}
      >
        <button data-track="post.design.open-fullscreen" type="button" onClick={() => onOpen(index)} className="block w-full h-full group" aria-label={carousel ? `Slide ${index + 1} of ${count}, open full screen` : "Open full screen"}>
          <img
            src={urls[index]}
            alt={carousel ? `Slide ${index + 1} of ${count}` : "Post design"}
            className="w-full h-full object-contain"
            onLoad={(e) => { const im = e.currentTarget; if (!ratio && im.naturalWidth && im.naturalHeight) setRatio(im.naturalWidth / im.naturalHeight); }}
          />
          <span className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
            <Expand className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden />
          </span>
        </button>
        {carousel && (
          <>
            <span className="absolute top-2 right-2 rounded-full bg-black/70 px-2 py-0.5 t-badge text-white tabular-nums" aria-live="polite">{index + 1} / {count}</span>
            <ArrowButton side="left" disabled={index === 0} onClick={() => go(-1)} />
            <ArrowButton side="right" disabled={index === count - 1} onClick={() => go(1)} />
          </>
        )}
      </div>
      {carousel && (
        <div className="flex justify-center gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Slides">
          {urls.map((u, i) => (
            <button data-track="post.design.slide"
              key={`${u}:${i}`}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Slide ${i + 1}`}
              onClick={() => setIndex(i)}
              className={`relative shrink-0 w-14 ${ratio ? "" : aspect} rounded-[8px] overflow-hidden bg-black border transition-colors ${i === index ? "border-[#b9e045] ring-1 ring-[#b9e045]/60" : "border-white/10 opacity-70 hover:opacity-100"}`}
              style={ratio ? { aspectRatio: String(ratio) } : undefined}
            >
              <img src={u} alt="" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ArrowButton({ side, disabled, onClick }: { side: "left" | "right"; disabled: boolean; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button data-track="post.design.slide-arrow"
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={side === "left" ? "Previous slide" : "Next slide"}
      className={`absolute top-1/2 -translate-y-1/2 ${side === "left" ? "left-2" : "right-2"} h-9 w-9 rounded-full bg-black/60 border border-white/15 text-white flex items-center justify-center transition-opacity hover:bg-black/80 disabled:opacity-0 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b9e045]`}
    >
      <Icon className="h-5 w-5" aria-hidden />
    </button>
  );
}

/** Full screen, with the same arrows and the arrow keys. */
function SlideLightbox({ state, onClose }: { state: { urls: string[]; index: number } | null; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  useEffect(() => { if (state) setIndex(state.index); }, [state]);
  const count = state?.urls.length ?? 0;
  const go = (d: number) => setIndex((i) => Math.min(count - 1, Math.max(0, i + d)));
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-5xl bg-black/95 border-white/10 p-0 overflow-hidden"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") go(-1);
          if (e.key === "ArrowRight") go(1);
        }}
      >
        <DialogTitle className="sr-only">{count > 1 ? `Slide ${index + 1} of ${count}` : "Post design"}</DialogTitle>
        {state && (
          <div className="relative">
            {isVideoMedia(state.urls[index])
              ? <video src={state.urls[index]} controls autoPlay playsInline className="w-full h-auto max-h-[88vh] object-contain" />
              : <img src={state.urls[index]} alt={count > 1 ? `Slide ${index + 1} of ${count}` : "Post design"} className="w-full h-auto max-h-[88vh] object-contain" />}
            {count > 1 && (
              <>
                <span className="absolute top-3 left-3 rounded-full bg-black/70 px-2.5 py-1 t-badge text-white tabular-nums">{index + 1} / {count}</span>
                <ArrowButton side="left" disabled={index === 0} onClick={() => go(-1)} />
                <ArrowButton side="right" disabled={index === count - 1} onClick={() => go(1)} />
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DownloadButton({ urls, filenameStub }: { urls: string[]; filenameStub: string }) {
  const [busy, setBusy] = useState(false);
  /** QA 22 Nov 2026: a download that did not happen says so; before, a failed fetch left the screen as it was and a refused one saved the error page as the picture. */
  const [notDownloaded, setNotDownloaded] = useState(false);
  const download = async () => {
    setBusy(true);
    setNotDownloaded(false);
    try {
      for (let i = 0; i < urls.length; i++) {
        const res = await fetch(urls[i]);
        if (!res.ok) throw new Error(`download answered ${res.status}`);
        const blob = await res.blob();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        // An uploaded file keeps its own type.
        const ext = /\.(png|jpg|mp4|mov|pdf)(\?|#|$)/i.exec(urls[i])?.[1].toLowerCase() ?? (isVideoMedia(urls[i]) ? "mp4" : "png");
        a.download = urls.length > 1 ? `${filenameStub}-slide-${i + 1}.${ext}` : `${filenameStub}.${ext}`;
        a.click();
        URL.revokeObjectURL(a.href);
      }
    } catch (e) {
      console.warn("[design] not downloaded yet", e);
      setNotDownloaded(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button data-track="post.design.download" size="sm" variant="ghost" className="h-9" onClick={download} disabled={busy}>
        {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1.5" />}
        {urls.length > 1 ? "Download slides" : "Download"}
      </Button>
      {notDownloaded && <span role="status" className="t-secondary">Not downloaded yet.</span>}
    </>
  );
}

/** A Story's design, saved under its own name through the storage address's download option. */
function StoryDownload({ url, filename }: { url: string; filename: string }) {
  return (
    <Button data-track="post.design.download-link" asChild size="sm" variant="ghost" className="h-9">
      <a href={storageDownloadUrl(url, filename)} download={filename}>
        <Download className="h-3.5 w-3.5 mr-1.5" />Download
      </a>
    </Button>
  );
}

/** Who uploaded a design, and when. */
function uploadedLine(v: DesignVersion): string {
  return [`Uploaded${v.uploadedBy ? ` by ${v.uploadedBy}` : ""}`, dateLabel(v.createdAt)].filter(Boolean).join(", ");
}

function dateLabel(iso: string): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The filmed clip's upload: a vertical MP4 or MOV, whose sound is kept. */
function ClipUpload({ input, onUploadClip, uploadingClip, compact }: { input: React.RefObject<HTMLInputElement>; onUploadClip: (file: File) => void; uploadingClip?: boolean; compact?: boolean }) {
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime"
        className="hidden"
        aria-label="Filmed clip"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onUploadClip(file);
        }}
      />
      <Button data-track="post.video.upload-clip" size="sm" variant={compact ? "outline" : "default"} className={compact ? "h-9" : undefined} onClick={() => input.current?.click()} disabled={uploadingClip}>
        {uploadingClip ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Upload className="h-3.5 w-3.5 mr-1.5" />}
        {uploadingClip ? "Uploading the clip" : compact ? "Upload a filmed clip" : "Upload the filmed clip"}
      </Button>
    </>
  );
}

/** What to film for this post, written in the client's filmed format. Shown to Moburst staff and admins only. */
function ShotBriefCard({ brief, missing, onAsk }: { brief: ShotBrief | null; missing?: boolean; onAsk?: () => void }) {
  const [open, setOpen] = useState(false);
  if (!brief && missing) {
    return (
      <p role="status" className="t-label inline-flex flex-wrap items-center gap-1.5">
        No shot brief yet.
        {onAsk && <button data-track="post.video.ask-brief" type="button" onClick={onAsk} className="underline underline-offset-2 hover:!text-white">Ask for the shot brief again</button>}
      </p>
    );
  }
  if (!brief) return <p className="t-label inline-flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" aria-hidden />Writing the shot brief</p>;
  return (
    <div className="rounded-[12px] border border-white/10 p-3 space-y-2">
      <button data-track="post.video.toggle-brief" type="button" className="flex w-full items-center justify-between text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="t-h4">Shot brief <span className="t-label font-normal">(Moburst only)</span></span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2 t-secondary">
          <p><span className="text-white">Who:</span> {brief.who}</p>
          {brief.where && <p><span className="text-white">Where:</span> {brief.where}</p>}
          {brief.framing && <p><span className="text-white">Framing:</span> {brief.framing}</p>}
          <p><span className="text-white">Length:</span> about {brief.seconds} seconds</p>
          <ol className="list-decimal pl-5 space-y-1">
            {brief.shots.map((s, i) => <li key={i}>{s.what} <span className="t-label">({s.seconds}s)</span></li>)}
          </ol>
          <p className="text-white">What to say</p>
          <p className="whitespace-pre-line">{brief.say}</p>
          {brief.notes && <p className="t-label">{brief.notes}</p>}
        </div>
      )}
    </div>
  );
}

