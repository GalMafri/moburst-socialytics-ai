/**
 * Export PDF on a client's calendar (social team, 2 Dec 2026): staff choose
 * the week on screen or their own dates, and the networks, and get a PDF of
 * the posts with their designs and full copy to send to the client for
 * approval (src/lib/calendarExport.ts). It reads only what the calendar
 * already reads, and only once it is opened. A press that cannot work is
 * held with its reason; nothing here reports a failure.
 */

import { useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { todayIn, type CalendarPostRow } from "@/lib/calendarPosts";
import { PopupBlockedError, calendarExportHtml, exportCountLabel, printCalendarExport } from "@/lib/calendarExport";
import { ExportSelectionFields } from "./ExportSelectionFields";
import { logoOf, useExportSelection } from "./useExportSelection";

export function CalendarExportButton({ clientId, clientName, week, timeZone, posts }: {
  clientId: string;
  clientName: string;
  /** The Monday of the week on screen. */
  week: string;
  timeZone: string;
  /** The calendar's posts, as the page read them. */
  posts: CalendarPostRow[];
}) {
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const s = useExportSelection({ clientId, week, timeZone, posts, open, noNetworkLine: "Check at least one network to export." });
  const { held, doc, from, to } = s;

  const exportNow = () => {
    if (held || !doc) return;
    const html = calendarExportHtml(doc, {
      client: { name: s.client?.name || clientName, ...logoOf(s.client) },
      from,
      to,
      origin: window.location.origin,
      preparedOn: todayIn(timeZone),
      timeZone,
    });
    try {
      printCalendarExport(html);
      setBlocked(false);
      setOpen(false);
      toast.success("Your PDF is ready to save from the print dialog.");
    } catch (err) {
      // The browser kept the print window closed; the dialog says how to let it open.
      console.warn("[calendar export] not opened", err);
      if (err instanceof PopupBlockedError) setBlocked(true);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) { s.reset(); setBlocked(false); }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><FileDown className="h-3.5 w-3.5 mr-1.5" />Export PDF</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="t-h3">Export for client approval</DialogTitle>
          <DialogDescription>A PDF of the posts with their designs and full copy, ready to send to the client.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ExportSelectionFields s={s} idPrefix="export" />

          {!held && doc && <p className="t-body">{exportCountLabel(doc.counts)}</p>}
          <Button className="w-full" onClick={exportNow} disabled={!!held} why={held ? "Choose dates with posts and at least one network first." : null}>
            <FileDown className="h-4 w-4 mr-2" />Export
          </Button>
          {held
            ? <p className="t-secondary">{held}</p>
            : <p className="t-secondary">The PDF opens in a new window. In its print dialog, pick Save as PDF.</p>}
          {blocked && <p role="status" className="t-secondary">Allow pop-ups for this site, then export again.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
