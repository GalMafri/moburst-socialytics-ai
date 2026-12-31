import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarDays, Check, Clock, Download, Expand, Loader2, Sparkles, ThumbsDown, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { mondayOf, shortDate } from "@/lib/calendarPosts";
import { previewWeek, waitingLine } from "@/lib/designWeek";
import { useDesignRequestForPost, useDesignRequests, useFilmedReasonForPost } from "./DesignRequestsContext";
import { FeedbackDialog, PostDesign } from "./PostDesign";
import { SentDocumentTitle } from "./DocumentTitle";
import { UploadOwnButton, UploadOwnDesign, UploadOwnHint } from "./UploadOwnDesign";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { NOT_YET, NotYet, useNotYet } from "@/components/ui/not-yet";
import { CalendarPostActions } from "@/components/calendar/CalendarPostActions";
import { ClipNotAccepted, createDesigns, currentDesign, designVersions, endedWithoutDesign, isDesignOption, isPreparing, isVideoMedia, ownStatusLine, putDesignInUse, sendDesignFeedback, uploadFilmedClip, type ShotBrief } from "@/lib/designRequests";
import { useAuth } from "@/hooks/useAuth";
import { PlatformBadge, PlatformIcon } from "@/lib/platform-config";
import { CopyEditor } from "./CopyEditor";
import { pageSends, SchedulePostModal, sendStateLine, useScheduledPosts, useSendClock } from "@/components/reports/SchedulePostModal";
import { schedulingTool } from "@/lib/display";
import { SharePost } from "./SharePost";
import { pagesOf } from "../../../../supabase/functions/_shared/calendar/bothPages";
import { useStrategyOnlyClients } from "@/lib/strategyOnly";
import type { ClientContext } from "@/lib/clientContext";
import { formatLabel, isStoryPost, isTextOnlyFormat, isVideoFormat } from "@/lib/platform";
import { videoFormat } from "../../../../supabase/functions/_shared/video/formats";
import { storyFileName } from "@/lib/story";
import { StoryLinks } from "./StoryLinks";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CalendarPost } from "@/lib/calendarRevision";
import { tileAspectFor } from "@/lib/tileAspect";
import { canChooseOrientation, orientationOf, type Orientation } from "@/lib/carouselOrientation";
import { OrientationToggle } from "./OrientationToggle";
import { useNaturalRatio, useVideoRatio, videoAspectClass } from "@/lib/naturalRatio";
import { documentInUse, isUploadedDesign, mediaInUse, tilesFromIterations, type Iteration, type MediaTile } from "@/lib/postMediaTiles";
import { supabase } from "@/integrations/supabase/client";
import { invokeResendable, sendQuietly } from "@/lib/quietSend";
import { postCopyOf } from "@/lib/postCopy";
import { ClientFeedback } from "./ClientFeedback";
import { finishIterations, type ProductionPlan } from "@/lib/creativeProduction";
import { canAct } from "@/lib/whoActs";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  post: any | null;
  /** Best-guess "primary" iteration for the active post — kept for backward-compat. */
  iteration?: Iteration | null;
  /** All iterations matching the active post (across variant groups). */
  postIterations: Iteration[];
  clientContext?: ClientContext;
  clientId?: string;
  reportId?: string;
  clientTimezone?: string;
  onCopySaved?: (post: CalendarPost) => void;
  /** Reject (with a reason the app learns from) or archive a variant. Staff only. */
  onFeedback?: (iterationId: string, verdict: "rejected" | "archived", reason?: string, note?: string) => Promise<void> | void;
  /** The tab to open on, e.g. "design" when arriving from a design progress card. */
  initialTab?: string;
}

/** Tailwind needs whole class names: the tab grid for 2, 3 or 4 tabs. */
const TAB_COLUMNS: Record<number, string> = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4" };

function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov)/i.test(url);
}

/** How late a filmed post's shot brief may be before the panel asks for it to be written again. */
const BRIEF_WAIT_MS = 60_000;
/** A reference artwork that could not be finished is tried this many times in all, this long apart. */
const FINISH_TRIES = 3;
const FINISH_RETRY_MS = 30_000;

export function PostPanel({
  open,
  onOpenChange,
  post: sourcePost,
  postIterations,
  clientContext,
  clientId,
  reportId,
  clientTimezone,
  onCopySaved,
  onFeedback,
  initialTab,
}: Props) {
  const { isClient, isMoburstStaff, isAdmin } = useAuth();
  /** Opens the upload's file picker; the window itself is mounted once, under the tabs. */
  const pickOwn = useRef<(() => void) | null>(null);
  const queryClient = useQueryClient();
  // Settles once the posts' designs were read again: a press keeps its button busy until then (QA 15 Dec 2026, D3).
  const refreshMedia = () => queryClient.invalidateQueries({ queryKey: ["post-iterations", clientId] });
  // What the design controls say when a press got no answer (src/components/ui/not-yet.tsx).
  const notYet = useNotYet();
  const clearNotYet = notYet.clear;
  const [editedPost, setEditedPost] = useState<CalendarPost | null>(null);
  // The panel stays mounted between posts, so a post opened (or opened on a
  // given tab) arrives with the last one's tab and edits. They are reset before
  // the browser paints: in a passive effect the panel first showed, for a frame,
  // the tab it was last left on (a post opened on its Design tab showed Copy).
  useLayoutEffect(() => { setEditedPost(null); setScheduleOpen(false); setTab(initialTab || "copy"); clearNotYet(); }, [sourcePost?._calendarPostKey, open, initialTab, clearNotYet]);
  // An edit made here stays on screen; the platforms the post goes to are always the calendar's own.
  const alsoOn = (sourcePost as { _alsoOn?: string } | null)?._alsoOn;
  const edited = useMemo(() => (editedPost ? { ...editedPost, _alsoOn: alsoOn } : null), [editedPost, alsoOn]);
  const post = edited && edited._calendarPostKey === sourcePost?._calendarPostKey ? edited : sourcePost;
  const designRequest = useDesignRequestForPost(post);
  // Why this post's video is filmed; it stays known after a video from the posts was chosen instead.
  const filmedReason = useFilmedReasonForPost(post);
  const designRequests = useDesignRequests();
  const preparingDesigns = isPreparing(designRequest, isMoburstStaff);
  // QA 22 Nov 2026: the panel stays mounted between posts, so what a press is doing belongs to the post it
  // was pressed on. Kept by post key, a design starting, a clip going up, a clip that did not go up and a
  // clip's note show on that post only; before, another post opened next showed them, and its Upload sent
  // the first post's clip as its own footage.
  const postKey = post?._calendarPostKey ?? null;
  const [startingFor, setStartingFor] = useState<string | null>(null);
  const startingDesigns = startingFor !== null && startingFor === postKey;
  const [usingId, setUsingId] = useState<string | null>(null);
  // Designs are offered once the client's design settings exist: the
  // lifecycle works them out on its own (decision 2), so nobody confirms them.
  const { data: designSettings, isLoading: designSettingsLoading } = useQuery({
    queryKey: ["design-settings", clientId],
    enabled: !!clientId && open,
    queryFn: async () => {
      const { data, error } = await (supabase.from("design_brand_settings" as any) as any).select("confirmed_at").eq("client_id", clientId).maybeSingle();
      if (error) throw error;
      return data as { confirmed_at: string | null } | null;
    },
  });
  const designsReady = !!designSettings?.confirmed_at;
  // A Satellite site's posts are designed by an admin in Socialytics (design-request/satelliteCards.ts); everyone else is told why.
  const { data: satelliteSite } = useQuery({
    queryKey: ["satellite-site", clientId],
    enabled: !!clientId && open && !isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("satellite_site_id").eq("id", clientId).maybeSingle();
      if (error) throw error;
      return (data as { satellite_site_id?: number | null } | null)?.satellite_site_id != null;
    },
  });
  const designHeldWhy = !isAdmin && satelliteSite
    ? "Only an admin designs a Satellite site's posts here. Its own team designs them in Satellites."
    // A video Socialytics does not make (a long video) says so at its button; footage filmed for it can still be added (formats.ts).
    : post && isVideoFormat(post.format, post.platform) && !videoFormat({ platform: post.platform, format: post.format }, "vertical").made
      ? videoFormat({ platform: post.platform, format: post.format }, "vertical").why
      : null;
  // What the client's design setup still waits for, said to staff in the Design tab (the same sentence the week band uses).
  const postDay = typeof post?.date_label === "string" && /^\d{4}-\d{2}-\d{2}/.test(post.date_label) ? post.date_label.slice(0, 10) : null;
  const { data: waitingText } = useQuery({
    queryKey: ["design-waiting", clientId, postDay ? mondayOf(postDay) : null],
    enabled: !!clientId && open && isMoburstStaff && !designSettingsLoading && !designsReady && !!postDay,
    queryFn: async () => {
      const preview = await previewWeek(clientId!, mondayOf(postDay!));
      return preview?.code === "not_set_up" ? waitingLine(preview.waiting_for, preview.client_name ?? clientContext?.client_name) : null;
    },
  });
  // A strategy-only client (no active account in Sprout, src/lib/strategyOnly.ts) has everything this panel offers but
  // sending to Sprout: no Schedule tab, and no read of what was sent. Hidden until the client's state is known.
  const strategyOnly = useStrategyOnlyClients();
  const sendsToSprout = !strategyOnly.isLoading && !strategyOnly.has(clientId);
  // The post's state in Sprout: sent for a time, or not sent yet.
  const { data: scheduledRows } = useScheduledPosts(clientId, open && sendsToSprout);
  // A post for both Facebook and Instagram has a send for each, and reads each on a line of its own.
  const sends = pageSends(scheduledRows, sourcePost);
  const scheduled = sends.find((s) => s.row)?.row ?? null;
  const sendClock = useSendClock(sends.flatMap((s) => (s.row ? [s.row] : [])));
  // A filmed post's video can instead be made in the look of the client's
  // posts; once chosen, making it again follows the same route.
  // The shot brief for a filmed post: only Moburst staff and admins can read it.
  // QA 22 Nov 2026: the brief is written once, a few seconds after the post is
  // marked as filmed, and a write that failed was never tried again, so staff
  // saw "Writing the shot brief" for good while the panel read every 5 s. Once
  // the brief is BRIEF_WAIT_MS late the panel asks design-request to write it
  // (its shot_brief action), and when that brings none it stops reading and
  // says there is no shot brief yet, with a button to ask again.
  const briefKey = post?._calendarPostKey ?? null;
  const [briefAsk, setBriefAsk] = useState<{ key: string | null; state: "waiting" | "asking" | "none" }>({ key: null, state: "waiting" });
  const briefState = briefAsk.key === briefKey ? briefAsk.state : "waiting";
  const briefWanted = !!clientId && open && isMoburstStaff && !!filmedReason && !!briefKey;
  const { data: shotBrief } = useQuery({
    queryKey: ["shot-brief", clientId, post?._calendarPostKey],
    enabled: briefWanted && briefState !== "none",
    queryFn: async () => {
      const { data, error } = await (supabase.from("design_shot_briefs" as any) as any)
        .select("brief").eq("client_id", clientId).eq("calendar_post_key", post!._calendarPostKey).order("updated_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return (data?.brief ?? null) as ShotBrief | null;
    },
    // Written a few seconds after the post is marked as filmed.
    refetchInterval: (query) => (query.state.data ? false : 5000),
  });
  const filmingRequestId = designRequest?.status === "needs_filming" ? designRequest.id : null;
  const askForBrief = async () => {
    if (!clientId || !briefKey) return;
    const key = briefKey;
    setBriefAsk({ key, state: "asking" });
    const { data, error } = filmingRequestId
      ? await sendQuietly(() => supabase.functions.invoke("design-request", { body: { action: "shot_brief", request_id: filmingRequestId } }), { again: (e) => invokeResendable(e, { idempotent: true }) })
      : { data: null, error: true };
    const brief = !error && data?.brief ? (data.brief as ShotBrief) : null;
    if (brief) queryClient.setQueryData(["shot-brief", clientId, key], brief);
    setBriefAsk({ key, state: brief ? "waiting" : "none" });
  };
  const askedForBrief = useRef(new Set<string>());
  useEffect(() => {
    if (!briefWanted || shotBrief || briefState !== "waiting" || !briefKey || askedForBrief.current.has(briefKey)) return;
    // Asked once on its own, when the brief is late: counted from when the post was marked as filmed.
    const since = Date.parse(designRequest?.updated_at ?? "");
    const wait = Number.isFinite(since) ? Math.max(0, since + BRIEF_WAIT_MS - Date.now()) : BRIEF_WAIT_MS;
    const key = briefKey;
    const t = window.setTimeout(() => { askedForBrief.current.add(key); void askForBrief(); }, wait);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [briefWanted, shotBrief, briefState, briefKey, designRequest?.updated_at]);
  /** Start the post's design, with the note and the logo spot left on Regenerate; true once it has started. */
  const startDesigns = async (route?: "posts", note?: string, logoSpot?: string | null): Promise<boolean> => {
    if (!clientId || !post) return false;
    setStartingFor(postKey);
    try {
      // A client whose settings are still being worked out gets its design once they are.
      const started = await createDesigns({ clientId, reportId, post, route: route ?? (filmedReason ? "posts" : undefined), note, logoSpot, orientation: canChooseOrientation(post) ? orientation : null });
      await designRequests?.refresh();
      return !!started.request;
    } catch {
      // Nothing is shown: the panel shows a design being prepared once one is.
      await designRequests?.refresh();
      return false;
    } finally {
      setStartingFor((k) => (k === postKey ? null : k));
    }
  };
  /** Create design and Make this video: when the press got no answer the panel says it is not started yet. */
  const startFromButton = async (route?: "posts") => {
    notYet.clear();
    if (!(await startDesigns(route))) notYet.say(NOT_YET.start);
  };
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  const uploadingClip = uploadingFor !== null && uploadingFor === postKey;
  /** A clip that has not gone up yet, with its post: it stays selected, so sending it again never means choosing it again. */
  const [pendingFor, setPendingFor] = useState<{ key: string; file: File } | null>(null);
  const pendingClip = pendingFor && pendingFor.key === postKey ? pendingFor.file : null;
  const [noteFor, setNoteFor] = useState<{ key: string; text: string } | null>(null);
  // The shape picked for a LinkedIn carousel or document, by post key (the panel stays mounted between posts); the post's kept choice until one is picked.
  const [shapeFor, setShapeFor] = useState<{ key: string; value: Orientation } | null>(null);
  const orientation: Orientation | null = (shapeFor && shapeFor.key === postKey ? shapeFor.value : null) ?? orientationOf(post);
  const clipNote = noteFor && noteFor.key === postKey ? noteFor.text : null;
  const uploadClip = async (file: File) => {
    if (!clientId || !post || !postKey) return;
    const key = postKey;
    setUploadingFor(key);
    setNoteFor(null);
    try {
      await uploadFilmedClip({ clientId, reportId, post, file });
      setPendingFor((p) => (p?.key === key ? null : p));
      designRequests?.refresh();
      toast.success("Clip uploaded", { description: "The hook and your logo are being added." });
    } catch (e) {
      if (e instanceof ClipNotAccepted) setNoteFor({ key, text: e.message });
      else setPendingFor({ key, file });
    } finally {
      setUploadingFor((k) => (k === key ? null : k));
    }
  };
  // Sent again quietly when they do not get through; the designs then show what the server has.
  const applyDesign = async (iterationId: string) => {
    setUsingId(iterationId);
    notYet.clear();
    try {
      await putDesignInUse(iterationId);
      toast.success("In use for this post");
    } catch {
      // The design shown in use is the one the server has.
      notYet.say(NOT_YET.use);
    } finally {
      await refreshMedia();
      setUsingId(null);
    }
  };
  const designFeedback = async (iterationId: string, verdict: "rejected" | "deleted", reason?: string, note?: string, makeNew?: boolean): Promise<boolean> => {
    notYet.clear();
    try {
      const { request } = await sendDesignFeedback({ iterationId, verdict, reason, note, makeNew });
      toast.success(verdict === "deleted" ? "Deleted" : request ? "Thanks. A new design is being made with your feedback." : "Thanks. The next designs will take it into account.");
      return true;
    } catch {
      // The post's designs show what the server has.
      notYet.say(verdict === "deleted" ? NOT_YET.delete : NOT_YET.feedback);
      return false;
    } finally {
      await Promise.all([refreshMedia(), designRequests?.refresh()]);
    }
  };
  // Older media tiles: the parent only sends and throws when the send got no
  // answer. The outcome words are the design's own, shown here.
  const tileFeedback = async (iterationId: string, verdict: "rejected" | "archived", ...details: [reason?: string, note?: string]): Promise<boolean> => {
    if (!onFeedback) return false;
    notYet.clear();
    try {
      await onFeedback(iterationId, verdict, ...details);
      toast.success(verdict === "archived" ? "Deleted" : "Thanks. The next designs will take it into account.");
      return true;
    } catch {
      notYet.say(verdict === "archived" ? NOT_YET.delete : NOT_YET.feedback);
      return false;
    }
  };
  // Artwork the server completed while nobody was watching still needs its
  // headline card, type and logo. Finish it here, once per row.
  // QA 22 Nov 2026: a row that could not be finished was forgotten and tried
  // again on the next render of the board, which hands over a new array every
  // render: a plan call, a canvas render and a stored file per render. A row
  // is now tried at most FINISH_TRIES times, the next try no sooner than
  // FINISH_RETRY_MS after the last, and the effect follows the pending rows'
  // ids rather than the array.
  const finishingRef = useRef(new Set<string>());
  const finishTries = useRef(new Map<string, { tries: number; at: number }>());
  const [finishClock, setFinishClock] = useState(0);
  const pendingFinishIds = postIterations
    .filter((it) => it.id && it.finishing === "pending" && /^Reference creative ([0-9a-f-]{36})/.test(String(it.variant_angle || "")))
    .map((it) => it.id)
    .join(",");
  useEffect(() => {
    if (!isMoburstStaff || !clientId) return;
    const now = Date.now();
    const due = (id: string) => {
      const t = finishTries.current.get(id);
      return !t || (t.tries < FINISH_TRIES && now - t.at >= FINISH_RETRY_MS);
    };
    const pending = postIterations.filter((it) => it.id && it.finishing === "pending" && /^Reference creative ([0-9a-f-]{36})/.test(String(it.variant_angle || "")) && !finishingRef.current.has(it.id) && due(it.id));
    if (!pending.length) return;
    const byPlan = new Map<string, Iteration[]>();
    for (const it of pending) { const planId = String(it.variant_angle).match(/^Reference creative ([0-9a-f-]{36})/)![1]; byPlan.set(planId, [...(byPlan.get(planId) || []), it]); finishingRef.current.add(it.id!); }
    (async () => {
      for (const [planId, rows] of byPlan) {
        try {
          const { data: plan, error } = await supabase.functions.invoke("get-creative-plan", { body: { plan_id: planId, client_id: clientId } });
          if (error || !plan?.id) throw new Error("plan unavailable");
          await finishIterations(rows.map((r, i) => ({ id: r.id!, media_urls: r.media_urls || [], frames: [], finishing: r.finishing || undefined })), { ...(plan as ProductionPlan), client_id: clientId }, { platform: plan.platform || post?.platform, format: plan.format || post?.format });
          refreshMedia();
        } catch (e) {
          console.warn("[PostPanel] finishing failed:", e);
          for (const r of rows) {
            finishingRef.current.delete(r.id!);
            const tries = (finishTries.current.get(r.id!)?.tries ?? 0) + 1;
            finishTries.current.set(r.id!, { tries, at: Date.now() });
          }
          // The next try, when one is left, comes after the wait.
          if (rows.some((r) => (finishTries.current.get(r.id!)?.tries ?? 0) < FINISH_TRIES)) window.setTimeout(() => setFinishClock((n) => n + 1), FINISH_RETRY_MS);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFinishIds, isMoburstStaff, clientId, finishClock]);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewIsVideo, setPreviewIsVideo] = useState(false);
  // A post planned as a Reel opens on the tab that makes one. The Design tab
  // only ever produced stills, so clicking it on a video recommendation handed
  // back the wrong asset with nothing to say so.
  const plannedVideo = isVideoFormat(post?.format, post?.platform);
  // A Story is posted by hand: its panel has Message and Design, no Schedule and no Video; its header links it to its post (StoryLinks.tsx).
  const story = isStoryPost(post);
  const [tab, setTab] = useState<string>("copy");
  // A video post's one media tab becomes Video once its design settings load;
  // a click on the older Video list during that moment moves over to it.
  const videoDesignsReady = plannedVideo && designsReady;
  useEffect(() => {
    if (videoDesignsReady && tab === "video") setTab("design");
  }, [videoDesignsReady, tab]);
  if (!post) return null;

  // A design a person uploaded shows in the Design tab whatever it is; the older tiles are of what was made here.
  const madeHere = postIterations.filter((it) => !isUploadedDesign(it));
  const imageTiles = tilesFromIterations(madeHere, (u) => !isVideoUrl(u));
  const videoTiles = tilesFromIterations(madeHere, isVideoUrl);
  // One design per post; earlier ones stay on the post to switch back to. A
  // video post's design is its video (cover card, footage, end card).
  const videoDesigns = plannedVideo && designsReady;
  // The Video tab lists the videos a post already has; it makes none.
  const showVideoTab = !videoDesigns && !story && videoTiles.length > 0;
  // The client's own users send their posts to Sprout too (Lital, 23 Dec 2026: "Clients send too").
  const showScheduleTab = !story && sendsToSprout;
  const versions = designVersions(postIterations, videoDesigns ? isVideoUrl : (u) => !isVideoUrl(u));
  const uploads = versions.filter((v) => v.uploaded);
  const uploadOwn = clientId && post._calendarPostKey ? <UploadOwnButton pick={pickOwn} /> : null;
  const uploadHint = uploadOwn ? <UploadOwnHint platform={post.platform} /> : null;
  const designAspect = tileAspectFor({ ...post, carousel_orientation: orientation }) || "aspect-[4/5]";
  const otherTiles = imageTiles.filter((t) => !isDesignOption({ variant_angle: t.variantAngle }));
  // The format as the cards show it: its kind's label, never the planner's raw text.
  const formatText = formatLabel(post.format, post.platform);
  const isCarouselPost = /carousel|document|pdf/i.test(String(post.format || "")) || (versions[0]?.urls.length ?? 0) > 1;
  // The design in use, shown small on the Copy tab and on the Schedule summary.
  const designThumb = mediaInUse(postIterations)[0] ?? null;
  const dayLabel = postDay ? shortDate(postDay) : String(post.date_label || "");

  const openPreview = (url: string, video: boolean) => {
    setPreviewUrl(url);
    setPreviewIsVideo(video);
  };

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="right"
          // pb-24: the design status bar lies over the panel's bottom edge, so its last line can scroll clear of it.
          className="w-full sm:max-w-2xl overflow-y-auto pb-24 print:hidden bg-[rgba(11,12,16,0.92)] backdrop-blur-[60px] border-l border-white/[0.08]"
        >
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 flex-wrap t-h3">
              {pagesOf(post).map((p) => <PlatformBadge key={p} platform={p} size="sm" />)}
              {formatText && (
                <Badge
                  variant="outline"
                  className="t-badge tracking-[-0.2px] py-0.5 px-2 rounded-full border-white/15"
                >
                  {formatText}
                </Badge>
              )}
              {post.posting_time && (
                <span className="t-label">
                  {post.posting_time}
                </span>
              )}
              {/* Add a Story, open the post's Story, or open a Story's post: on every tab, for staff and the client's users. */}
              <StoryLinks post={post} clientId={clientId} />
              <SharePost post={post} clientId={clientId} sentThere={sends.length > 1 && !!sends[1].row} />
              {isMoburstStaff && post._calendarPostId && (
                <span className="ml-auto mr-6">
                  <CalendarPostActions postId={post._calendarPostId} clientId={clientId} date={String(post.date_label || "")} onDone={() => onOpenChange(false)} />
                </span>
              )}
            </SheetTitle>
          </SheetHeader>
          <SheetDescription className="sr-only">Review the copy and creative for this post.</SheetDescription>

          {notYet.line && <NotYet className="mt-4">{notYet.line}</NotYet>}
          {/* What the client said on an approval link, above every tab. */}
          <ClientFeedback postKey={post._calendarPostKey} copy={postCopyOf(post)} media={mediaInUse(postIterations)} />
          <Tabs value={tab === "schedule" && !showScheduleTab ? "copy" : tab} onValueChange={setTab} className="mt-4">
            <TabsList className={`grid ${TAB_COLUMNS[2 + (showVideoTab ? 1 : 0) + (showScheduleTab ? 1 : 0)]}`}>
              <TabsTrigger data-track="post.tab.copy" value="copy">{story ? "Message" : "Copy"}</TabsTrigger>
              {/* A video post's design is made as a video, so its one media tab is Video. */}
              <TabsTrigger data-track="post.tab.design" value="design">{videoDesigns ? "Video" : plannedVideo ? "Cover" : "Design"}</TabsTrigger>
              {showVideoTab && (
                <TabsTrigger data-track="post.tab.video" value="video" className="gap-1.5">
                  Video
                  {plannedVideo && <span className="h-1.5 w-1.5 rounded-full bg-[#b9e045]" aria-hidden />}
                </TabsTrigger>
              )}
              {showScheduleTab && <TabsTrigger data-track="post.tab.schedule" value="schedule">Schedule</TabsTrigger>}
            </TabsList>

            {/* Copy tab */}
            <TabsContent value="copy" className="mt-4 space-y-4">
              {designThumb && (
                <button data-track="post.copy.open-design"
                  type="button"
                  onClick={() => setTab("design")}
                  aria-label="Open the design"
                  className="group block w-28 overflow-hidden rounded-[12px] border border-white/[0.08] hover:border-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors"
                >
                  <DesignThumb url={designThumb} aspect={tileAspectFor(post) || "aspect-[4/5]"} />
                </button>
              )}
              <CopyEditor post={post} clientId={clientId} reportId={reportId} brand={clientContext?.client_name ?? null} onCopySaved={(updated) => {
                setEditedPost(updated);
                onCopySaved?.(updated);
              }} />
            </TabsContent>

            {/* Design tab */}
            <TabsContent value="design" className="mt-4 space-y-4">
              {clipNote && <p role="status" className="t-secondary">{clipNote}</p>}
              {pendingClip && !uploadingClip && (
                <div className="glass-inner p-inner flex items-center justify-between gap-3" role="status">
                  <p className="t-secondary min-w-0 break-words">{pendingClip.name} is not uploaded yet.</p>
                  <Button data-track="post.video.upload-clip" size="sm" variant="outline" className="shrink-0" onClick={() => void uploadClip(pendingClip)}>Upload</Button>
                </div>
              )}
              {designsReady ? (
                <>
                  <p className="t-h4">{videoDesigns || isVideoMedia(currentDesign(versions)?.urls[0] ?? "") ? "Video" : isCarouselPost ? "Carousel" : "Design"}</p>
                  {canChooseOrientation(post) && !videoDesigns && (
                    <OrientationToggle value={orientation} onChange={(v) => setShapeFor({ key: post._calendarPostKey as string, value: v })} held={preparingDesigns ? "A carousel is being prepared. Choose the shape for the next one when it is ready." : null} />
                  )}
                  <PostDesign
                    // QA 2 Dec 2026, C1-02: one per post, so a Regenerate note typed for one post never stays open on the next.
                    key={post._calendarPostKey}
                    versions={versions}
                    preparing={preparingDesigns ? designRequest : null}
                    notMade={endedWithoutDesign(designRequest) ? designRequest : null}
                    // A filmed post offers its two ways whenever it has no video yet, whatever was tried last.
                    onCamera={filmedReason}
                    textOnly={isTextOnlyFormat(post.format)}
                    onUploadClip={uploadClip}
                    uploadingClip={uploadingClip}
                    isStaff={isMoburstStaff}
                    // A video is made in its platform's upload size (the request's own): its frame has that shape until it loads.
                    aspect={videoDesigns ? videoAspectClass(designRequest?.upload_size) : designAspect}
                    filenameStub={`design-${post.platform || "post"}`}
                    onCreate={() => void startFromButton()}
                    onRegenerate={(note, logoSpot) => startDesigns(undefined, note, logoSpot)}
                    brand={clientContext?.client_name ?? null}
                    onMakeFromPosts={() => void startFromButton("posts")}
                    filmedReason={filmedReason}
                    shotBrief={isMoburstStaff ? shotBrief ?? null : null}
                    shotBriefMissing={isMoburstStaff && !shotBrief && briefState === "none"}
                    onAskShotBrief={() => void askForBrief()}
                    creating={startingDesigns}
                    onUse={applyDesign}
                    usingId={usingId}
                    onFeedback={designFeedback}
                    feedbackLine={notYet.line === NOT_YET.feedback ? notYet.line : null}
                    waitingForCopy={!postCopyOf(post).trim()}
                    storyFileName={story ? storyFileName(clientContext?.client_name, String(post.date_label || "")) : null}
                    heldWhy={designHeldWhy}
                    upload={uploadOwn}
                    uploadHint={uploadHint}
                  />
                  {!isClient && otherTiles.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <p className="t-label">Other media for this post</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {otherTiles.map((tile, i) => (
                          <MediaTileCard
                            key={`${tile.iterationId || "media"}:${tile.url}:${i}`}
                            tile={tile}
                            index={i}
                            isVideo={false}
                            tileAspect={tileAspectFor(post)}
                            filenameStub={`design-${post.platform || "post"}`}
                            onPreview={() => openPreview(tile.url, false)}
                            onUse={applyDesign}
                            using={usingId === tile.iterationId}
                            feedbackLine={notYet.line === NOT_YET.feedback ? notYet.line : null}
                            onFeedback={onFeedback ? tileFeedback : undefined}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {/* A design made elsewhere needs no design setup: it can be uploaded and used before that is ready. */}
                  {uploads.length > 0 ? (
                    <PostDesign
                      key={post._calendarPostKey}
                      versions={uploads}
                      preparing={null}
                      isStaff={isMoburstStaff}
                      aspect={designAspect}
                      filenameStub={`design-${post.platform || "post"}`}
                      onCreate={() => {}}
                      creating={false}
                      onUse={applyDesign}
                      usingId={usingId}
                      onFeedback={designFeedback}
                      storyFileName={story ? storyFileName(clientContext?.client_name, String(post.date_label || "")) : null}
                      canMake={false}
                      upload={uploadOwn}
                    />
                  ) : imageTiles.length > 0 && uploadOwn && <div className="flex flex-wrap items-center gap-3">{uploadOwn}{uploadHint}</div>}
                  {(uploads.length === 0 || imageTiles.length > 0) && <div className="min-w-0">
                    <p className="t-h4">
                      {imageTiles.length > 0
                        ? `${imageTiles.length} design${imageTiles.length === 1 ? "" : "s"}`
                        : "No designs yet"}
                    </p>
                    <p className="t-secondary">
                      {imageTiles.length > 0
                        ? "Click a design to see it at full size."
                        : waitingText ?? "Designs for this post appear here."}
                    </p>
                  </div>}

                  {imageTiles.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {imageTiles.map((tile, i) => (
                        <MediaTileCard
                          key={`${tile.iterationId || "media"}:${tile.url}:${i}`}
                          tile={tile}
                          index={i}
                          isVideo={false}
                          tileAspect={tileAspectFor(post)}
                          filenameStub={`design-${post.platform || "post"}`}
                          onPreview={() => openPreview(tile.url, false)}
                          // Who can put an older design in use: the shared rule (QA 2 Dec 2026, F2-02, whoActs.ts).
                          onUse={canAct("design", { isClient }, { designsReady }) ? applyDesign : undefined}
                          using={usingId === tile.iterationId}
                          feedbackLine={notYet.line === NOT_YET.feedback ? notYet.line : null}
                          onFeedback={isClient || !onFeedback ? undefined : tileFeedback}
                        />
                      ))}
                    </div>
                  ) : uploads.length === 0 && (
                    <div className="glass-inner border-dashed border-white/10 p-8 text-center space-y-2">
                      <Sparkles className="h-6 w-6 mx-auto text-muted-foreground/60" />
                      <p className="t-secondary">No designs for this post yet.</p>
                      {uploadOwn && <div className="space-y-2">{uploadOwn}{uploadHint}</div>}
                    </div>
                  )}
                </>
              )}
            </TabsContent>

            {/* Video tab */}
            <TabsContent value="video" className="mt-4 space-y-4">
              <div>
                <p className="t-h4">{`${videoTiles.length} video${videoTiles.length === 1 ? "" : "s"}`}</p>
                <p className="t-secondary">Click any video to preview at full size.</p>
              </div>

              {videoTiles.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {videoTiles.map((tile, i) => (
                    <MediaTileCard
                      key={`${tile.iterationId || "media"}:${tile.url}:${i}`}
                      tile={tile}
                      index={i}
                      isVideo={true}
                      tileAspect={tileAspectFor(post)}
                      filenameStub={`video-${post.platform || "post"}`}
                      onPreview={() => openPreview(tile.url, true)}
                      onUse={applyDesign}
                      using={usingId === tile.iterationId}
                      feedbackLine={notYet.line === NOT_YET.feedback ? notYet.line : null}
                      onFeedback={isClient || !onFeedback ? undefined : tileFeedback}
                    />
                  ))}
                </div>
              ) : (
                <div className="glass-inner border-dashed border-white/10 p-8 text-center space-y-2">
                  <Sparkles className="h-6 w-6 mx-auto text-muted-foreground/60" />
                  <p className="t-secondary">
                    No videos generated for this post yet.
                  </p>
                </div>
              )}
            </TabsContent>

            {/* Schedule tab: hidden for Stories and a strategy-only client. */}
            {showScheduleTab && (
              <TabsContent value="schedule" className="mt-4 space-y-3">
                {/* The same state, in the same words, as the send dialog (sendStateOf). */}
                <div className="glass-inner p-inner flex items-center gap-4" data-testid="schedule-summary">
                  <div className="w-16 shrink-0 overflow-hidden rounded-[8px]">
                    {designThumb ? (
                      <DesignThumb url={designThumb} aspect={tileAspectFor(post) || "aspect-[4/5]"} />
                    ) : (
                      <div className={`${tileAspectFor(post) || "aspect-[4/5]"} flex items-center justify-center bg-[rgba(255,255,255,0.04)] border border-dashed border-white/10`}>
                        <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="t-h4 flex items-start gap-2">
                      {pagesOf(post).map((p) => <PlatformIcon key={p} platform={p} className="h-4 w-4 shrink-0 mt-0.5" />)}
                      <span className="min-w-0 break-words">{[pagesOf(post).join(" and "), formatText].filter(Boolean).join(" ")}</span>
                    </p>
                    <p className="t-label flex flex-wrap items-center gap-x-3 gap-y-1">
                      {dayLabel && <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5" aria-hidden />{dayLabel}</span>}
                      {post.posting_time && <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden />{post.posting_time}</span>}
                    </p>
                  </div>
                </div>
                {sends.length > 1
                  ? <div role="status" className="space-y-1">{sends.map((s) => <p key={s.page} className="t-secondary">{`${s.page}: ${sendStateLine(s.row, clientTimezone, sendClock, isClient)}`}</p>)}</div>
                  : <p className="t-secondary" role="status">{sendStateLine(scheduled, clientTimezone, sendClock, isClient)}</p>}
                {scheduled?.document_title && <SentDocumentTitle title={scheduled.document_title} isClient={isClient} />}
                {clientId ? (
                  <>
                    <Button data-track="post.schedule.send-to-sprout" onClick={() => setScheduleOpen(true)}>Send to {schedulingTool(isClient)}</Button>
                    <SchedulePostModal
                      open={scheduleOpen}
                      onOpenChange={setScheduleOpen}
                      post={post}
                      clientId={clientId}
                      reportId={reportId}
                      // What the Design tab shows as the post's media, from whichever group it is in.
                      generatedMediaUrls={mediaInUse(postIterations)}
                      documentUrl={documentInUse(postIterations)}
                      isClient={isClient}
                      clientTimezone={clientTimezone}
                    />
                  </>
                ) : (
                  <p className="t-secondary">
                    This post can't be scheduled from here.
                  </p>
                )}
              </TabsContent>
            )}
          </Tabs>
          {/* The Design tab says this post's own status; on the other tabs one line does. */}
          {tab !== "design" && ownStatusLine(designRequest) && <NotYet className="mt-6">{ownStatusLine(designRequest)}</NotYet>}
          {uploadOwn && (
            <UploadOwnDesign
              key={post._calendarPostKey}
              pick={pickOwn}
              clientId={clientId}
              reportId={reportId}
              post={post}
              inSprout={!story && !!scheduled}
              isClient={isClient}
              onUploaded={async () => { await refreshMedia(); toast.success("In use for this post"); }}
            />
          )}
        </SheetContent>
      </Sheet>

      {/* Full-size preview overlay */}
      <Dialog open={!!previewUrl} onOpenChange={(o) => !o && setPreviewUrl(null)}>
        <DialogContent className="max-w-5xl bg-black/95 border-white/10 p-0 overflow-hidden">
          {/* Radix labels a dialog by its Title. Without one the dialog is
              announced with no name and Radix logs an error. */}
          <DialogTitle className="sr-only">Full-size preview</DialogTitle>
          {previewUrl && previewIsVideo && (
            <video
              src={previewUrl}
              className="w-full h-auto max-h-[88vh]"
              controls
              autoPlay
              loop
            />
          )}
          {previewUrl && !previewIsVideo && (
            <img
              src={previewUrl}
              alt="Full-size preview"
              className="w-full h-auto max-h-[88vh] object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A small, cover-fitted view of a post's design (an image, or a video's first frame). */
function DesignThumb({ url, aspect }: { url: string; aspect: string }) {
  return (
    <div className={`${aspect} w-full bg-[rgba(255,255,255,0.04)]`}>
      {isVideoUrl(url)
        ? <video src={url} className="h-full w-full object-cover" muted preload="metadata" />
        : <img src={url} alt="" className="h-full w-full object-cover" />}
    </div>
  );
}

interface TileCardProps {
  tile: MediaTile;
  index: number;
  isVideo: boolean;
  /** The box this variant is shown in, matched to the ratio it was made at. */
  tileAspect?: string;
  filenameStub: string;
  onPreview: () => void;
  /** Resolves to whether the feedback got through. */
  onFeedback?: (iterationId: string, verdict: "rejected" | "archived", ...details: [reason?: string, note?: string]) => Promise<boolean>;
  /** Put this one in use for the post: the design's own Use, which leaves every other one of the post not in use. */
  onUse?: (iterationId: string) => void;
  using?: boolean;
  /** The line the panel shows when Not right got no answer, shown inside the dialog the person is looking at. */
  feedbackLine?: string | null;
}

function MediaTileCard({
  tile,
  index,
  isVideo,
  tileAspect,
  filenameStub,
  onPreview,
  onFeedback,
  onUse,
  using,
  feedbackLine,
}: TileCardProps) {
  // Only a design option goes in use: the server answers "no longer available" to anything else (QA 15 Dec 2026, D1).
  const canUse = !!tile.iterationId && !!onUse && isDesignOption({ variant_angle: tile.variantAngle });
  const canReview = !!tile.iterationId && !!onFeedback;
  const [rejecting, setRejecting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const noun = isVideo ? "video" : "design";
  // A tile takes the design's own shape once it has loaded: a design or a video is made in its platform's upload size.
  const { ratio, onLoad } = useNaturalRatio();
  const { ratio: videoShape, onLoadedMetadata } = useVideoRatio();
  // A vertical video keeps the tile it always had; only a landscape one takes its own shape.
  const shown = isVideo ? (videoShape !== null && videoShape > 1 ? videoShape : null) : ratio;
  const shaped = shown !== null;
  // The same words as the post's own design: Not right and Delete.
  const submit = async (verdict: "rejected" | "archived", reason?: string, note?: string): Promise<boolean> => {
    if (!tile.iterationId || !onFeedback) return false;
    setBusy(true);
    try {
      return verdict === "rejected" ? await onFeedback(tile.iterationId, verdict, reason, note) : await onFeedback(tile.iterationId, verdict);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={`glass-inner overflow-hidden border ${
        tile.isSelected ? "border-primary/60 ring-1 ring-primary/40" : "border-white/5"
      }`}
    >
      <button data-track="post.design.open-tile"
        type="button"
        onClick={onPreview}
        className={`block w-full bg-black relative group ${shaped ? "" : tileAspect || (isVideo ? "aspect-[9/16]" : "aspect-square")}`}
        style={shaped ? { aspectRatio: String(shown) } : undefined}
      >
        {isVideo ? (
          <video src={tile.url} className="w-full h-full object-contain" muted loop preload="metadata" onLoadedMetadata={onLoadedMetadata} />
        ) : (
          <img src={tile.url} alt={`Variant ${index + 1}`} className="w-full h-full object-contain" onLoad={onLoad} />
        )}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
          <Expand className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
        </div>
        {tile.isSelected && (
          <span className="absolute top-2 left-2 bg-primary text-primary-foreground rounded-full p-1.5">
            <Check className="h-3 w-3" />
          </span>
        )}
      </button>

      {/* The tile's actions wrap onto a second line in a half-width tile instead of running out of it. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2 py-1.5 bg-[rgba(0,0,0,0.4)]">
        <span className="t-secondary uppercase tracking-wide">
          #{index + 1}
        </span>
        <div className="flex flex-wrap items-center justify-end gap-1">
          {/* The label shows on any tile in use; only a design option can be put in use. */}
          {!!tile.iterationId && !!onUse && tile.isSelected ? (
            <span className="inline-flex items-center gap-1 px-2 text-sm text-primary">
              <Check className="h-3 w-3" aria-hidden />
              In use for this post
            </span>
          ) : canUse && (
            <Button data-track="post.design.use-tile"
              variant="ghost"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onUse!(tile.iterationId!); }}
              disabled={using}
              aria-label="Use for this post"
            >
              {using ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Check className="h-3 w-3" aria-hidden />}
              Use
            </Button>
          )}
          {canReview && (
            <>
              <Button data-track="post.design.reject-tile" variant="ghost" size="sm" aria-label="Not right: tell us why" onClick={() => setRejecting(true)} disabled={busy}>
                <ThumbsDown className="h-3.5 w-3.5" />Not right
              </Button>
              <Button data-track="post.design.delete-tile" variant="ghost" size="icon-sm" aria-label={`Delete this ${noun}`} onClick={() => setDeleteOpen(true)} disabled={busy}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          <Button data-track="post.design.download-tile" asChild variant="ghost" size="sm">
            <a
              href={tile.url}
              download={`${filenameStub}-${index + 1}.${isVideo ? "mp4" : "png"}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
            >
              <Download /> Download
            </a>
          </Button>
          <ConfirmDialog
            track="post.design.delete-tile"
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            title={`Delete this ${noun}?`}
            description="It's removed from this post. To say what was wrong so the next designs improve, use Not right instead."
            confirmLabel="Delete"
            onConfirm={async () => { setDeleteOpen(false); await submit("archived"); }}
          />
          <FeedbackDialog
            open={rejecting}
            isCurrent={false}
            noun={noun}
            line={feedbackLine}
            onOpenChange={setRejecting}
            onSubmit={async (reason, note) => { if (await submit("rejected", reason, note)) setRejecting(false); }}
          />
        </div>
      </div>
    </div>
  );
}
