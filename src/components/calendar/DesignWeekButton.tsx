/**
 * The week's design button, in the week band of a client's calendar (Lital,
 * 2 Nov 2026: "one button to design a whole week's posts, on request only,
 * never automatic"). Moburst staff see what a press would design and roughly
 * what it costs, press it, and can stop the rest; everyone sees the week's
 * progress, and how many posts were designed once it is done. Nothing here
 * reports a failure: a press that did not get through is sent again quietly
 * (src/lib/designWeek.ts) and the band shows what the server has.
 */

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, Loader2, Wand2 } from "lucide-react";
import { Hint, StatusPill } from "@/components/ui/hint";
import { toast } from "sonner";
import { NOT_YET, NotYet, useNotYet } from "@/components/ui/not-yet";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { designRequestsQuery, weekRunsQuery } from "@/components/reports/calendar/DesignRequestsContext";
import {
  buttonLabel, designWeek, doneLine, fetchChosenDesigns, filmingLine, postsToDesign, previewLine, previewWeek, progressLine, stopWeek, waitingLine, weekDesignedCount, weekMinutes, weekProgress,
} from "@/lib/designWeek";

export function DesignWeekBand({ clientId, clientName, week, postKeys }: {
  clientId: string; clientName: string | null; week: string;
  /** The week's posts as the calendar shows them, so the band counts the week's designed posts. */
  postKeys?: string[];
}) {
  const { isMoburstStaff } = useAuth();
  const qc = useQueryClient();
  const { data: runs = [] } = useQuery(weekRunsQuery(clientId));
  // The week's newest run (runs come newest first).
  const run = runs.find((r) => r.week_start === week) ?? null;
  const { data: requests = [] } = useQuery(designRequestsQuery(clientId, run?.status === "running"));
  const requestById = new Map(requests.map((r) => [r.id, r]));
  const progress = run ? weekProgress(run, requestById) : null;
  // The week's posts with a chosen design. Under "post-iterations", so every change to a design reads it again.
  const { data: chosen = [] } = useQuery({
    queryKey: ["post-iterations", clientId, "week-designed", week, postKeys ?? []],
    enabled: !!postKeys?.length,
    queryFn: () => fetchChosenDesigns(clientId, postKeys!),
  });
  // What a press would design, for staff; asked again as the week moves on.
  const { data: preview } = useQuery({
    queryKey: ["design-week-preview", clientId, week, run?.id ?? null, run?.status ?? null, run?.posts.length ?? 0, progress?.ready ?? 0],
    enabled: isMoburstStaff,
    queryFn: () => previewWeek(clientId, week),
  });
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // What the band says when a press got no answer (it was sent again quietly first).
  const notYet = useNotYet();

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["design-week-runs", clientId] });
    void qc.invalidateQueries({ queryKey: ["design-requests", clientId] });
    void qc.invalidateQueries({ queryKey: ["design-week-preview", clientId, week] });
  };

  const weekCounts = preview && !preview.code ? preview.counts : undefined;
  // Videos whose price could not be read are left out of this run, quietly (no on-screen notes, Lital 26 Nov 2026): the server logs why.
  const unpriced = !!preview?.price_unavailable && (weekCounts?.video ?? 0) > 0;
  const counts = weekCounts && unpriced ? { ...weekCounts, video: 0 } : weekCounts;
  const n = postsToDesign(counts);
  const minutes = counts ? weekMinutes(counts, requests) : 0;
  const credits = preview?.credits ?? 0;
  const offered = isMoburstStaff && !!counts && n > 0;
  const stoppable = isMoburstStaff && run?.status === "running" && run.posts.some((p) => p.state === "queued");
  const active = !!progress?.active;
  const designed = active ? 0 : weekDesignedCount(runs, week, requestById, chosen, postKeys);
  const filming = offered ? filmingLine(counts!.filming) : null;
  const waiting = isMoburstStaff && preview?.code === "not_set_up" ? waitingLine(preview.waiting_for, preview.client_name ?? clientName) : null;

  const press = async () => {
    if (!counts) return;
    setBusy(true);
    notYet.clear();
    const started = await designWeek({
      clientId, week,
      estimate: { posts: n, single: counts.single, story: counts.story ?? 0, carousel: counts.carousel, video: counts.video, credits, credits_per_clip: preview?.credits_per_clip ?? null, minutes },
    });
    setBusy(false);
    if (!started) notYet.say(NOT_YET.start);
    if (started?.run) {
      toast.success("Designing this week's posts", { description: "Each post shows where it stands on its card." });
    }
    refresh();
  };
  const stop = async () => {
    if (!run) return;
    notYet.clear();
    const stopped = await stopWeek(run.id);
    if (!stopped) notYet.say(NOT_YET.stop);
    if (stopped) toast.success("The rest of this week won't be designed", { description: "Posts already being designed finish." });
    refresh();
  };

  if (!active && !designed && !waiting && !offered && !notYet.line) return null;

  const previewLines = offered ? [previewLine(counts!, credits, minutes), filming].filter((l): l is string => !!l) : [];

  return (
    <div className="flex flex-wrap items-center gap-2">
      {active && progress && (
        <span role="status">
          <StatusPill tone="accent" icon={<Loader2 className="animate-spin" aria-hidden />}>{progressLine(progress)}</StatusPill>
        </span>
      )}
      {designed > 0 && (
        <StatusPill tone="success" icon={<CheckCircle2 aria-hidden />}>
          {doneLine(designed, isMoburstStaff && run && preview?.run_id === run.id ? preview.credits_used : null)}
        </StatusPill>
      )}
      {waiting && (
        <StatusPill tone="warning" icon={<Clock aria-hidden />} className="whitespace-normal">
          {waiting}
        </StatusPill>
      )}
      {notYet.line && <NotYet>{notYet.line}</NotYet>}
      {offered && (
        <>
          {/* What a press would design is the button's tooltip, on hover and on focus. */}
          <Hint text={<span className="block space-y-1">{previewLines.map((line) => <span key={line} className="block">{line}</span>)}</span>}>
            <Button size="sm" variant="outline" onClick={press} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1.5" />}
              {buttonLabel(n)}
            </Button>
          </Hint>
        </>
      )}
      {stoppable && (
        <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
          Stop designing the rest
        </Button>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Stop designing the rest of this week?"
        description="Posts not started stay without a design. Posts already in progress finish."
        confirmLabel="Stop the rest"
        onConfirm={async () => { setConfirming(false); await stop(); }}
      />
    </div>
  );
}
