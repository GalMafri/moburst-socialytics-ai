/**
 * What can be done with a piece (spec 7 and 9): draft an idea, ask for new
 * copy, send it to the person or, for the linked person alone, approve it,
 * and mark it as posted. Approval follows the exact version, so the buttons
 * read the piece as the server has it, and waits for an image being made.
 * Paid work shows only while spend is on; Send is only for a person linked to
 * an account. One action leads (Write the draft, Approve, Send, Post to
 * LinkedIn when the LinkedIn app is set up, or Mark as posted); the rest sit
 * under More.
 *
 * The image has its own visible actions beside it (PieceImageActions): New
 * image for a piece with copy (the server makes one only from the words, and
 * Write the draft makes an idea's image with its copy), and Upload image for
 * an idea or a draft. Images are made only when asked for.
 *
 * A press that could not do anything is held with its reason (2 Dec 2026,
 * "some of the buttons don't work"): Write the draft until the person's
 * posts are read (the server refuses it before), Write the draft and New copy
 * once asked for until the piece changes (a second press queues nothing), and
 * Mark as posted until the link is one on linkedin.com.
 */

import { useRef, useState, type ReactNode } from "react";
import { Camera, CheckCircle2, ChevronDown, ImagePlus, LayoutTemplate, Link2, Loader2, PenLine, Send, Sparkles, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { MoreMenu } from "@/components/ui/more-menu";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { useAsked, useClientSweep, useTlAction, useTlLinkedIn } from "@/hooks/useThoughtLeadership";
import { canApprove, canMarkPosted, firstName, isLinkedInUrl, photoStyleSummary, WORKING, type TlPerson, type TlPiece, type TlViewer } from "@/lib/thoughtLeadership";
import { HeldButton } from "./Held";
import { offersLinkedInPost, PostToLinkedIn } from "./LinkedInPosting";

export const MAX_IMAGE = 8 * 1024 * 1024;

export const readAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/** Upload a PNG or JPEG of at most 8 MB as the piece's image (no spend). */
function useUpload(piece: TlPiece) {
  const { run, busy } = useTlAction();
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type) || f.size > MAX_IMAGE) return void toast({ title: "Upload a PNG or JPEG image of at most 8 MB." });
    await run("piece.upload_image", { piece_id: piece.id, image: await readAsDataUrl(f) }, { done: "Image uploaded" });
  };
  return { upload, busy };
}

/**
 * The image's own actions, in sight beside it: New image (paid, while spend is
 * on, once the piece has copy) and Upload image. Nothing shows for a piece
 * that is being written, posted or put aside.
 *
 * A person whose own posts are photos is asked what to make (6 Dec 2026,
 * owner: "ask if they want an ai photo in xyz style"): an AI photo in their
 * photo style, a designed card, or their own photo.
 */
export function PieceImageActions({ piece, person, onQueued }: { piece: TlPiece; person?: Pick<TlPerson, "full_name" | "look"> | null; onQueued?: () => void }) {
  const { run, busy: making } = useTlAction();
  const { upload, busy: uploading } = useUpload(piece);
  const { spend } = useClientSweep(piece.client_id);
  const file = useRef<HTMLInputElement>(null);
  const idea = piece.status === "idea";
  if (!idea && !WORKING.includes(piece.status)) return null;
  const busy = !!making || !!uploading;
  const pending = piece.image_source === "pending";
  const hasDesign = !!piece.image_path;
  const first = firstName(person?.full_name ?? null);
  const photo = photoStyleSummary(person);
  const canMake = spend && !idea;
  const ask = canMake && !!photo;
  const label = hasDesign ? "New image" : "Make the design";
  const make = async (style?: "photo" | "card") => {
    const done = style === "photo" ? `Making an AI photo in ${first}'s style. It usually takes about a minute.`
      : hasDesign ? "Making a new image. It usually takes about a minute." : "Making the design. It usually takes about a minute.";
    if ((await run("piece.new_image", { piece_id: piece.id, ...(style ? { style } : {}) }, { done }))?.queued) onQueued?.();
  };
  return (
    <div role="group" aria-label="Image" className="flex flex-wrap items-center gap-2">
      {/* A design is made only by this button (owner, 3 Dec 2026): drafts and edits never make one, so no credits go without the click. */}
      {ask ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button data-track="person.piece.image-menu" size="sm" variant={hasDesign ? "outline" : "default"} disabled={busy || pending}>
              <ImagePlus aria-hidden />{label}<ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[18rem]">
            <DropdownMenuItem data-track="person.piece.image-photo" onSelect={() => void make("photo")} className="items-start gap-3 py-2">
              <Camera className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0">
                <span className="block font-medium">AI photo in {first}'s style</span>
                <span className="t-label block text-muted-foreground">{photo}</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem data-track="person.piece.image-card" onSelect={() => void make("card")} className="gap-3 py-2">
              <LayoutTemplate className="h-4 w-4 shrink-0" aria-hidden />Designed card
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-track="person.piece.image-upload" onSelect={() => file.current?.click()} className="gap-3 py-2">
              <Upload className="h-4 w-4 shrink-0" aria-hidden />Use my own photo
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : canMake && (
        <Button data-track="person.piece.image-make" size="sm" variant={hasDesign ? "outline" : "default"} disabled={busy || pending} onClick={() => make()}>
          <ImagePlus aria-hidden />{label}
        </Button>
      )}
      {!ask && (
        <Button data-track="person.piece.image-upload-button" size="sm" variant="outline" disabled={busy || pending} onClick={() => file.current?.click()}>
          <Upload aria-hidden />Upload image
        </Button>
      )}
      <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" aria-label="Image to upload" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />}
    </div>
  );
}

export type Asked = ReturnType<typeof useAsked>;

/** Draft and new copy are one job on the piece: held from the press until the worker takes the piece. */
export const writingKey = (piece: TlPiece) => `${piece.status}|${piece.updated_at ?? ""}|${piece.current_version_id ?? ""}`;

export function PieceActions({ piece, person, viewer, markPosted = true, onQueued, writing: shared, children }: {
  piece: TlPiece; person: TlPerson; viewer: TlViewer;
  /** The editor's own hold on Write the draft and New copy, so its preview can show the work under way. */
  writing?: Asked;
  /** False where the editor has its own field for the live link (articles). */
  markPosted?: boolean;
  /** Called when work was queued, so the page looks again until it lands. */
  onQueued?: () => void;
  children?: ReactNode;
}) {
  const { run, busy } = useTlAction();
  const { spend } = useClientSweep(piece.client_id);
  const linkedin = useTlLinkedIn(person.id);
  const [ask, setAsk] = useState<"copy" | "posted" | "discard" | null>(null);
  const [note, setNote] = useState("");
  const [link, setLink] = useState("");
  const first = firstName(person.full_name);
  const ids = { piece_id: piece.id };
  const own = useAsked(writingKey(piece));
  const writing = shared ?? own;

  const queue = async (action: "piece.draft" | "piece.new_copy", extra: Record<string, unknown> = {}) => {
    const answer = await run(action, { ...ids, ...extra }, { done: action === "piece.draft" ? "Writing the draft. It usually takes 1 to 3 minutes." : "Writing new copy. It usually takes 1 to 3 minutes." });
    if (answer) writing.ask();
    if (answer?.queued) onQueued?.();
    return answer;
  };

  const discard = (
    <DropdownMenuItem data-track="person.piece.discard" className="text-destructive" onSelect={() => setAsk("discard")} disabled={!!busy}>
      <Trash2 className="h-4 w-4 mr-2" aria-hidden />Discard
    </DropdownMenuItem>
  );
  const discardDialog = (
    <ConfirmDialog
      track="person.piece.discard-dialog"
      open={ask === "discard"}
      onOpenChange={(o) => { if (!o) setAsk(null); }}
      title="Discard this piece?"
      description="It leaves the plan and the drafts."
      confirmLabel="Discard the piece"
      destructive={false}
      onConfirm={async () => { await run("piece.discard", ids, { done: "Piece discarded" }); setAsk(null); }}
    />
  );

  if (piece.status === "idea") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {spend && (writing.waiting ? (
          <Button size="sm" disabled><Loader2 className="animate-spin" aria-hidden />Writing the draft</Button>
        ) : (
          <HeldButton data-track="person.piece.draft" size="sm" onClick={() => void queue("piece.draft")} disabled={!!busy} why={person.status === "ready" ? null : `Drafts are written once ${first}'s posts are read.`}>
            <Sparkles aria-hidden />Write the draft
          </HeldButton>
        ))}
        <MoreMenu track="person.piece.more-discard" label="More actions for this piece" disabled={!!busy}>{discard}</MoreMenu>
        {discardDialog}
      </div>
    );
  }
  if (!WORKING.includes(piece.status)) return null;

  const approve = canApprove(piece, person, viewer);
  const send = !approve && !!person.user_id && person.user_id !== viewer.id && piece.status === "draft";
  const posted = markPosted && canMarkPosted(piece, person, viewer);
  // Straight to LinkedIn leads an approved post when the LinkedIn app is set up; Mark as posted then sits under More.
  const toLinkedIn = offersLinkedInPost(piece, person, viewer, linkedin);
  const postedLeads = posted && !approve && !send && !toLinkedIn;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {approve ? (
        <Button data-track="person.piece.approve" size="sm" onClick={() => void run("piece.approve", { ...ids, version_id: piece.current_version_id }, { done: "Approved" })} disabled={!!busy || piece.image_source === "pending"} why={!busy && piece.image_source === "pending" ? "The image is still being made. Approve once it is ready." : null}><CheckCircle2 aria-hidden />Approve</Button>
      ) : send ? (
        <Button data-track="person.piece.send" size="sm" onClick={() => void run("piece.send", ids, { done: `Sent to ${first} for approval` })} disabled={!!busy}><Send aria-hidden />Send to {first}</Button>
      ) : toLinkedIn ? (
        <PostToLinkedIn piece={piece} person={person} li={linkedin} />
      ) : postedLeads ? (
        <Button data-track="person.piece.mark-posted" size="sm" onClick={() => setAsk("posted")} disabled={!!busy}><Link2 aria-hidden />Mark as posted</Button>
      ) : null}
      {children}
      <MoreMenu track="person.piece.more" label="More actions for this piece" disabled={!!busy}>
        {spend && (writing.waiting
          ? <DropdownMenuItem disabled><Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />Writing new copy</DropdownMenuItem>
          : <DropdownMenuItem data-track="person.piece.new-copy" onSelect={() => setAsk("copy")}><PenLine className="h-4 w-4 mr-2" aria-hidden />New copy</DropdownMenuItem>)}
        {posted && !postedLeads && <DropdownMenuItem data-track="person.piece.mark-posted-menu" onSelect={() => setAsk("posted")}><Link2 className="h-4 w-4 mr-2" aria-hidden />Mark as posted</DropdownMenuItem>}
        {(spend || (posted && !postedLeads)) && <DropdownMenuSeparator />}
        {discard}
      </MoreMenu>
      {(busy || writing.waiting) && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />}
      {discardDialog}

      <Dialog open={ask === "copy"} onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New copy</DialogTitle>
            <DialogDescription>Say what should change, or leave it empty.</DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={2000} aria-label="What should change" placeholder="For example: shorter, and open with the number" />
          <DialogFooter>
            <Button data-track="person.piece.new-copy-cancel" variant="outline" onClick={() => setAsk(null)} disabled={!!busy}>Cancel</Button>
            <Button data-track="person.piece.new-copy-confirm" disabled={!!busy} onClick={async () => { const a = await queue("piece.new_copy", note.trim() ? { note: note.trim() } : {}); if (a) { setAsk(null); setNote(""); } }}>Write new copy</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={ask === "posted"} onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Mark as posted</DialogTitle>
            <DialogDescription>Paste the post's link on LinkedIn.</DialogDescription>
          </DialogHeader>
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.linkedin.com/feed/update/..." aria-label="The post's link on LinkedIn" />
          <DialogFooter>
            <Button data-track="person.piece.mark-posted-cancel" variant="outline" onClick={() => setAsk(null)} disabled={!!busy}>Cancel</Button>
            <Button data-track="person.piece.mark-posted-confirm" disabled={!!busy || !isLinkedInUrl(link)} why={!isLinkedInUrl(link) ? "Paste the post's LinkedIn link first." : null} onClick={async () => { if (await run("piece.mark_posted", { ...ids, url: link.trim() }, { done: "Marked as posted" })) { setAsk(null); setLink(""); } }}>Mark as posted</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
