/**
 * What can be done with a piece (spec 7 and 9): draft an idea, ask for new
 * copy or a new image, upload an image, send it to the person or, for the
 * linked person alone, approve it, and mark it as posted. Approval follows
 * the exact version, so the buttons read the piece as the server has it, and
 * waits for an image being made. Paid work shows only while spend is on;
 * Send is only for a person linked to an account.
 */

import { useRef, useState, type ReactNode } from "react";
import { CheckCircle2, ImagePlus, Loader2, PenLine, Send, Sparkles, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { useClientSweep, useTlAction } from "@/hooks/useThoughtLeadership";
import { canApprove, canMarkPosted, firstName, WORKING, type TlPerson, type TlPiece, type TlViewer } from "@/lib/thoughtLeadership";

const MAX_IMAGE = 8 * 1024 * 1024;

const readAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/** Put an idea or a draft aside, after one question. It leaves the plan and the drafts. */
function DiscardButton({ pieceId, disabled, run }: { pieceId: string; disabled: boolean; run: ReturnType<typeof useTlAction>["run"] }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setAsking(true)} disabled={disabled}><Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />Discard</Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Discard this piece?"
        description="It leaves the plan and the drafts."
        confirmLabel="Discard the piece"
        destructive={false}
        onConfirm={async () => { await run("piece.discard", { piece_id: pieceId }); setAsking(false); }}
      />
    </>
  );
}

export function PieceActions({ piece, person, viewer, markPosted = true, onQueued, children }: {
  piece: TlPiece; person: TlPerson; viewer: TlViewer;
  /** False where the editor has its own field for the live link (articles). */
  markPosted?: boolean;
  /** Called when work was queued, so the page looks again until it lands. */
  onQueued?: () => void;
  children?: ReactNode;
}) {
  const { run, busy } = useTlAction();
  const { spend } = useClientSweep(piece.client_id);
  const [ask, setAsk] = useState<"copy" | "posted" | null>(null);
  const [note, setNote] = useState("");
  const [link, setLink] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const first = firstName(person.full_name);
  const ids = { piece_id: piece.id };

  const queue = async (action: "piece.draft" | "piece.new_copy" | "piece.new_image", extra: Record<string, unknown> = {}) => {
    const answer = await run(action, { ...ids, ...extra });
    if (answer?.queued) onQueued?.();
    return answer;
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type) || f.size > MAX_IMAGE) return void toast({ title: "Upload a PNG or JPEG image of at most 8 MB." });
    await run("piece.upload_image", { ...ids, image: await readAsDataUrl(f) });
  };

  if (piece.status === "idea") {
    return (
      <div className="flex flex-wrap gap-2">
        {spend && <Button size="sm" onClick={() => void queue("piece.draft")} disabled={!!busy}><Sparkles className="h-3.5 w-3.5 mr-1.5" aria-hidden />Write the draft</Button>}
        <DiscardButton pieceId={piece.id} disabled={!!busy} run={run} />
      </div>
    );
  }
  if (!WORKING.includes(piece.status)) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {children}
      {spend && <Button size="sm" variant="outline" onClick={() => setAsk("copy")} disabled={!!busy}><PenLine className="h-3.5 w-3.5 mr-1.5" aria-hidden />New copy</Button>}
      {spend && <Button size="sm" variant="outline" onClick={() => void queue("piece.new_image")} disabled={!!busy}><ImagePlus className="h-3.5 w-3.5 mr-1.5" aria-hidden />New image</Button>}
      <Button size="sm" variant="outline" onClick={() => file.current?.click()} disabled={!!busy}><Upload className="h-3.5 w-3.5 mr-1.5" aria-hidden />Upload image</Button>
      <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" aria-label="Image to upload" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      {canApprove(piece, person, viewer) ? (
        <Button size="sm" onClick={() => void run("piece.approve", ids)} disabled={!!busy || piece.image_source === "pending"}><CheckCircle2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />Approve</Button>
      ) : person.user_id && person.user_id !== viewer.id && piece.status === "draft" ? (
        <Button size="sm" onClick={() => void run("piece.send", ids)} disabled={!!busy}><Send className="h-3.5 w-3.5 mr-1.5" aria-hidden />Send to {first}</Button>
      ) : null}
      {markPosted && canMarkPosted(piece, person, viewer) && (
        <Button size="sm" variant="outline" onClick={() => setAsk("posted")} disabled={!!busy}>Mark as posted</Button>
      )}
      <DiscardButton pieceId={piece.id} disabled={!!busy} run={run} />
      {busy && <Loader2 className="h-4 w-4 animate-spin self-center text-[#b1b7c1]" aria-hidden />}

      <Dialog open={ask === "copy"} onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New copy</DialogTitle>
            <DialogDescription>The piece is written again. Say what should change, or leave it empty.</DialogDescription>
          </DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={2000} aria-label="What should change" placeholder="For example: shorter, and open with the number" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(null)} disabled={!!busy}>Cancel</Button>
            <Button disabled={!!busy} onClick={async () => { const a = await queue("piece.new_copy", note.trim() ? { note: note.trim() } : {}); if (a) { setAsk(null); setNote(""); } }}>Write new copy</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={ask === "posted"} onOpenChange={(o) => { if (!o && !busy) setAsk(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Mark as posted</DialogTitle>
            <DialogDescription>Paste the post's link on LinkedIn. The piece moves to Published.</DialogDescription>
          </DialogHeader>
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.linkedin.com/feed/update/..." aria-label="The post's link on LinkedIn" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(null)} disabled={!!busy}>Cancel</Button>
            <Button disabled={!!busy || !link.trim()} onClick={async () => { if (await run("piece.mark_posted", { ...ids, url: link.trim() })) { setAsk(null); setLink(""); } }}>Mark as posted</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
