/**
 * A client's content calendar, its own tab (Lital, 12 and 13 Oct): every
 * planned post on its date, week by week. Each week is planned once (Lital,
 * 19 Oct): every Monday for the following week, or with "Plan next week",
 * and "Revise this week" rewrites what nobody has worked on. Every active
 * client can be planned, with nothing to set up first. The team adds
 * posts at any time, and each post's design is prepared and can be
 * regenerated from the post's current copy. Once a week's plan is ready,
 * staff can design the whole week with one press (DesignWeekBand, 2 Nov).
 *
 * The week band shows its plan as the server has it (WeekPlanBand, 3 Nov):
 * being planned or revised and where it stands, planned, or stopped. While
 * any week is on its way the page looks again every ten seconds, quietly: a
 * look that does not answer keeps what the page already shows. Another week
 * on its way is named in the band, one press from it.
 */

import { useEffect, useMemo, useRef } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/hint";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { ContentIdeasTab } from "@/components/reports/calendar/ContentIdeasTab";
import { ClientFeedbackBar } from "@/components/reports/calendar/ClientFeedbackBar";
import { NewPostDialog } from "@/components/calendar/NewPostDialog";
import { ClientPicker, WeekNav } from "@/components/calendar/CalendarHeaderControls";
import { PlanNextWeekButton, WeekPlanBand } from "@/components/calendar/WeekPlanControls";
import { DesignWeekBand } from "@/components/calendar/DesignWeekButton";
import { CalendarExportButton } from "@/components/calendar/export/CalendarExportButton";
import { SendForApprovalButton } from "@/components/calendar/export/SendForApprovalButton";
import { CLIENT_CONTEXT_COLUMNS, buildClientContext } from "@/lib/clientContext";
import { addDays, calendarPlatforms, mergePlan, mondayOf, nextPlannableWeek, postedPlatforms, shortDate, weekBoard, type CalendarPlanRow, type CalendarPostRow } from "@/lib/calendarPosts";
import { readAll } from "@/lib/readAll";
import { weekPlanView } from "@/lib/weekPlanStatus";
import { thisWeek as thisWeekWindow, weekFromParam } from "@/lib/weekWindow";

const inFlight = (p: CalendarPlanRow) => p.status === "queued" || p.status === "planning" || !!p.pending_revision;

export default function ClientCalendar() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { isMoburstStaff } = useAuth();
  const qc = useQueryClient();

  const client = useQuery({
    queryKey: ["calendar-client", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select(`${CLIENT_CONTEXT_COLUMNS}, archived_at`).eq("id", id!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const plans = useQuery({
    queryKey: ["calendar-plans", id],
    enabled: !!id,
    // While a week is being planned or revised, look again every 10 seconds.
    refetchInterval: (q) => ((q.state.data as CalendarPlanRow[] | undefined)?.some(inFlight) ? 10_000 : false),
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.from("calendar_plans" as never) as any)
        .select("id, client_id, week_start, status, trigger, error, pending_revision, revisions, ready_at, created_at, claimed_at, canceled_at")
        .eq("client_id", id)
        .order("week_start");
      if (error) throw error;
      return (data || []) as CalendarPlanRow[];
    },
  });
  const busy = (plans.data ?? []).some(inFlight);
  const posts = useQuery({
    queryKey: ["calendar-posts", id],
    enabled: !!id,
    refetchInterval: busy ? 10_000 : false,
    // Every post, page by page until a short page comes back: one read answers at most 1,000 rows.
    queryFn: () => readAll<CalendarPostRow>((from, to) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from("calendar_posts" as never) as any)
        .select("*")
        .eq("client_id", id)
        .order("post_date")
        .order("id")
        .range(from, to)),
  });
  // The client's connected networks, for the networks its calendar offers.
  const profiles = useQuery({
    queryKey: ["calendar-sprout-profiles", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("sprout_profiles").select("network_type").eq("client_id", id!).eq("is_active", true);
      if (error) throw error;
      return (data ?? []).map((p) => p.network_type as string).filter(Boolean);
    },
  });

  // A plan that changes state (its posts written, a revision done, a plan stopped) has the week's posts read again at once.
  const planStates = (plans.data ?? []).map((p) => `${p.id}:${p.status}:${p.pending_revision ? 1 : 0}:${p.revisions?.length ?? 0}`).join("|");
  const seenStates = useRef<string | null>(null);
  useEffect(() => {
    if (seenStates.current !== null && seenStates.current !== planStates) void qc.invalidateQueries({ queryKey: ["calendar-posts", id] });
    seenStates.current = planStates;
  }, [planStates, qc, id]);

  const clientContext = buildClientContext(client.data as Record<string, unknown> | null, id);
  // "This week" is Monday to Sunday in the client's time zone, the one
  // definition the dashboard counts too (src/lib/weekWindow.ts).
  const current = thisWeekWindow(clientContext.timezone);
  const today = current.today;
  const week = weekFromParam(params.get("week"), today);
  const thisWeek = current.start;
  const all = posts.data ?? [];
  const inWeek = all.filter((p) => p.post_date >= week && p.post_date <= addDays(week, 6));
  const board = useMemo(() => weekBoard(inWeek, week), [inWeek, week]);
  const nextPlanned = all.find((p) => p.post_date > addDays(week, 6));
  const prevPlanned = [...all].reverse().find((p) => p.post_date < week);
  // The networks come from the client's own data: what it is set up for, its connected profiles and what is already on its calendar.
  // The filter offers only the networks that have posts this week.
  const platforms = calendarPlatforms({ primary: clientContext.primary_platforms, profiles: profiles.data, posted: all.map((p) => p.platform) });
  const filterPlatforms = postedPlatforms(inWeek);
  const languages = [...new Set(all.map((p) => p.language).filter(Boolean))] as string[];
  // QA 22 Nov 2026: `post` and `tab` say which post to open on arriving from a
  // link, once. Carried along to another week, they reopened that post's
  // panel every time its week came back (the board is mounted per week), so
  // moving to a week leaves them behind.
  const goTo = (monday: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set("week", monday); next.delete("post"); next.delete("tab"); return next; }, { replace: false });

  // Opened from the all-clients view: the post to open, by id.
  const openPostId = params.get("post");
  const openPostKey = openPostId ? all.find((p) => p.id === openPostId)?.post_key : undefined;

  // A design progress card's Open for a post in another week: go to that week and open the post's Design tab.
  const openElsewhere = (postKey: string) => {
    const there = all.find((p) => p.post_key === postKey);
    if (!there) return;
    setParams((prev) => { const next = new URLSearchParams(prev); next.set("week", mondayOf(there.post_date)); next.set("post", there.id); next.set("tab", "design"); return next; }, { replace: false });
  };

  // The client's answers bar: go to the post's week and open it.
  const openFeedbackPost = (post: { id: string; post_date: string }) =>
    setParams((prev) => { const next = new URLSearchParams(prev); next.set("week", mondayOf(post.post_date)); next.set("post", post.id); next.delete("tab"); return next; }, { replace: false });
  // The panel closed: the link no longer asks for the post, so the same post can be opened again from the bar.
  const letGoOfPost = () => setParams((prev) => { const next = new URLSearchParams(prev); next.delete("post"); next.delete("tab"); return next; }, { replace: true });

  const weekPlan = (plans.data ?? []).find((p) => p.week_start === week) ?? null;
  const planOnItsWay = !!weekPlan && (weekPlan.status === "queued" || weekPlan.status === "planning");
  const nextWeek = plans.data ? nextPlannableWeek(plans.data, today) : null;
  const refresh = () => { void plans.refetch(); void posts.refetch(); };
  // The plan the server answered with goes on screen at once, then everything is read again.
  const planChanged = (plan: CalendarPlanRow | null) => {
    if (plan) qc.setQueryData<CalendarPlanRow[]>(["calendar-plans", id], (old) => mergePlan(old, plan));
    refresh();
  };
  // Every client that isn't archived can be planned and revised, by staff and by the client's own users.
  const active = !!client.data && !(client.data as { archived_at?: string | null }).archived_at;
  const planButton = id && active ? <PlanNextWeekButton clientId={id} week={nextWeek} onRequested={(w, plan) => { if (w) goTo(w); planChanged(plan); }} /> : null;
  const planView = weekPlanView(weekPlan, today);
  // A stopped or removed plan (a canceled one, or a failed one with nothing to plan from) says so in the empty state, not in the band.
  const stoppedView = planView?.kind === "stopped" || planView?.kind === "removed";
  const showPlanBand = !!weekPlan && !!planView && (!stoppedView || inWeek.length > 0);
  // A week planned or revised while another is shown.
  const elsewhere = (plans.data ?? []).filter((p) => p.week_start !== week && inFlight(p));
  // A week whose plan was stopped or removed says so while it is empty, and offers planning it again.
  const stoppedLine = stoppedView ? planView?.line ?? null : null;
  // The week's posts can be designed with one press once its plan is ready.
  const designable = !!id && active && weekPlan?.status === "ready";
  // A look again that did not answer keeps what the page already shows; only a first read that did not answer waits on it.
  const unread = [client, posts, plans, profiles].find((q) => q.isError && q.data === undefined);

  return (
    <AppLayout
      title="Calendar"
      description="Plan, design and schedule posts."
      actions={id ? (
        <>
          {isMoburstStaff && <ClientPicker value={id} week={week} />}
          {planButton}
          {isMoburstStaff && !!client.data && <NewPostDialog clientId={id} platforms={platforms} defaultDate={week > today ? week : today} onCreated={(d) => goTo(mondayOf(d))} />}
          {isMoburstStaff && !!client.data && <CalendarExportButton clientId={id} clientName={clientContext.client_name} week={week} timeZone={clientContext.timezone} posts={all} />}
          {isMoburstStaff && !!client.data && <SendForApprovalButton clientId={id} clientName={clientContext.client_name} week={week} timeZone={clientContext.timezone} posts={all} />}
        </>
      ) : undefined}
    >
      {client.isLoading || posts.isLoading || plans.isLoading || profiles.isLoading ? (
        <Loading label="Loading the calendar" />
      ) : unread ? (
        <LoadRetry context="calendar" error={unread.error} onRetry={() => { void client.refetch(); void profiles.refetch(); refresh(); }} />
      ) : !client.data ? (
        // The read answered with no row: a client that does not exist or that this viewer cannot see. No week is drawn for it.
        <EmptyState icon={CalendarDays} title="That client is not available" description="It may have been deleted, or your account may not have access to it." />
      ) : (
        <div className="space-y-section">
          <WeekNav week={week} thisWeek={thisWeek} posts={inWeek} onGo={goTo}>
            {(showPlanBand || designable || elsewhere.length > 0) && (
              <>
                {showPlanBand && <WeekPlanBand plan={weekPlan!} today={today} canAct={active} hasPosts={inWeek.length > 0} onChanged={planChanged} />}
                {designable && <DesignWeekBand clientId={id!} clientName={clientContext.client_name ?? null} week={week} postKeys={inWeek.map((p) => p.post_key)} />}
                {elsewhere.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => goTo(p.week_start)}
                    className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <StatusPill tone="accent" icon={<Loader2 className="animate-spin" aria-hidden />} className="hover:bg-[rgba(185,224,69,0.16)] transition-colors cursor-pointer">
                      {weekPlanView(p, today)?.line}
                    </StatusPill>
                  </button>
                ))}
              </>
            )}
          </WeekNav>

          {/* What the client answered on their approval links since the person last looked (staff). */}
          {isMoburstStaff && id && <ClientFeedbackBar clientId={id} posts={all} onOpen={openFeedbackPost} />}

          {/* The board's frame is there for every week, so design progress stays on screen on a week with no posts. */}
          <ContentIdeasTab
            key={week}
            mode="calendar"
            contentCalendar={board}
            aiAnalysis={null}
            sproutPerformance={null}
            clientContext={clientContext}
            clientId={id}
            clientTimezone={clientContext.timezone}
            availablePlatforms={filterPlatforms}
            availableLanguages={languages}
            openPostKey={openPostKey}
            openPostTab={params.get("tab") === "design" ? "design" : undefined}
            onOpenElsewhere={openElsewhere}
            onPanelClosed={openPostId ? letGoOfPost : undefined}
            empty={inWeek.length > 0 ? undefined : (
            <EmptyState
              icon={CalendarDays}
              title="No posts planned for this week"
              description={planOnItsWay
                ? "This week's plan is on its way."
                : stoppedLine
                  ? `${stoppedLine}${nextWeek === week && planButton ? " You can plan it again now." : ""}`
                  : nextWeek === week && planButton
                    ? "This week has no plan yet."
                    : nextPlanned ? "The next planned posts are in a later week." : "Posts appear here once this week is planned."}
              action={!planOnItsWay && nextWeek === week && planButton ? planButton : nextPlanned ? (
                <Button size="sm" variant="outline" onClick={() => goTo(mondayOf(nextPlanned.post_date))}>
                  Go to the week of {shortDate(mondayOf(nextPlanned.post_date))}
                </Button>
              ) : prevPlanned ? (
                <Button size="sm" variant="outline" onClick={() => goTo(mondayOf(prevPlanned.post_date))}>Go to the last planned week</Button>
              ) : undefined}
            />
            )}
          />

        </div>
      )}
    </AppLayout>
  );
}
