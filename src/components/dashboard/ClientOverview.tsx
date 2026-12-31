/**
 * One client's status at a glance on the Dashboard: how the last month went,
 * where they stand against competitors, this week's content, and what needs
 * doing. Deliberately high level; every tile links to the page with the
 * detail (Analytics, the reports, the Calendar) instead of repeating it.
 */

import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, CheckCircle2, CircleAlert, Crosshair, Info, TrendingUp } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { compactNumber } from "@/lib/display";
import { formatPercentChange, StatGrid } from "@/components/ui/stat-card";
import { firstRunSentence, formatRange, periodLabel } from "@/lib/display";
import { readAll } from "@/lib/readAll";
import { displayCompanyName } from "@/lib/companyName";
import { thisWeek } from "@/lib/weekWindow";
import { fetchOpenTopics } from "@/lib/openTopics";
import { fetchNextRun } from "@/lib/nextRun";
import { buildCompetitiveContext } from "@/components/competitive/CompetitiveSnapshot";
import { fetchNewestReadyCompetitive } from "@/lib/newestReadyCompetitive";
import { readShownInsights } from "../../../supabase/functions/_shared/reports/shownFields";
import { actionItems, competitiveStanding, contentWeek, reportHeadline, type PostMedia, type WeekPost } from "@/lib/clientOverview";
import { pageSends, type ScheduledRow } from "@/components/reports/SchedulePostModal";
import { isStoryPost } from "@/lib/platform";
import { useAuth } from "@/hooks/useAuth";
import { canAct } from "@/lib/whoActs";

/** Figures inside a tile wrap like the tiles do, so three never squeeze into a narrow column. */
const FIGURES = { gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 84px), 1fr))" } as const;

const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function ClientOverview({ clientId }: { clientId: string }) {
  // QA 2 Dec 2026, F2-02: who is looking, by role, as the calendar reads it. The items say who can act on them
  // by the same rule (whoActs.ts); staff previewing as a client hold the client role and see what a client sees.
  const { isClient } = useAuth();
  const viewer = { isClient };
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["client-overview", clientId, isClient],
    queryFn: async () => {
      // QA 22 Nov 2026: a read that did not answer is an error, so the overview keeps loading and reads
      // again (LoadRetry). Reading only `data` turned a failed read into "No monthly report yet." and
      // "No posts are planned for this week." for clients that have them, and the week into UTC's.
      const { data: client, error: clientError } = await supabase.from("clients").select("id, name, timezone").eq("id", clientId).maybeSingle();
      if (clientError) throw clientError;
      const timeZone = client?.timezone || "UTC";
      // "This week" is Monday to Sunday in the client's time zone, as on the calendar.
      const week = thisWeek(timeZone);
      const [report, competitive, feedback, posts, media, sent, designSetup, topics, nextMonthly, nextCompetitive] = await Promise.all([
        supabase.from("reports").select("id, report_data, date_range_start, date_range_end, created_at").eq("client_id", clientId).eq("status", "completed").order("created_at", { ascending: false }).limit(1).maybeSingle(),
        // The newest ready one, a few rows at a time: a report's data is large, and only that one is used.
        fetchNewestReadyCompetitive((from, to) => supabase.from("competitive_reports").select("id, created_at, report_data").eq("client_id", clientId).eq("status", "complete").order("created_at", { ascending: false }).order("id").range(from, to)),
        supabase.from("competitive_insight_feedback").select("insight_key, verdict, gap_text, edited").eq("client_id", clientId),
        // The calendar shows each week's plan in force, never the raw posts table.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase.from("calendar_posts" as never) as any).select("id, post_key, post_date, platform, source, copy, format, also_on").eq("client_id", clientId).gte("post_date", week.start).order("post_date").limit(200),
        // Every design of the client, page by page: one request answers at most 1,000 rows.
        readAll((from, to) => supabase.from("post_iterations").select("calendar_post_key, is_selected, is_approved, media_urls").eq("client_id", clientId).is("rejected_at", null).is("archived_at", null).not("calendar_post_key", "is", null).order("created_at", { ascending: false }).order("id").range(from, to)),
        // The posts sent to Sprout, read as the calendar reads them: a post there is past approval (F2-09).
        supabase.from("scheduled_posts").select("id, platform, post_content, status, calendar_post_key, sprout_post_id, created_at").eq("client_id", clientId),
        // Whether the client's designs are set up: then the client's own users make and choose designs on the
        // calendar too, so the design item is theirs (F2-02, whoActs.ts).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (supabase.from("design_brand_settings" as never) as any).select("confirmed_at").eq("client_id", clientId).maybeSingle(),
        // The one definition of open topics, shared with the feed page and the planner. Read for those who can take
        // a topic: the feed is staff-only.
        canAct("topics", viewer) ? fetchOpenTopics(clientId).catch(() => []) : Promise.resolve([]),
        fetchNextRun(clientId, "monthly").catch(() => null),
        fetchNextRun(clientId, "competitive").catch(() => null),
      ]);
      for (const read of [report, feedback, posts, sent, designSetup]) if (read.error) throw read.error;
      // The newest report that passed its checks: a newer held one never hides an older ready one.
      const compRow = competitive.row;
      // Read as every reader reads it: its insights where it has them, through the evidence limits (shownFields.ts).
      const compInsights = compRow ? await readShownInsights(supabase, "competitive_reports", compRow.id) : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fb = (feedback.data || []) as any[];
      const sentRows = (sent.data || []) as ScheduledRow[];
      // A Story never goes to Sprout (it is posted by hand), as on the calendar's board.
      // A post for both Facebook and Instagram is past approval once either page has it, as its card is.
      const inSprout = (p: WeekPost) => !isStoryPost(p) && pageSends(sentRows, { _calendarPostKey: p.post_key, platform: p.platform, copy: p.copy, _alsoOn: p.also_on ?? undefined, format: p.format ?? undefined }).some((s) => s.state !== "none");
      const content = contentWeek((posts.data || []) as WeekPost[], (media || []) as PostMedia[], week, inSprout);
      return {
        week,
        report: report.data,
        headline: report.data ? reportHeadline(report.data.report_data) : null,
        competitive: compRow,
        standing: compRow ? competitiveStanding(buildCompetitiveContext(compRow, fb, compInsights)) : null,
        content,
        firstMonthly: firstRunSentence("monthly", nextMonthly, timeZone),
        // A run that was held back is not shown; the next one is a fact worth stating.
        firstCompetitive: firstRunSentence("competitive", nextCompetitive, timeZone, { first: !competitive.seen }),
        actions: actionItems({
          clientId, viewer, week, content,
          designsReady: !!designSetup.data?.confirmed_at,
          openTopics: topics.length,
          endorsedTests: fb.filter((r) => r.verdict === "up").length,
        }),
      };
    },
    staleTime: 60_000,
    // QA 2 Dec 2026, F2-04: read again each time the overview opens. Its items count work done elsewhere
    // (approving, choosing designs, sending to Sprout on the calendar), and kept for a minute they still asked
    // for work just done. What was read shows meanwhile, so the Dashboard does not flash a loading state.
    refetchOnMount: "always",
  });

  if (isLoading) return <Loading label="Loading the overview" />;
  // A read that did not answer keeps loading and reads again; the overview fills in when a try answers.
  if (isError) return <LoadRetry context="client overview" error={error} label="Loading the overview" onRetry={() => refetch()} />;
  if (!data) return null;
  const { report, headline, competitive, standing, content, actions, firstMonthly, firstCompetitive } = data;

  return (
    <div className="space-y-4">
      {/* Three tiles on the card's own inner surface. They were cards inside
          the client's card, glass on glass, and a tile with nothing to say
          was left blank. */}
      <StatGrid min={260}>
        {/* Performance: the last monthly report, three numbers and the direction. */}
        <section className="glass-inner p-inner flex flex-col gap-3 min-w-0">
            <p className="t-subhead flex items-center gap-1.5"><TrendingUp className="h-3.5 w-3.5" aria-hidden /> Performance</p>
            {headline && report ? (
              <>
                <p className="t-secondary">{periodLabel({ start: report.date_range_start, end: report.date_range_end }) || formatRange({ start: report.date_range_start, end: report.date_range_end }) || "Last month"} vs. the month before</p>
                <div className="grid gap-2" style={FIGURES}>
                  {headline.metrics.map((m) => (
                    <div key={m.key} className="min-w-0">
                      <p className="t-h2 tabular-nums">{compactNumber(m.current)}</p>
                      {m.percent != null && <p className={`t-label font-semibold ${m.percent > 0 ? "!text-success" : m.percent < 0 ? "!text-destructive" : ""}`}>{formatPercentChange(m.percent)}</p>}
                      <p className="t-label break-words">{m.label}</p>
                    </div>
                  ))}
                </div>
                {headline.total > 0 && <p className="t-body">{headline.rose} of {headline.total} measures rose.</p>}
                <Link to={`/clients/${clientId}/reports/${report.id}`} className="t-link inline-flex items-center gap-1 mt-auto">Open the report <ArrowRight className="h-3 w-3" aria-hidden /></Link>
              </>
            ) : (
              <p className="t-secondary">{firstMonthly || "No monthly report yet."}</p>
            )}
        </section>

        {/* Competitors: share of voice, who, and where the client leads or trails. */}
        <section className="glass-inner p-inner flex flex-col gap-3 min-w-0">
            <p className="t-subhead flex items-center gap-1.5"><Crosshair className="h-3.5 w-3.5" aria-hidden /> Competitors</p>
            {standing && competitive ? (
              <>
                {standing.shareOfVoice != null ? (
                  <div>
                    <p className="t-h2 tabular-nums">{`${standing.shareOfVoice}%`}</p>
                    <p className="t-label">share of voice</p>
                  </div>
                ) : <p className="t-body">No competitor posts were found in the period.</p>}
                {standing.competitors.length > 0 && <p className="t-body">Compared with {andList(standing.competitors.map(displayCompanyName))}.</p>}
                {(standing.ahead.length > 0 || standing.behind.length > 0) && (
                  <p className="t-body">
                    {standing.ahead.length > 0 && <>Ahead on {andList(standing.ahead)}. </>}
                    {standing.behind.length > 0 && <>Behind on {andList(standing.behind)}.</>}
                  </p>
                )}
                <Link to={`/clients/${clientId}/competitive/reports/${competitive.id}`} className="t-link inline-flex items-center gap-1 mt-auto">Open the competitive report <ArrowRight className="h-3 w-3" aria-hidden /></Link>
              </>
            ) : (
              <p className="t-secondary">{firstCompetitive || "No competitive analysis yet."}</p>
            )}
        </section>

        {/* Content: this week of the calendar, Monday to Sunday. */}
        <section className="glass-inner p-inner flex flex-col gap-3 min-w-0">
            <p className="t-subhead flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" aria-hidden /> This week</p>
            {content.planned > 0 ? (
              <>
                <p className="t-body">{content.plannedLabel}</p>
                <div className="grid gap-2" style={FIGURES}>
                  <div><p className="t-h2 tabular-nums">{content.designed}</p><p className="t-label">designed</p></div>
                  <div><p className="t-h2 tabular-nums">{content.approved}</p><p className="t-label">approved</p></div>
                </div>
              </>
            ) : (
              <p className="t-secondary">No posts are planned for this week.</p>
            )}
            <Link to={`/clients/${clientId}/calendar`} className="t-link inline-flex items-center gap-1 mt-auto">Open the calendar <ArrowRight className="h-3 w-3" aria-hidden /></Link>
        </section>
      </StatGrid>

      {/* What needs doing, linked to where it is done. What someone else is doing reads as a status line (F2-02). */}
      <section className="glass-inner p-inner space-y-2">
          <p className="t-subhead">{actions.length && !actions.some((a) => a.canAct) ? "In progress" : "Action items"}</p>
          {actions.length === 0 ? (
            <p className="t-secondary flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden /> Nothing needs attention right now.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {actions.map((a) => (
                <li key={a.key}>
                  {a.canAct && a.href ? (
                    <Link to={a.href} className="flex items-start gap-3 py-2.5 group">
                      {a.tone === "attention" ? <CircleAlert className="h-4 w-4 mt-1 shrink-0 text-warning" /> : <Info className="h-4 w-4 mt-1 shrink-0 text-muted-foreground" />}
                      <span className="t-body min-w-0 flex-1 break-words">{a.text}</span>
                      <ArrowRight className="h-4 w-4 mt-1 shrink-0 opacity-50 group-hover:opacity-100" />
                    </Link>
                  ) : (
                    <p className="flex items-start gap-3 py-2.5">
                      <Info className="h-4 w-4 mt-1 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="t-body min-w-0 flex-1 break-words">{a.text}</span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  );
}
