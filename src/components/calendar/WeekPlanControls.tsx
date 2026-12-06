/**
 * Plan and revise the calendar a week at a time (Lital, 19 Oct 2026). Every
 * Monday the following week is planned on its own; "Plan next week" plans the
 * next week without a plan, up to a month ahead, and "Revise this week"
 * rewrites the posts nobody has worked on from a note. Staff and the client's
 * own users can use both. Both only queue work: a request that can't be sent
 * is sent again quietly (calendarRequests.ts), and no error is shown.
 *
 * While a week is being planned or revised, its band says so and where it
 * stands, from the plan as the server has it (Lital, 3 Nov 2026: a status
 * that stays, across reloads and pages). Planning can be stopped while it is
 * on its way, and a finished plan removed, each after a question; the server
 * decides (calendar_stop_plan) and the band shows what it answered.
 */

import { useEffect, useState } from "react";
import { Check, CheckCircle2, Loader2, MoreHorizontal, PenLine, Trash2, Wand2 } from "lucide-react";
import { queueCalendarWork } from "@/lib/calendarRequests";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusPill } from "@/components/ui/hint";
import { NOT_YET, NotYet, useNotYet } from "@/components/ui/not-yet";
import { canRemove, canRevise, canStop, shortDate, type CalendarPlanRow } from "@/lib/calendarPosts";
import { weekPlanView, type PlanStep } from "@/lib/weekPlanStatus";

/** The plan the server answered with, or null when there was no answer. */
const answeredPlan = (data: Record<string, unknown> | null) => (data?.plan && typeof data.plan === "object" ? data.plan as CalendarPlanRow : null);

/** onRequested gets the week being planned and its plan, or nulls when the request didn't go through (the page then shows what the server has). */
export function PlanNextWeekButton({ clientId, week, onRequested }: { clientId: string; week: string | null; onRequested: (week: string | null, plan: CalendarPlanRow | null) => void }) {
  const [busy, setBusy] = useState(false);
  const notYet = useNotYet();
  if (!week) return null;
  const plan = async () => {
    setBusy(true);
    notYet.clear();
    // The week the button names (QA 22 Nov 2026): sent again after a lost reply, it plans that same week, not the one after it.
    const data = await queueCalendarWork({ action: "plan_next_week", client_id: clientId, week });
    setBusy(false);
    if (!data) notYet.say(NOT_YET.start);
    // The week's band shows the planning from here on.
    onRequested(typeof data?.week === "string" ? data.week : null, answeredPlan(data));
  };
  return (
    <>
      <Button size="sm" onClick={plan} disabled={busy}>
        {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1.5" />}
        Plan the week of {shortDate(week)}
      </Button>
      {notYet.line && <NotYet>{notYet.line}</NotYet>}
    </>
  );
}

export function ReviseWeekButton({ plan, onRequested }: { plan: CalendarPlanRow; onRequested: (plan: CalendarPlanRow | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PenLine className="h-3.5 w-3.5 mr-1.5" />
        Revise this week
      </Button>
      <ReviseWeekDialog plan={plan} open={open} onOpenChange={setOpen} onRequested={onRequested} />
    </>
  );
}

/** The note that revises a week; opened from Revise this week (a button, or the week's More menu). */
export function ReviseWeekDialog({ plan, open, onOpenChange, onRequested }: { plan: CalendarPlanRow; open: boolean; onOpenChange: (open: boolean) => void; onRequested: (plan: CalendarPlanRow | null) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const notYet = useNotYet();
  const send = async () => {
    setBusy(true);
    notYet.clear();
    const data = await queueCalendarWork({ action: "revise_week", plan_id: plan.id, note });
    setBusy(false);
    // Not sent: the dialog stays open with the note, ready to send again.
    if (!data) return notYet.say(`${NOT_YET.sent} Your note is kept here.`);
    onOpenChange(false);
    setNote("");
    // The week's band shows the revision from here on.
    onRequested(answeredPlan(data));
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (busy) return; onOpenChange(o); if (!o) notYet.clear(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Revise the week of {shortDate(plan.week_start)}</DialogTitle>
          <DialogDescription>
            Untouched posts are rewritten. Later weeks follow your note too.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          maxLength={2000}
          placeholder="For example: too formal, no emojis on LinkedIn, mention the free trial"
          aria-label="What should change"
        />
        {notYet.line && <NotYet>{notYet.line}</NotYet>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={send} disabled={busy || !note.trim()} why={!note.trim() ? "Say what to change first." : null}>
            {busy && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
            Revise the week
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Where a planning or a revision stands: waiting for a run, then the run writing. */
function PlanSteps({ steps }: { steps: PlanStep[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label="Progress">
      {steps.map((s) => (
        <li
          key={s.label}
          aria-current={s.state === "current" ? "step" : undefined}
          className={`t-badge inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 whitespace-nowrap ${
            s.state === "done"
              ? "border-success/20 bg-success/10 text-success"
              : s.state === "current"
                ? "border-[rgba(185,224,69,0.25)] bg-[rgba(185,224,69,0.10)] text-[#b9e045]"
                : "border-white/[0.08] text-muted-foreground opacity-60"
          }`}
        >
          {s.state === "done" ? <Check className="h-3 w-3" aria-hidden /> : <span className={`inline-block h-1.5 w-1.5 rounded-full bg-current ${s.state === "current" ? "animate-pulse" : ""}`} aria-hidden />}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/**
 * The week's plan in its band: being planned (with Stop planning), being
 * revised, planned or revised (with Revise this week and Remove this week's
 * plan), or stopped. canAct: the client is not archived, so its calendar can
 * be changed. onChanged gets the plan the server answered with, or null when
 * no answer came (the page then reads the plan again).
 */
export function WeekPlanBand({ plan, today, canAct, hasPosts, onChanged }: {
  plan: CalendarPlanRow;
  today: string;
  canAct: boolean;
  hasPosts: boolean;
  onChanged: (plan: CalendarPlanRow | null) => void;
}) {
  const [asking, setAsking] = useState<"stop" | "remove" | null>(null);
  const [revising, setRevising] = useState(false);
  const notYet = useNotYet();
  // QA 22 Nov 2026: a question belongs to the plan as it stood when it was
  // asked. The poll can finish the plan while "Stop planning" is open, and
  // calendar_stop_plan on a finished plan removes it, so a stop question for a
  // plan that is no longer being planned (or a remove question for one that is
  // no longer removable) closes instead of sending.
  const stillApplies = asking === "stop" ? canStop(plan) : asking === "remove" ? canRemove(plan, today) : false;
  useEffect(() => {
    if (asking && !stillApplies) setAsking(null);
  }, [asking, stillApplies]);
  const view = weekPlanView(plan, today);
  if (!view) return null;
  const week = shortDate(plan.week_start);
  const revisable = canAct && canRevise(plan, today);
  const removable = canAct && canRemove(plan, today);

  const stop = async () => {
    if (!stillApplies) return setAsking(null);
    const removing = asking === "remove";
    notYet.clear();
    // QA 2 Dec 2026, C1-01: say which button was pressed, so a stop that reaches
    // a plan which finished meanwhile leaves it planned (calendar_stop_plan's intent).
    const data = await queueCalendarWork({ action: "stop_plan", plan_id: plan.id, intent: removing ? "remove" : "stop" });
    setAsking(null);
    if (!data) notYet.say(removing ? NOT_YET.remove : NOT_YET.stop);
    onChanged(answeredPlan(data));
  };
  const question = (
    <ConfirmDialog
      open={asking !== null && stillApplies}
      onOpenChange={(open) => !open && setAsking(null)}
      title={asking === "remove" ? "Remove this week's plan?" : `Stop planning the week of ${week}?`}
      description={asking === "remove"
        ? "Posts nobody has edited, designed or scheduled leave the calendar. Posts someone worked on stay."
        : "The week goes back to having no plan. You can plan it again later."}
      confirmLabel={asking === "remove" ? "Remove the plan" : "Stop planning"}
      onConfirm={stop}
    />
  );

  if (view.kind === "planning" || view.kind === "revising") {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="status" className="flex flex-wrap items-center gap-2">
          <StatusPill tone="accent" icon={<Loader2 className="animate-spin" aria-hidden />}>{view.line}</StatusPill>
          {view.kind === "revising" && view.note && <p className="t-label max-w-[60ch] break-words">"{view.note}"</p>}
          <PlanSteps steps={view.steps} />
        </div>
        {canAct && canStop(plan) && (
          <Button size="sm" variant="outline" onClick={() => setAsking("stop")}>Stop planning</Button>
        )}
        {notYet.line && <NotYet>{notYet.line}</NotYet>}
        {question}
      </div>
    );
  }

  if (view.kind === "planned" || view.kind === "revised") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span role="status">
          {/* The line wraps rather than ending in an ellipsis: it is the week's status in words. */}
          <StatusPill tone="success" icon={<CheckCircle2 aria-hidden />} className="whitespace-normal">
            {view.line}
          </StatusPill>
        </span>
        {(revisable || removable) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" aria-label="More week actions">
                <MoreHorizontal className="h-4 w-4 mr-1.5" aria-hidden />
                More
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label="Week actions">
              {revisable && (
                <DropdownMenuItem onSelect={() => setRevising(true)}>
                  <PenLine className="h-4 w-4 mr-2" aria-hidden />
                  Revise this week
                </DropdownMenuItem>
              )}
              {revisable && removable && <DropdownMenuSeparator />}
              {removable && (
                <DropdownMenuItem onSelect={() => setAsking("remove")} className="text-destructive focus:text-destructive focus:bg-destructive/10">
                  <Trash2 className="h-4 w-4 mr-2" aria-hidden />
                  Remove this week's plan
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {revisable && <ReviseWeekDialog plan={plan} open={revising} onOpenChange={setRevising} onRequested={onChanged} />}
        {notYet.line && <NotYet>{notYet.line}</NotYet>}
        {question}
      </div>
    );
  }

  // Stopped or removed. With no posts left the week's empty state says it.
  if (!hasPosts) return null;
  return <p className="t-secondary">{view.kind === "removed" ? `${view.line} The posts someone worked on stay.` : view.line}</p>;
}
