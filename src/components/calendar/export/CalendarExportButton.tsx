/**
 * Export PDF on a client's calendar (social team, 2 Dec 2026): staff choose
 * the week on screen or their own dates, and the networks, and get a PDF of
 * the posts with their designs and full copy to send to the client for
 * approval (src/lib/calendarExport.ts). It reads only what the calendar
 * already reads, and only once it is opened. A press that cannot work is
 * held with its reason; nothing here reports a failure.
 *
 * Since 17 Dec 2026 (Lital) each export also makes an approval link for the
 * same posts, and every post in the PDF links to itself on that page, where
 * the client approves, asks for changes or comments and the calendar sees it.
 * When the link cannot be made in time the PDF is written without it, with
 * the place to tick Approved, as before.
 */

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { todayIn, type CalendarPostRow } from "@/lib/calendarPosts";
import { PopupBlockedError, calendarExportHtml, exportCountLabel, openExportWindow, writeCalendarExport } from "@/lib/calendarExport";
import { approvalUrl } from "@/lib/calendarApproval";
import { invoke } from "./approvalLinkCall";
import { ExportSelectionFields } from "./ExportSelectionFields";
import { logoOf, useExportSelection } from "./useExportSelection";

/** How long the PDF waits for its approval link before it is written without one. */
const LINK_WAIT_MS = 15_000;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no approval link in time")), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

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
  const qc = useQueryClient();

  const makeLink = async (): Promise<string | null> => {
    try {
      const out = await within(invoke({ action: "create", client_id: clientId, date_from: from, date_to: to, platforms: s.chosen, snapshot: doc }), LINK_WAIT_MS);
      if (!out?.link?.token) return null;
      void qc.invalidateQueries({ queryKey: ["calendar-approval-links", clientId] });
      return approvalUrl(window.location.origin, out.link.token);
    } catch (err) {
      console.warn("[calendar export] approval link not made", err);
      return null;
    }
  };

  const exportNow = async () => {
    if (held || !doc) return;
    let win: Window;
    try {
      // Opened on the press itself, before the link is awaited, so the browser lets it open.
      win = openExportWindow();
    } catch (err) {
      // The browser kept the print window closed; the dialog says how to let it open.
      console.warn("[calendar export] not opened", err);
      if (err instanceof PopupBlockedError) setBlocked(true);
      return;
    }
    setBlocked(false);
    const approvalLink = await makeLink();
    const html = calendarExportHtml(doc, {
      client: { name: s.client?.name || clientName, ...logoOf(s.client) },
      from,
      to,
      origin: window.location.origin,
      preparedOn: todayIn(timeZone),
      timeZone,
      approvalLink,
    });
    writeCalendarExport(win, html);
    setOpen(false);
    toast.success(approvalLink
      ? "Your PDF is ready to save from the print dialog. Each post links to the client's approval page."
      : "Your PDF is ready to save from the print dialog, without approval links this time. Send for approval gives the client a link.");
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
          <DialogDescription>A PDF of the posts with their designs and full copy, ready to send to the client. Each post links to the client's approval page, where they approve it, ask for changes or comment.</DialogDescription>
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
