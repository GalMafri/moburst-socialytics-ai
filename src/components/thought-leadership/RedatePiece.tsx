/**
 * A piece whose date has passed is given a new one (QA 6 Dec 2026, TLS-02): a small date choice, the team's call
 * (staff only). The date must be after today; the server refuses anything else and a repeat changes nothing.
 */

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { pieceHeadline, todayIso, type TlPiece } from "@/lib/thoughtLeadership";

/** The day after `today`, the earliest date a piece can be given. */
const tomorrowIso = (now = new Date()) => todayIso(new Date(now.getTime() + 86_400_000));

export function RedatePiece({ piece, className }: { piece: TlPiece; className?: string }) {
  const { run, busy } = useTlAction();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const earliest = tomorrowIso();
  const title = pieceHeadline(piece);
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className={cn("self-start", className)} aria-label={`Give a new date to ${title}`} onClick={() => setOpen(true)}>
        <CalendarClock aria-hidden />New date
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) setOpen(false); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Give a new date</DialogTitle>
            <DialogDescription className="line-clamp-2 break-words">{title}</DialogDescription>
          </DialogHeader>
          <Input type="date" value={date} min={earliest} onChange={(e) => setDate(e.target.value)} aria-label="New date" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={!!busy}>Cancel</Button>
            <Button
              disabled={!!busy || date < earliest}
              why={date < earliest ? "Pick a date from tomorrow on." : null}
              onClick={async () => { if (await run("piece.redate", { piece_id: piece.id, planned_for: date }, { done: "New date saved" })) { setOpen(false); setDate(""); } }}
            >
              Save the date
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
