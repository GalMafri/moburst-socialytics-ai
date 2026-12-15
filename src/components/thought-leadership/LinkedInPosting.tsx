/**
 * Posting straight to a person's LinkedIn (2 Dec 2026, the LinkedAI app).
 * Nothing here shows while the LinkedIn app is not set up, or while the
 * connection cannot be read (useTlLinkedIn says not available).
 *
 * Post to LinkedIn leads on a post the person approved at its current
 * version, for staff and for the person themselves. Its confirm shows exactly
 * what goes out, the words and the image, and says it is public. When it
 * cannot work it is held with its reason (not connected, out of date, the
 * wrong account signed in, already under way). Articles never show it: they
 * keep the copy and LinkedIn's own article editor.
 *
 * The person's page connects and disconnects from its More menu
 * (LinkedInMenuItems), and says once when a connection landed.
 */

import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Link2Off, Loader2, Send } from "lucide-react";
import { PlatformIcon } from "@/lib/platform-config";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/use-toast";
import { tlImageUrl, useTlAction, type TlLinkedIn } from "@/hooks/useThoughtLeadership";
import { firstName, isCompanyPage, postPlain, type TlPerson, type TlPiece, type TlViewer } from "@/lib/thoughtLeadership";
import { HeldButton } from "./Held";

/** Whether this viewer may connect, disconnect and post for the person: staff, or the person themselves. */
export const actsForLinkedIn = (person: Pick<TlPerson, "user_id">, viewer: TlViewer) => viewer.staff || (!!person.user_id && person.user_id === viewer.id);

/** Whether Post to LinkedIn shows on this piece: a post approved at its current version, with the LinkedIn app set up. */
export function offersLinkedInPost(piece: TlPiece, person: TlPerson, viewer: TlViewer, li: TlLinkedIn): boolean {
  return li.available && piece.kind === "post" && piece.status === "approved" && !!piece.current_version_id
    && piece.approved_version_id === piece.current_version_id && !!person.user_id && actsForLinkedIn(person, viewer);
}

/** Why Post to LinkedIn cannot work right now, or null when it can. */
export function linkedInHold(piece: TlPiece, person: TlPerson, li: TlLinkedIn): string | null {
  if (!li.available) return null;
  const first = firstName(person.full_name);
  const hold = li.holds[piece.id];
  if (hold === "posting") return "Posting to LinkedIn now.";
  if (hold === "unknown") return `This may already be on LinkedIn. Check ${first}'s profile, then use Mark as posted.`;
  if (!li.connected) {
    if (li.refused === "wrong_account") return `The LinkedIn account that signed in was not ${first}'s. Connect with ${first}'s own account.`;
    if (li.expired) return `${first}'s LinkedIn connection has run out. Connect it again from ${first}'s page.`;
    return `Connect ${first}'s LinkedIn first, from ${first}'s page.`;
  }
  if (piece.image_source === "pending") return "The image is still being made.";
  return null;
}

export function PostToLinkedIn({ piece, person, li }: { piece: TlPiece; person: TlPerson; li: TlLinkedIn }) {
  const { run, busy } = useTlAction();
  const [asking, setAsking] = useState(false);
  const why = linkedInHold(piece, person, li);
  const name = person.full_name || person.linkedin_slug;
  const image = tlImageUrl(piece.image_path);
  return (
    <>
      <HeldButton data-track="person.piece.post-linkedin" size="sm" why={why} disabled={!!busy} onClick={() => setAsking(true)}>
        <PlatformIcon platform="linkedin" />Post to LinkedIn
      </HeldButton>
      <Dialog open={asking} onOpenChange={(o) => { if (!o && !busy) setAsking(false); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Post to LinkedIn</DialogTitle>
            <DialogDescription>{`This publishes publicly on ${name}'s LinkedIn now, exactly as shown here.`}</DialogDescription>
          </DialogHeader>
          <div className="glass-inner space-y-3 p-inner">
            {image && <img src={image} alt="The post's image" className="h-auto w-full rounded-[8px]" />}
            <p className="t-body whitespace-pre-wrap break-words">{postPlain(piece)}</p>
          </div>
          <DialogFooter>
            <Button data-track="person.piece.post-linkedin-cancel" variant="outline" onClick={() => setAsking(false)} disabled={!!busy}>Cancel</Button>
            <Button
              data-track="person.piece.post-linkedin-confirm"
              disabled={!!busy || !!linkedInHold(piece, person, li)}
              why={linkedInHold(piece, person, li)}
              onClick={async () => { if (await run("piece.post_linkedin", { piece_id: piece.id, version_id: piece.current_version_id }, { done: "Posting to LinkedIn now" })) setAsking(false); }}
            >
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}Post now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Connect or disconnect the person's LinkedIn, for the person's More menu; nothing while LinkedIn is not set up. */
export function LinkedInMenuItems({ person, viewer, li, onDisconnect }: { person: TlPerson; viewer: TlViewer; li: TlLinkedIn; onDisconnect: () => void }) {
  const { run, busy } = useTlAction();
  if (!li.available || !actsForLinkedIn(person, viewer)) return null;
  const connect = async () => {
    const a = await run("linkedin.connect", { person_id: person.id, return_origin: location.origin });
    if (typeof a?.authorize_url === "string") location.assign(a.authorize_url);
  };
  return (
    <>
      {/* A company page is written as the company: no member's sign-in is connected to it (QA 8 Dec 2026, B8-05). */}
      {!li.connected && !isCompanyPage(person) && (
        <DropdownMenuItem data-track="person.linkedin-connect" disabled={!!busy} onSelect={() => void connect()}><PlatformIcon platform="linkedin" className="h-4 w-4 mr-2" />Connect LinkedIn</DropdownMenuItem>
      )}
      {(li.connected || li.expired) && (
        <DropdownMenuItem data-track="person.linkedin-disconnect" onSelect={onDisconnect}><Link2Off className="h-4 w-4 mr-2" aria-hidden />Disconnect LinkedIn</DropdownMenuItem>
      )}
    </>
  );
}

export function DisconnectLinkedIn({ person, open, onOpenChange }: { person: TlPerson; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { run } = useTlAction();
  const first = firstName(person.full_name);
  return (
    <ConfirmDialog
      track="person.linkedin-disconnect-dialog"
      open={open}
      onOpenChange={onOpenChange}
      title={`Disconnect ${first}'s LinkedIn?`}
      description={`Posting to ${first}'s LinkedIn stops until it is connected again. Nothing already posted changes.`}
      confirmLabel="Disconnect"
      destructive={false}
      onConfirm={async () => { await run("linkedin.disconnect", { person_id: person.id }); onOpenChange(false); }}
    />
  );
}

/** LinkedIn's sign-in lands back on the person's page with ?linkedin=: a connection is said once; a refusal holds Post to LinkedIn with its reason instead. */
export function useLinkedInReturn() {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const outcome = params.get("linkedin");
  useEffect(() => {
    if (!outcome) return;
    void qc.invalidateQueries({ queryKey: ["tl", "linkedin"] });
    if (outcome === "connected") toast({ title: "LinkedIn connected" });
    else console.warn("[thought leadership] LinkedIn not connected:", params.get("reason") || "no reason given");
    const next = new URLSearchParams(params);
    next.delete("linkedin");
    next.delete("reason");
    setParams(next, { replace: true });
  }, [outcome, params, qc, setParams]);
}
