/**
 * The box Regenerate opens in place, on a post's Copy (or Message) tab and
 * its Design tab (notes on regenerate, Lital 3 Nov 2026): "What should
 * change? (optional)", with Regenerate and Cancel. An empty box regenerates
 * as before. A regeneration that does not start keeps the note here, with a
 * line that says so. A design's box also offers the logo spot for that design
 * (team sync, 2 Dec 2026).
 */

import { useEffect, useId, useRef } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LOGO_SPOT_CHOICES, NOTE_MAX } from "@/lib/postNotes";
import { trackSub } from "@/lib/trackSub";

export function NoteBox({ value, onChange, onSubmit, onCancel, busy, kept, placeholder, logoSpot, track }: {
  value: string;
  onChange: (note: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  busy: boolean;
  /** Said when the last press did not start, e.g. "Not rewritten yet. Your note is kept here." */
  kept?: string | null;
  placeholder?: string;
  /**
   * A design's box only (team sync, 2 Dec 2026): where the logo goes on this design, "" for Client setup's spot.
   * Client setup's own spot is not changed by it.
   */
  logoSpot?: { value: string; onChange: (spot: string) => void };
  /** The fixed telemetry name of this box, such as "post.copy.note"; its buttons add their own word. */
  track?: string;
}) {
  const id = useId();
  const spotId = useId();
  // The box opens under the copy or the design, often below the fold of the
  // panel: it brings itself, Regenerate and Cancel into view when it opens.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, []);
  return (
    <div ref={box} className="glass-inner p-inner space-y-2 scroll-mb-6">
      <Label htmlFor={id}>What should change? (optional)</Label>
      <Textarea
        id={id}
        rows={3}
        maxLength={NOTE_MAX}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="text-sm"
        autoFocus
      />
      {logoSpot && (
        <div className="flex items-center gap-2 flex-wrap">
          <Label htmlFor={spotId}>Logo spot for this design</Label>
          <select
            id={spotId}
            value={logoSpot.value}
            onChange={(e) => logoSpot.onChange(e.target.value)}
            disabled={busy}
            className="h-9 input-glass rounded-xl text-white px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/30"
          >
            {LOGO_SPOT_CHOICES.map((c) => <option key={c.value} value={c.value} className="bg-popover text-popover-foreground">{c.label}</option>)}
          </select>
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        <Button data-track={trackSub(track, "regenerate")} size="sm" onClick={onSubmit} disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1.5" />}
          {busy ? "Regenerating..." : "Regenerate"}
        </Button>
        <Button data-track={trackSub(track, "cancel")} size="sm" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        {kept && <span role="status" className="t-secondary">{kept}</span>}
      </div>
    </div>
  );
}

/** What a note taught the brand, under the regeneration it made, with Undo when there is something to take back. */
export function LearnedNote({ text, onUndo, undoing, notUndone }: { text: string; onUndo?: () => void; undoing?: boolean; notUndone?: boolean }) {
  return (
    <p role="status" className="t-secondary">
      {text}
      {onUndo && (
        <>
          {" "}
          <button data-track="post.note.undo" type="button" onClick={onUndo} disabled={undoing} className="underline underline-offset-2 hover:!text-white disabled:opacity-60">
            Undo
          </button>
        </>
      )}
      {/* QA 22 Nov 2026: an Undo that did not get through says so, and Undo stays to press again. */}
      {notUndone && !undoing && <> Not undone yet.</>}
    </p>
  );
}
