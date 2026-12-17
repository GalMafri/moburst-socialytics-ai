/**
 * Send for approval on a client's calendar (Lital, 17 Dec 2026; design:
 * docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md).
 *
 * Staff choose the week on screen or other dates and the networks, as for the
 * PDF, and get a private link to send the client. The client approves each post,
 * asks for changes, or comments on the link's page with no sign-in, and the
 * answers show on the posts here. The dialog lists the client's links with how
 * each stands, to copy one again or close it.
 */

import { useState } from "react";
import { Link2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NOT_YET, NotYet, useNotYet } from "@/components/ui/not-yet";
import { useCopy } from "@/hooks/useCopy";
import type { CalendarPostRow } from "@/lib/calendarPosts";
import { exportCountLabel, rangeLabel } from "@/lib/calendarExport";
import { approvalUrl, linkSummary, shortDay, type FeedbackRow, type LinkRow } from "@/lib/calendarApproval";
import { ExportSelectionFields } from "./ExportSelectionFields";
import { useExportSelection } from "./useExportSelection";

const LINK_COLUMNS = "id, client_id, token, date_from, date_to, platforms, created_by, created_at, expires_at, closed_at, snapshot";
const FEEDBACK_COLUMNS = "id, link_id, client_id, post_key, kind, comment, author_name, created_at";

/** A refusal that carries the function's own line for the person (400, 403, 404), read from its answer. */
class Refused extends Error {
  line: string | null;
  constructor(line: string | null) { super(line ?? "refused"); this.line = line; }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- supabase-js puts the Response on error.context.
async function refusalOf(error: any): Promise<Refused> {
  const ctx = error?.context;
  const status = typeof ctx?.status === "number" ? ctx.status : null;
  let line: string | null = null;
  try {
    const res = typeof ctx?.clone === "function" ? ctx.clone() : ctx;
    const body = typeof res?.json === "function" ? await res.json() : null;
    if (body && typeof body.error === "string") line = body.error;
  } catch {
    line = null;
  }
  return new Refused(status === 400 || status === 403 || status === 404 ? line : null);
}

async function invoke(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("calendar-approval", { body });
  if (error) throw await refusalOf(error);
  return data as { ok?: boolean; link?: { id: string; token: string; expires_at: string } };
}

function CopyLink({ url, track }: { url: string; track: string }) {
  const { copied, line, copy } = useCopy();
  return (
    <>
      <Button size="sm" variant="outline" data-track={track} onClick={() => copy(() => navigator.clipboard.writeText(url))}>
        {copied ? "Copied" : "Copy link"}
      </Button>
      {line && <NotYet>{line}</NotYet>}
    </>
  );
}

const STATE_LINE = { open: "Open", closed: "Closed", expired: "Expired" } as const;

function LinkItem({ link, feedback, onClosed }: { link: LinkRow; feedback: FeedbackRow[]; onClosed: () => Promise<void> }) {
  const { line, say, clear } = useNotYet();
  const sum = linkSummary(link, feedback, new Date());
  const close = async () => {
    clear();
    try {
      await invoke({ action: "close", link_id: link.id });
      await onClosed();
    } catch (err) {
      console.warn("[approval link] not closed", err);
      say(NOT_YET.closed);
    }
  };
  return (
    <li className="space-y-1.5 rounded-[8px] border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="t-subhead">{rangeLabel(link.date_from, link.date_to)}</p>
        <span className="t-secondary">{STATE_LINE[sum.state]}</span>
      </div>
      <p className="t-body">{`${sum.approved} approved, ${sum.changes} asked for changes, ${sum.waiting} waiting`}</p>
      <p className="t-secondary">
        {`Sent ${shortDay(link.created_at)}`}
        {sum.lastAnswer ? ` · Last answer ${shortDay(sum.lastAnswer)}` : " · No answers yet"}
      </p>
      {sum.state === "open" && (
        <div className="flex flex-wrap items-center gap-2">
          <CopyLink url={approvalUrl(window.location.origin, link.token)} track="approval.link-copy" />
          <Button size="sm" variant="ghost" data-track="approval.link-close" onClick={close}>Close link</Button>
        </div>
      )}
      {line && <NotYet>{line}</NotYet>}
    </li>
  );
}

export function SendForApprovalButton({ clientId, clientName, week, timeZone, posts }: {
  clientId: string;
  clientName: string;
  /** The Monday of the week on screen. */
  week: string;
  timeZone: string;
  /** The calendar's posts, as the page read them. */
  posts: CalendarPostRow[];
}) {
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const { line, say, clear } = useNotYet();
  const qc = useQueryClient();
  const s = useExportSelection({ clientId, week, timeZone, posts, open, noNetworkLine: "Check at least one network." });
  const { held, doc, from, to } = s;

  const linksKey = ["calendar-approval-links", clientId];
  const links = useQuery({
    queryKey: linksKey,
    enabled: open,
    queryFn: async () => {
      const [l, f] = await Promise.all([
        supabase.from("calendar_approval_links").select(LINK_COLUMNS).eq("client_id", clientId).order("created_at", { ascending: false }).limit(20),
        supabase.from("calendar_approval_feedback").select(FEEDBACK_COLUMNS).eq("client_id", clientId).order("created_at", { ascending: false }).limit(2000),
      ]);
      if (l.error) throw l.error;
      if (f.error) throw f.error;
      return { links: (l.data ?? []) as unknown as LinkRow[], feedback: (f.data ?? []) as unknown as FeedbackRow[] };
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: linksKey });

  const create = async () => {
    if (held || !doc) return;
    clear();
    try {
      const out = await invoke({ action: "create", client_id: clientId, date_from: from, date_to: to, platforms: s.chosen, snapshot: doc });
      if (!out?.link?.token) throw new Error("no link in the answer");
      setMade(approvalUrl(window.location.origin, out.link.token));
      await refresh();
    } catch (err) {
      console.warn("[approval link] not made", err);
      say((err instanceof Refused && err.line) || NOT_YET.made);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) { s.reset(); setMade(null); clear(); }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" data-track="approval.open"><Link2 className="h-3.5 w-3.5 mr-1.5" />Send for approval</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="t-h3">Send for approval</DialogTitle>
          <DialogDescription>
            {`A private link for ${clientName}: they approve each post, ask for changes or comment, with no sign-in. Their answers show on the posts here.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ExportSelectionFields s={s} idPrefix="approval" />

          {!held && doc && <p className="t-body">{exportCountLabel(doc.counts)}</p>}
          <Button className="w-full" data-track="approval.create" onClick={create} disabled={!!held} why={held}>
            <Link2 className="h-4 w-4 mr-2" />Create link
          </Button>
          {held && <p className="t-secondary">{held}</p>}
          {line && <NotYet>{line}</NotYet>}

          {made && (
            <div className="space-y-2">
              <p className="t-subhead">Send this link to the client</p>
              <div className="flex items-center gap-2">
                <Input readOnly value={made} aria-label="Approval link" onFocus={(e) => e.currentTarget.select()} />
                <CopyLink url={made} track="approval.copy" />
              </div>
              <p className="t-secondary">It stays open for 30 days, or until you close it.</p>
            </div>
          )}

          {(links.data?.links.length ?? 0) > 0 && (
            <div className="space-y-2">
              <p className="t-subhead">Links sent</p>
              <ul className="space-y-2">
                {links.data!.links.map((l) => (
                  <LinkItem key={l.id} link={l} feedback={links.data!.feedback} onClosed={refresh} />
                ))}
              </ul>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
