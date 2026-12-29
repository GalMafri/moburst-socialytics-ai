import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readAll } from "@/lib/readAll";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { CalendarFilters, type CalendarFilterState } from "./CalendarFilters";
import { effectiveFilters } from "./effectiveFilters";
import { CalendarKanban, findLatestSelectedIteration, visibleBoard } from "./CalendarKanban";
import { LoadRetry } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { PostPanel } from "./PostPanel";
import { WeeklyHighlights } from "./WeeklyHighlights";
import { NewPostDialog } from "@/components/calendar/NewPostDialog";
import { DesignRequestsProvider } from "./DesignRequestsContext";
import { ClientFeedbackProvider } from "./ClientFeedbackContext";
import { DesignRequestsDock } from "./DesignRequestsDock";
import type { ClientContext } from "@/lib/clientContext";
import type { ReportTrends } from "@/lib/reportFigures";
import { applyCopyRevisions, calendarWithRevisions, iterationMatchesPost } from "@/lib/calendarRevision";
import { useAuth } from "@/hooks/useAuth";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { mondayOf } from "@/lib/calendarPosts";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";

interface Props {
  contentCalendar: any[];
  aiAnalysis: any;
  sproutPerformance: any;
  clientContext?: ClientContext;
  clientId?: string;
  reportId?: string;
  clientTimezone?: string;
  availablePlatforms: string[];
  availableLanguages: string[];
  /** "calendar": the Calendar tab's week board, which has its own New post and no report highlights. */
  mode?: "report" | "calendar";
  /** A post to open as soon as the board has it (arriving from the all-clients calendar). */
  openPostKey?: string;
  /** The tab that post opens on ("design" when arriving from a design progress card). */
  openPostTab?: string;
  /** A progress card's post that is not on this board (another week): the page takes the person to it. */
  onOpenElsewhere?: (calendarPostKey: string) => void;
  /** The post's panel was closed: the page lets go of the post it was asked to open. */
  onPanelClosed?: () => void;
  /** Shown in place of the board for a week with no posts; design progress stays on screen around it. */
  empty?: ReactNode;
  /** Which trends the report shows, for its highlights (reportTrends). */
  trends?: ReportTrends;
}

export function ContentIdeasTab({
  contentCalendar,
  aiAnalysis,
  sproutPerformance,
  clientContext,
  clientId,
  reportId,
  clientTimezone,
  availablePlatforms,
  availableLanguages,
  mode = "report",
  openPostKey,
  openPostTab,
  onOpenElsewhere,
  onPanelClosed,
  empty,
  trends,
}: Props) {
  const [chosenFilters, setFilters] = useState<CalendarFilterState>({
    day: "all",
    platform: "all",
    status: "all",
    language: "all",
  });
  const filters = useMemo(() => effectiveFilters(chosenFilters, availablePlatforms), [chosenFilters, availablePlatforms]);
  const [activePost, setActivePost] = useState<any | null>(null);
  /** The tab the panel opens on; "design" when arriving from a design progress card. */
  const [panelTab, setPanelTab] = useState<string | undefined>(undefined);
  const qc = useQueryClient();
  const { isMoburstStaff } = useAuth();

  const { data: iterationsRead, isLoading: iterationsLoading, isError: iterationsReadFailed, refetch: reloadIterations } = useQuery({
    queryKey: ["post-iterations", clientId],
    queryFn: async () => {
      if (!clientId) return [];
      // Rejected and archived designs stay in the table (the learnings point
      // at them) but leave the board.
      // The database answers at most 1,000 rows to one request: page through them all.
      // A failed page throws, so a failed read is never taken for a client with no designs.
      return readAll<any>((a, b) => (supabase.from("post_iterations") as any)
        .select("*")
        .eq("client_id", clientId)
        .is("rejected_at", null)
        .is("archived_at", null)
        .order("created_at", { ascending: false })
        .order("id")
        .range(a, b));
    },
    enabled: !!clientId,
  });

  const {
    data: scheduledRead,
    isLoading: scheduledPostsLoading,
    isError: scheduledReadFailed,
    error: scheduledPostsError,
    refetch: reloadScheduledPosts,
  } = useQuery({
    queryKey: ["scheduled-posts", clientId],
    queryFn: async () => {
      if (!clientId) return [];
      const { data, error } = await supabase
        .from("scheduled_posts")
        .select("id, client_id, report_id, platform, post_content, status, scheduled_time, calendar_post_key, sprout_post_id, created_at")
        .eq("client_id", clientId);
      if (error) throw error;
      return data || [];
    },
    enabled: !!clientId,
  });
  // QA 22 Nov 2026: a read counts as failed only while nothing has been read. A re-read that ended in an
  // error (the board re-reads its designs often while a panel is open) keeps what was read, so the open
  // panel and the edit in it stay; before, one failed re-read closed the panel and the board.
  const postIterations = (iterationsRead ?? []) as any[];
  const iterationsFailed = iterationsReadFailed && iterationsRead === undefined;
  const scheduledPosts = (scheduledRead ?? []) as any[];
  const scheduledPostsFailed = scheduledReadFailed && scheduledRead === undefined;

  // QA 22 Nov 2026: the chip asks for the state it showed the opposite of
  // ("Mark as approved" approves), and the board shows that state at once.
  // A blind flip of whatever the server held, with a chip that did not change
  // for up to 13 s of quiet resends, let a second press of "Mark as approved"
  // undo the first. The read and the write each repeat safely, so either one
  // that does not get through is sent again quietly; the board is read again
  // either way, so the chip ends on the approval as it is stored.
  // The line a refused approval leaves: the chip goes back to what is stored, and this says why it did.
  const [notApproved, setNotApproved] = useState(false);
  const toggleApproved = useMutation({
    mutationFn: async ({ iterationId, approve }: { iterationId: string; approve: boolean }) => {
      if (!clientId) return;
      const { data: current, error: readErr } = await sendQuietly(() => supabase
        .from("post_iterations")
        .select("variant_group_id, is_approved")
        .eq("id", iterationId)
        .maybeSingle(), { again: writeResendable });
      if (readErr) throw readErr;
      if (!current) throw new Error(`post_iterations ${iterationId} is no longer on the board`);

      const variantGroupId = (current as any).variant_group_id;
      const newApproved = approve;
      // Column defaults only apply on insert, so record the approver here.
      const { data: auth } = await supabase.auth.getUser();
      const update: any = {
        is_approved: newApproved,
        approved_at: newApproved ? new Date().toISOString() : null,
        approved_by: newApproved ? auth?.user?.id ?? null : null,
      };

      // Apply to entire variant group if it exists; otherwise to the single row.
      // Both writes have to be checked: unchecked, a refused update still
      // resolved, the board refetched the unchanged row, and the chip flipped
      // back with nothing said to the person who clicked it.
      const { error: writeErr } = await sendQuietly(() => variantGroupId
        ? supabase.from("post_iterations").update(update).eq("variant_group_id", variantGroupId)
        : supabase.from("post_iterations").update(update).eq("id", iterationId), { again: writeResendable });
      if (writeErr) throw writeErr;
    },
    onMutate: async ({ iterationId, approve }) => {
      setNotApproved(false);
      // A board read already on its way would draw the old approval over this one.
      await qc.cancelQueries({ queryKey: ["post-iterations", clientId] });
      qc.setQueryData<any[]>(["post-iterations", clientId], (rows) => {
        if (!rows) return rows;
        const group = rows.find((r) => r.id === iterationId)?.variant_group_id ?? null;
        return rows.map((r) => (r.id === iterationId || (group && r.variant_group_id === group) ? { ...r, is_approved: approve } : r));
      });
    },
    onError: (err: any) => { console.warn("[approval] not changed yet", err); setNotApproved(true); },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["post-iterations", clientId] });
    },
  });

  const revisedCalendar = useMemo(() => calendarWithRevisions(contentCalendar, reportId, postIterations), [contentCalendar, reportId, postIterations]);
  // What the filters leave on the board, counted the way the board draws it, once the board can be drawn.
  const boardLoaded = !iterationsLoading && !scheduledPostsLoading && !iterationsFailed && !scheduledPostsFailed;
  const counts = useMemo(
    () => (boardLoaded ? visibleBoard(revisedCalendar, postIterations, scheduledPosts, filters) : null),
    [boardLoaded, revisedCalendar, postIterations, scheduledPosts, filters],
  );
  // The open post is the one that was clicked; the platforms it goes to follow its row on the board, so sharing it
  // from its own panel, or taking that back, shows there at once and its next send goes to the right pages.
  const activeKey = activePost?._calendarPostKey;
  const boardRow = activeKey ? (contentCalendar ?? []).flatMap((d) => d?.posts ?? []).find((p: any) => p?._calendarPostKey === activeKey) : null;
  const openPost = activePost && boardRow && activePost._alsoOn !== boardRow._alsoOn ? { ...activePost, _alsoOn: boardRow._alsoOn } : activePost;
  const currentPost = openPost ? applyCopyRevisions(openPost, postIterations) : null;
  const activeIteration = currentPost
    ? findLatestSelectedIteration(postIterations as any, currentPost)
    : null;

  // Force a fresh fetch when the panel opens for a new post, so rows just
  // inserted by a parallel variant generation are there: "View designs" would
  // otherwise open an empty tab for a few seconds.
  useEffect(() => {
    if (activePost && clientId) {
      qc.invalidateQueries({ queryKey: ["post-iterations", clientId] });
    }
    // We intentionally don't depend on the whole post object — just identity
    // markers so we refetch when the active post truly changes.
  }, [activePost?.platform, activePost?.copy, activePost?.caption_angle, clientId, qc]);

  // All iterations matching the active post by platform and copy, so every
  // variant ever generated for the post shows.
  const activePostIterations = activePost
    ? (postIterations as any[]).filter(
        (it) =>
          iterationMatchesPost(it, currentPost!) &&
          it.media_urls &&
          it.media_urls.length > 0,
      )
    : [];

  // Arriving with a post to open: open it once, when the board has it.
  const openedRef = useRef<string | null>(null);
  useEffect(() => {
    // Once the page lets go of the post, the same post can be asked for again.
    if (!openPostKey) { openedRef.current = null; return; }
    if (openedRef.current === openPostKey || iterationsLoading) return;
    const post = (revisedCalendar as any[]).flatMap((d: any) => (Array.isArray(d?.posts) ? d.posts : [])).find((p: any) => p?._calendarPostKey === openPostKey);
    if (!post) return;
    openedRef.current = openPostKey;
    setActivePost(post);
    setPanelTab(openPostTab);
  }, [openPostKey, openPostTab, revisedCalendar, iterationsLoading]);

  // QA 22 Nov 2026: on a report's own board the dock lists every design the
  // person asked for on the client, Calendar posts too, and a report page has
  // no week to go to. Open on one of those went nowhere; it now goes to the
  // post on the Calendar, opened on its Design tab (the Calendar itself when
  // the post is no longer there).
  const navigate = useNavigateIfRouted();
  const openOnCalendar = useCallback(async (postKey: string) => {
    if (!clientId) return;
    // calendar_posts is not in the generated types yet.
    const { data } = await (supabase.from("calendar_posts" as never) as any).select("id, post_date").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
    const there = data as { id: string; post_date: string } | null;
    const url = there
      ? `/clients/${clientId}/calendar?week=${mondayOf(there.post_date)}&post=${there.id}&tab=design`
      : `/clients/${clientId}/calendar`;
    if (navigate) navigate(url);
    else window.location.assign(url);
  }, [clientId, navigate]);

  // A design progress card names its post by key; find that post on the board.
  const openDesignsFor = useCallback((postKey: string) => {
    const post = (revisedCalendar as any[]).flatMap((d: any) => (Array.isArray(d?.posts) ? d.posts : [d])).find((p: any) => p?._calendarPostKey === postKey);
    if (!post) {
      // A post in another week: the page goes to its week and opens it there.
      if (onOpenElsewhere) return onOpenElsewhere(postKey);
      return void openOnCalendar(postKey);
    }
    setActivePost(post);
    setPanelTab("design");
  }, [revisedCalendar, onOpenElsewhere, openOnCalendar]);

  return (
    <DesignRequestsProvider clientId={clientId} onOpenPost={openDesignsFor}>
    <ClientFeedbackProvider clientId={clientId}>
      <div className="space-y-section">
        {/* A post added here goes to the Calendar, where every post now lives. */}
        {mode === "report" && isMoburstStaff && availablePlatforms.length > 0 && clientId && (
          <div className="flex justify-end">
            <NewPostDialog
              clientId={clientId}
              platforms={availablePlatforms}
              defaultDate={new Date().toISOString().slice(0, 10)}
              reportId={reportId}
            />
          </div>
        )}

        {mode === "report" && (
          <div id="ideas-week" className="scroll-mt-[156px]">
            <WeeklyHighlights
              aiAnalysis={aiAnalysis}
              sproutMonthSummary={sproutPerformance?.month_comparison?.summary || null}
              trends={trends}
            />
          </div>
        )}

        {empty ?? <>
        <CalendarFilters
          filters={chosenFilters}
          onChange={setFilters}
          availablePlatforms={availablePlatforms}
          availableLanguages={availableLanguages}
          shown={counts?.shown}
          total={counts?.total}
        />

        <div id="ideas-calendar" className="scroll-mt-[156px]">
          {notApproved && <div data-print="hide"><NotYet className="mb-2">{NOT_YET.feedback}</NotYet></div>}
          {iterationsFailed || scheduledPostsFailed ? <LoadRetry context="saved post changes and scheduled posts" error={scheduledPostsError} label="Loading the calendar" onRetry={() => { if (iterationsFailed) void reloadIterations(); if (scheduledPostsFailed) void reloadScheduledPosts(); }} /> : iterationsLoading || scheduledPostsLoading ? <Loading label="Loading the calendar" /> : <CalendarKanban
            contentCalendar={revisedCalendar}
            postIterations={postIterations as any}
            scheduledPosts={scheduledPosts as any}
            filters={filters}
            onCardClick={(post) => {
              setActivePost(post);
              setPanelTab(undefined);
            }}
            onToggleApproved={(iterationId, approve) => toggleApproved.mutate({ iterationId, approve })}
          />}
        </div>
        </>}

        <PostPanel
          open={!!activePost && !iterationsFailed}
          onOpenChange={(open) => {
            if (!open) {
              setActivePost(null);
              setPanelTab(undefined);
              onPanelClosed?.();
            }
          }}
          post={currentPost}
          onCopySaved={(updated) => {
            setActivePost(updated);
            qc.invalidateQueries({ queryKey: ["post-iterations", clientId] });
            // QA 2 Dec 2026, C1-03: the calendar row changed too (its visual, its Idea), so the board reads it again.
            qc.invalidateQueries({ queryKey: ["calendar-posts", clientId] });
          }}
          iteration={activeIteration}
          postIterations={activePostIterations}
          clientContext={clientContext}
          clientId={clientId}
          reportId={(currentPost as { _reportId?: string } | null)?._reportId ?? reportId}
          clientTimezone={clientTimezone}
          initialTab={panelTab}
          onFeedback={async (iterationId, verdict, reason, note) => {
            // Sent again only when it never reached the server. The post panel
            // shows the outcome; a send with no answer throws so it can say so.
            const { data, error } = await sendQuietly(() => supabase.functions.invoke("record-design-feedback", {
              body: { iteration_id: iterationId, verdict, reason, note },
            }));
            // The tile keeps its busy state until the board dropped the row.
            await qc.invalidateQueries({ queryKey: ["post-iterations", clientId] });
            if (error || data?.error) throw new Error("feedback not recorded");
          }}
        />

        {/* An open post panel covers the page and shows the cards itself. */}
        {!(activePost && !iterationsFailed) && <DesignRequestsDock />}
      </div>
    </ClientFeedbackProvider>
    </DesignRequestsProvider>
  );
}

/** The router's navigate where the board is inside one (every page is); null where it is drawn on its own. */
function useNavigateIfRouted() {
  // Whether the board is inside a router does not change while it is mounted, so the hook order is stable.
  const routed = useInRouterContext();
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return routed ? useNavigate() : null;
}
