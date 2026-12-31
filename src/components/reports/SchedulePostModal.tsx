import { useState, useEffect } from "react";
import { formatDateTime, platformKey, platformName, schedulingTool, sproutDraftLine, timeZoneName } from "@/lib/display";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Calendar, Clock, Send, Loader2, Image as ImageIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { dateInputOf, scheduledInstant, timeInputOf } from "@/lib/calendarDate";
import { sendQuietly } from "@/lib/quietSend";
import { invokeErrorCode } from "@/lib/invokeError";
import { postCopyOf } from "@/lib/postCopy";
import { PlatformIcon } from "@/lib/platform-config";
import { CopyDocumentTitle } from "@/components/reports/calendar/DocumentTitle";
import { DOCUMENT_TITLE_MAX, documentTitle, networkKey, publishProblems, sentAsPdf } from "../../../supabase/functions/_shared/sprout/publishRules";
import { SEND_RUN_LIMIT_MS, sendCanStillBeRunning } from "../../../supabase/functions/schedule-sprout-post/sendWindow";
import { hashtagList } from "../../../supabase/functions/_shared/text/hashtags";
import { otherPage, pagesOf } from "../../../supabase/functions/_shared/calendar/bothPages";

interface SchedulePostModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  post: any;
  clientId: string;
  /** The report that planned the post; posts added to the calendar by hand have none. */
  reportId?: string;
  generatedMediaUrls?: string[];
  /** The PDF a person uploaded as the post's design; generatedMediaUrls are its pages. */
  documentUrl?: string | null;
  clientTimezone?: string;
  /** One of the client's own users is sending: the words are theirs, and Moburst's own profile list is not asked for. */
  isClient?: boolean;
}

export interface ScheduledRow { id: string; platform?: string | null; post_content?: string | null; scheduled_time?: string | null; status?: string | null; calendar_post_key?: string | null; sprout_post_id?: string | null; created_at?: string | null; document_title?: string | null }

/**
 * A post sent to Sprout: "scheduled" for a set time, or "sent_now" for the earliest minute (schedule-sprout-post/send.ts).
 * "asked" (Sprout is being asked) and "unconfirmed" (the send ended without Sprout's answer) may have a post in
 * Sprout, so they read as sent, never as not sent.
 */
// QA 22 Nov 2026: "published" (allowed by the table) is a sent post too; left out, it read as not sent.
const SENT = ["scheduled", "sent_now", "asked", "unconfirmed", "published"];

/** A send that holds its post: Sprout was asked and no post id was written. The table allows one per post. */
const holdsPost = (r: ScheduledRow) => (r.status === "asked" || r.status === "unconfirmed") && !r.sprout_post_id;

/**
 * Where a post's send stands, decided here once for every screen that shows it (the post panel's Schedule tab
 * and this dialog):
 * - "none": not sent.
 * - "being_sent": Sprout is being asked, no post id is written yet, and the send can still be running, so its
 *   answer may still come (sendWindow.ts, the edge function's own time limit from the row's created_at).
 * - "unconfirmed": the send is over and no post id was ever written: it ended without Sprout's answer
 *   ("unconfirmed"), or it stopped before it wrote anything ("asked" past its run). Sprout's API retrieves a post
 *   by its id only, so nothing can look it up; sending again closes that row.
 * - "sent": a draft is in Sprout for its time.
 */
export type SendState = "none" | "being_sent" | "unconfirmed" | "sent";

export function sendStateOf(row: ScheduledRow | null | undefined, now: number = Date.now()): SendState {
  if (!row) return "none";
  if (!holdsPost(row)) return "sent";
  if (row.status === "unconfirmed") return "unconfirmed";
  return sendCanStillBeRunning(row.created_at, now) ? "being_sent" : "unconfirmed";
}

const stillReadingLine = (tool: string) => `Not sent yet: ${tool} is still reading the video. Send it again in a few minutes.`;
const upFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The one line that says a post's send state. A client reads it without the scheduling tool's name. */
export function sendStateLine(row: ScheduledRow | null | undefined, timeZone?: string, now: number = Date.now(), isClient = false): string {
  const tool = schedulingTool(isClient);
  const state = sendStateOf(row, now);
  if (state === "being_sent") return `This post is being sent to ${tool}.`;
  if (state === "unconfirmed") return `${upFirst(tool)} did not confirm this post. Send it again to be sure it is there.`;
  // A post the profile published is marked published by the worker's sweep (run-scheduled-jobs/sentPosts.ts, P61-03).
  const at = formatDateTime(row?.scheduled_time, { timeZone, year: false });
  if (row?.status === "published" && at) return `Posted from ${tool} for ${at}.`;
  return sproutDraftLine(row?.scheduled_time, timeZone, isClient);
}

/**
 * The clock a send state is read at, for a screen that shows one post's send (a row) or several (the calendar
 * board's rows): the screen draws again the moment the next send shown can no longer be running, so "being
 * sent" turns to "not confirmed" by itself, and then again for the one after it.
 */
export function useSendClock(rows: ScheduledRow | ScheduledRow[] | null | undefined): number {
  const [, redraw] = useState(0);
  const now = Date.now();
  const ends = (Array.isArray(rows) ? rows : rows ? [rows] : [])
    .filter((r) => r.status === "asked" && !r.sprout_post_id)
    .map((r) => Date.parse(r.created_at ?? "") + SEND_RUN_LIMIT_MS)
    .filter((end) => Number.isFinite(end) && end >= now);
  const endsAt = ends.length ? Math.min(...ends) : NaN;
  useEffect(() => {
    const wait = endsAt - Date.now();
    if (!Number.isFinite(wait) || wait < 0) return;
    const timer = setTimeout(() => redraw((n) => n + 1), wait + 1);
    return () => clearTimeout(timer);
  }, [endsAt]);
  return Date.now();
}

/** What identifies a send row as it stands: it changes when the row is settled, closed or replaced. */
const rowKey = (r: ScheduledRow | null | undefined) => (r ? JSON.stringify([r.id, r.status ?? null, r.sprout_post_id ?? null, r.created_at ?? null]) : "none");

/** The row that says where a post's send stands: the one holding it if any, else the newest sent one. */
function standingRow(rows: ScheduledRow[]): ScheduledRow | null {
  if (!rows.length) return null;
  const held = rows.find(holdsPost);
  if (held) return held;
  return rows.reduce((a, b) => (Date.parse(b.created_at ?? "") > Date.parse(a.created_at ?? "") ? b : a));
}

/**
 * This post's Sprout post, if it has one: by the calendar post's key, else by platform and the start of the copy.
 * `page` names one platform of a shared post (Facebook and Instagram): each has a send of its own.
 */
export function scheduledFor(rows: ScheduledRow[] | null | undefined, post: { _calendarPostKey?: string; platform?: string; copy?: string } | null, page?: string): ScheduledRow | null {
  if (!post) return null;
  const live = (rows ?? []).filter((r) => SENT.includes(r.status ?? "scheduled"));
  if (page) return standingRow(live.filter((r) => !!post._calendarPostKey && r.calendar_post_key === post._calendarPostKey && platformKey(r.platform || post.platform) === platformKey(page)));
  // A Facebook or Instagram post that is not shared never reads a send made for the other one.
  const other = otherPage(post.platform);
  const byKey = post._calendarPostKey ? standingRow(live.filter((r) => r.calendar_post_key === post._calendarPostKey && !(other && r.platform && platformKey(r.platform) === platformKey(other)))) : null;
  if (byKey) return byKey;
  const platform = (post.platform || "").toLowerCase();
  const copy = postCopyOf(post).trim().slice(0, 200);
  return standingRow(live.filter((r) => !r.calendar_post_key && (r.platform || "").toLowerCase() === platform && copy && (r.post_content || "").trim().slice(0, 200) === copy));
}

/** One page a post goes to, and where its send stands. */
export interface PageSend { page: string; row: ScheduledRow | null; state: SendState }

/** Where a post stands on each page it goes to: one for every post, two for a shared one. */
export function pageSends(rows: ScheduledRow[] | null | undefined, post: Parameters<typeof scheduledFor>[1] & { _alsoOn?: string; format?: string } | null, now: number = Date.now()): PageSend[] {
  const pages = pagesOf(post);
  if (pages.length < 2) {
    const row = scheduledFor(rows, post);
    return [{ page: post?.platform ?? "", row, state: sendStateOf(row, now) }];
  }
  return pages.map((page) => { const row = scheduledFor(rows, post, page); return { page, row, state: sendStateOf(row, now) }; });
}

/** "partial": a shared post that is in Sprout for one of its two pages. */
export type PostSendState = SendState | "partial";

/** One state for the whole post, for its card and chip. */
export function postSendState(sends: PageSend[]): PostSendState {
  if (sends.some((s) => s.state === "being_sent")) return "being_sent";
  if (sends.some((s) => s.state === "unconfirmed")) return "unconfirmed";
  const missing = sends.filter((s) => s.state === "none").length;
  return missing === 0 ? "sent" : missing === sends.length ? "none" : "partial";
}

/** How long a send waits for the client's rows to be read again before it settles on the function's answer. */
const ROWS_WAIT_MS = 3_000;

async function readScheduledPosts(clientId: string): Promise<ScheduledRow[]> {
  const { data, error } = await supabase.from("scheduled_posts").select("*").eq("client_id", clientId);
  if (error) throw error;
  return (data || []) as ScheduledRow[];
}

/** The client's Sprout posts, as the post panel and this dialog read them. */
export function useScheduledPosts(clientId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["scheduled-posts-full", clientId],
    enabled: !!clientId && enabled,
    retry: true,
    queryFn: () => readScheduledPosts(clientId!),
  });
}

/**
 * Sends one post to the client's Sprout profile (Lital's decision 4, 19 Oct
 * 2026: staff schedule each post), for a set time or now. Sprout's API takes
 * posts as drafts only, so the post arrives in Sprout as a draft and is
 * approved there (Lital, 3 Nov 2026: released as drafts, with words that say
 * so). The post is checked against what the network accepts while it is
 * prepared here, with the same rules the server checks (publishRules.ts), so
 * Sprout never refuses it; the one-minute rule is for a set time only. A
 * request that does not get through is sent again quietly. The dialog then
 * shows the post's state: sent as a draft for a time, or not sent yet, never
 * a failure.
 */
export function SchedulePostModal({
  open,
  onOpenChange,
  post,
  clientId,
  reportId,
  generatedMediaUrls = [],
  documentUrl = null,
  clientTimezone = "UTC",
  isClient = false,
}: SchedulePostModalProps) {
  const queryClient = useQueryClient();
  // A shared post (Facebook and Instagram, bothPages.ts) goes to two pages in one press; every other post to one.
  // What a page's send came to is kept by page, so one that did not go through is sent again alone.
  const postPages = pagesOf(post);
  const pages = postPages.length ? postPages : [String(post?.platform ?? "")];
  const shared = pages.length > 1;
  const [selectedProfiles, setSelectedProfiles] = useState<Record<string, string>>({});
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [postContent, setPostContent] = useState("");
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [scheduling, setScheduling] = useState(false);
  /** The pages this press did not reach. */
  const [notScheduledOn, setNotScheduledOn] = useState<string[]>([]);
  /** The pages where Sprout was still reading a large video when the send stopped waiting for it. */
  const [stillReadingOn, setStillReadingOn] = useState<string[]>([]);
  /** A LinkedIn PDF's title as the person wrote it; null while it is the copy's own first sentence. */
  const [writtenTitle, setWrittenTitle] = useState<string | null>(null);
  /**
   * The server held the last press because another send of this post holds it (code send_in_progress): the key
   * of the row that holds the post then, by page. Said on screen only, for as long as that row is the one holding it.
   */
  const [heldOn, setHeldOn] = useState<Record<string, string>>({});
  /** The row this press made on each page, as the server said it, with the answer of the rows query that stood when it was set. */
  const [justSent, setJustSent] = useState<Record<string, { row: ScheduledRow; answeredAt: number }>>({});
  /** "schedule": the set date and time. "now": the earliest minute Sprout takes. */
  const tool = schedulingTool(isClient);
  const [mode, setMode] = useState<"schedule" | "now">("schedule");
  const mediaSignature = JSON.stringify(generatedMediaUrls);

  // QA 2 Dec 2026, C1-04: a profile matches the post by network, keyed one way for both (Sprout's "twitter" and the
  // calendar's "X" are one network). A hand-kept list of names had no "x", so no X post found its profile.

  // Sprout's own data for the profiles, when it answers; the assigned rows are enough without it.
  const { data: apiProfiles } = useQuery({
    queryKey: ["sprout-profiles-all"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("sprout-profiles", { body: {} });
      if (error || data?.error) throw new Error("not listed");
      return (data?.profiles || []) as any[];
    },
    enabled: open && !isClient,
    staleTime: 60_000,
  });

  // The client's assigned profiles: the only publishing targets. Read again until it answers.
  const { data: dbProfiles } = useQuery({
    queryKey: ["sprout-profiles-assigned", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("sprout_profiles").select("*").eq("client_id", clientId).neq("is_active", false);
      if (error) throw error;
      return (data || []) as any[];
    },
    enabled: open && !!clientId,
    retry: true,
  });

  const { data: scheduledRows, dataUpdatedAt } = useScheduledPosts(clientId, open);
  const profilesFor = (page: string) => (dbProfiles || []).filter((p: any) => !!platformKey(page) && platformKey(p.network_type) === platformKey(page)).map((dbP: any) => {
    const apiMatch = (apiProfiles || []).find((ap: any) => String(ap.id) === String(dbP.sprout_profile_id));
    return apiMatch ?? { ...dbP, id: dbP.sprout_profile_id, name: dbP.profile_name };
  });
  /** This post's row in Sprout for a page; a post on one platform has one row whatever its platform reads. */
  const rowOn = (rows: ScheduledRow[] | null | undefined, page: string) => scheduledFor(rows, post, shared ? page : undefined);
  const standing = pages.map((page) => {
    const scheduled = rowOn(scheduledRows, page);
    // The press's own row stands in only until the rows query answers again: from then on the rows say where the
    // post stands, so a change made elsewhere (another person's send, confirmed) shows here.
    const own = justSent[page];
    return { page, scheduled, sentState: own && own.answeredAt === dataUpdatedAt ? own.row : scheduled };
  });
  const clock = useSendClock(standing.flatMap((v) => (v.sentState ? [v.sentState] : [])));
  const views = standing.map((v) => {
    const profiles = profilesFor(v.page);
    return {
      ...v,
      profiles,
      profile: profiles.find((p: any) => String(p.id) === selectedProfiles[v.page]),
      state: sendStateOf(v.sentState, clock),
      held: heldOn[v.page] !== undefined && rowKey(v.scheduled) === heldOn[v.page],
      notScheduled: notScheduledOn.includes(v.page),
      stillReading: stillReadingOn.includes(v.page),
    };
  });
  /** The pages the next press sends to: those not in Sprout yet; when every page is, all of them again. */
  // A page the client has no account for waits; the other one still goes.
  const reachable = views.some((v) => v.profiles.length) ? views.filter((v) => v.profiles.length) : views;
  const pending = reachable.filter((v) => v.state !== "sent");
  /** Pages this window's last press did not get through to: sent again on their own, also when an earlier draft is there. */
  const missedPages = reachable.filter((v) => v.notScheduled || v.stillReading || v.held);
  const toSend = pending.length ? pending : missedPages.length ? missedPages : reachable;
  // What a post on one platform says about its one page.
  const { sentState, state: sendState, held: heldOnPress, profiles: displayProfiles, profile: selectedProfile, notScheduled, stillReading } = views[0];
  const autoSelected = displayProfiles.length === 1;
  const onlyProfiles = JSON.stringify(views.map((v) => [v.page, v.profiles.length === 1 ? String(v.profiles[0].id) : null]));

  useEffect(() => {
    if (!open) { setSelectedProfiles({}); setNotScheduledOn([]); setStillReadingOn([]); setHeldOn({}); setJustSent({}); setMode("schedule"); return; }
    const only = (JSON.parse(onlyProfiles) as Array<[string, string | null]>).filter((x): x is [string, string] => !!x[1]);
    if (only.length) setSelectedProfiles((cur) => ({ ...cur, ...Object.fromEntries(only) }));
  }, [open, onlyProfiles]);

  // ── Populate form fields ────────────────────────────────────────────────────
  // Filled when the dialog opens and when the post itself changes. The
  // calendar hands over a new post object each time it draws, so the post is
  // compared by what it says: a redraw never puts back what a person changed.
  const postSignature = post ? JSON.stringify([post._calendarPostKey, postCopyOf(post), post.hashtags, post.date_label, post.posting_time]) : "";
  useEffect(() => {
    if (open && post) {
      // Copy and hashtags, without repeating a hashtag the copy already has.
      let content = postCopyOf(post).trim();
      // A list whatever shape the post carries: a regenerated post may hold one string (QA 22 Nov 2026).
      const listed = hashtagList(post.hashtags);
      if (listed.length) {
        const tags = listed.map((h) => h.startsWith('#') ? h : `#${h}`);
        const existingTags = new Set((content.match(/#[\p{L}\p{N}_]+/gu) || []).map(tag => tag.toLowerCase()));
        const missingTags = [...new Set(tags)].filter((tag: string) => !existingTags.has(tag.toLowerCase()));
        if (missingTags.length) content += "\n\n" + missingTags.join(" ");
      }
      setPostContent(content);
      setWrittenTitle(null);
      setMediaUrls(JSON.parse(mediaSignature));
      setScheduledDate(dateInputOf(post.date_label));
      setScheduledTime(timeInputOf(post.posting_time));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, postSignature, mediaSignature]);

  // The send time in the client's zone. A time the clock change skips or
  // repeats, or a zone that is not one, is said in its own words.
  let sendAt: string | null = null;
  let timeProblem: string | null = null;
  if (mode === "schedule" && scheduledDate && scheduledTime) {
    try { sendAt = scheduledInstant(scheduledDate, scheduledTime, clientTimezone); } catch (e) { timeProblem = e instanceof Error ? e.message : "Enter a valid date and time."; }
  }
  const network = selectedProfile?.network_type || post?.platform;
  // A PDF a person uploaded goes to LinkedIn as the file it is.
  const ownPdf = networkKey(network) === "linkedin" ? documentUrl : null;
  // A shared post is checked against each page it is about to go to; what both say is said once.
  const problems = [...new Set((shared ? toSend.map((v) => v.profile?.network_type || v.page) : [network]).flatMap((on) => publishProblems({
    network: on,
    text: postContent,
    mediaUrls: ownPdf ? [ownPdf] : mediaUrls,
    sendAt: sendAt ?? "",
    format: post?.format,
  })))];
  const asPdf = !ownPdf && sentAsPdf({ network, format: post?.format, mediaUrls });
  const isDocument = asPdf || !!ownPdf;
  const title = writtenTitle ?? documentTitle(postContent);
  const titleMissing = isDocument && !title.trim();
  // Everything that keeps the button waiting, in words. The profile list says
  // itself while it loads and when the client has no account for the network.
  const waitingFor = [
    ...toSend.filter((v) => v.profiles.length > 1 && !v.profile).map((v) => (shared ? `Choose the ${v.page} profile to post to.` : "Choose the profile to post to.")),
    ...(mode === "now" ? [] : !scheduledDate && !scheduledTime ? ["Choose a date and time."] : !scheduledDate ? ["Choose a date."] : !scheduledTime ? ["Choose a time."] : []),
    ...(timeProblem ? [timeProblem] : []),
    ...(titleMissing ? ["Give the document a title."] : []),
    ...problems,
  ];
  const ready = toSend.every((v) => !!v.profile) && (mode === "now" || !!sendAt) && problems.length === 0 && !titleMissing;

  const rememberSent = (page: string, row: ScheduledRow) => {
    const answeredAt = queryClient.getQueryState(["scheduled-posts-full", clientId])?.dataUpdatedAt ?? 0;
    setJustSent((cur) => ({ ...cur, [page]: { row, answeredAt } }));
  };

  /** One page's send: the row it came to, or null when it did not go through (said on screen by page). */
  const sendPage = async (page: string, profileId: string, rows: ScheduledRow[] | null | undefined): Promise<ScheduledRow | null> => {
    const holder = rowOn(rows, page);
    const supersede = sendStateOf(holder, Date.now()) === "unconfirmed" ? holder?.id : undefined;
    // Sent again only when it never reached the server; the server retries Sprout itself.
    const { data, error } = await sendQuietly(() => supabase.functions.invoke("schedule-sprout-post", {
      body: {
        client_id: clientId,
        report_id: reportId ?? null,
        calendar_post_key: post?._calendarPostKey ?? null,
        sprout_profile_id: Number(profileId),
        platform: shared ? page : post.platform,
        // The server checks the post still goes to this page: it may have been taken off while the other one was sent.
        ...(shared ? { shared_page: true } : {}),
        format: post.format ?? null,
        ...(mode === "now" ? { send_now: true } : { scheduled_time: sendAt }),
        // Sending again a post Sprout never confirmed: that one earlier send is closed and this one goes.
        ...(supersede ? { supersede } : {}),
        post_content: postContent,
        media_urls: mediaUrls.length > 0 ? mediaUrls : undefined,
        ...(isDocument ? { document_title: title.trim() } : {}),
      },
    }));
    // QA 22 Nov 2026: the rows are read again, but the press waits for them only a short while. Their query is
    // retried until it answers, so a read that kept failing after a send that went through left Send spinning
    // and the dialog open over a post that was in Sprout. The outcome follows the function's own answer; the
    // rows go on being read in the background.
    await Promise.race([
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["scheduled-posts-full", clientId] }),
        queryClient.invalidateQueries({ queryKey: ["scheduled-posts", clientId] }),
      ]),
      new Promise((resolve) => setTimeout(resolve, ROWS_WAIT_MS)),
    ]);
    if (error || !(data as any)?.success) {
      console.warn("[schedule] not sent yet", error ?? (data as any)?.error);
      const replied = (data as { code?: unknown } | null)?.code;
      const code = error ? await invokeErrorCode(error) : typeof replied === "string" ? replied : null;
      // Another send of this post is going: the server says so by its code (a 409 can also be a profile in no
      // Sprout group, where nothing is being sent). The line stays while the refetched row that holds the post
      // is the one that held it, and goes when that row changes.
      if (code === "send_in_progress") {
        const key = rowKey(rowOn(queryClient.getQueryData<ScheduledRow[]>(["scheduled-posts-full", clientId]), page));
        setHeldOn((cur) => ({ ...cur, [page]: key }));
      }
      // The send ended without Sprout's answer: the post may be there, and the row says so in the description
      // ("Sprout did not confirm this post"). "This send did not go through" would say it is not. The dialog reads
      // the state from this local row until the rows query answers again, so it says so even when the refetch
      // did not.
      else if (code === "post_not_confirmed") rememberSent(page, { id: "just-sent", status: "unconfirmed", scheduled_time: sendAt });
      else if (code === "media_not_ready") setStillReadingOn((cur) => [...cur, page]);
      else setNotScheduledOn((cur) => [...cur, page]);
      return null;
    }
    const sent: ScheduledRow = { id: "just-sent", status: (data as any).status ?? (mode === "now" ? "sent_now" : "scheduled"), scheduled_time: (data as any).scheduled_time ?? sendAt };
    rememberSent(page, sent);
    return sent;
  };

  const handleSend = async () => {
    if (!ready || (mode === "schedule" && !sendAt)) return;
    setScheduling(true);
    setNotScheduledOn([]);
    setStillReadingOn([]);
    setHeldOn({});
    // Where the post's send stands now, read from the rows as they are and the clock at this press: only a send
    // that is over and was never confirmed is closed by this one.
    let rows = scheduledRows;
    let readNow = false;
    try {
      rows = await queryClient.fetchQuery({ queryKey: ["scheduled-posts-full", clientId], queryFn: () => readScheduledPosts(clientId), staleTime: 0, retry: false });
      readNow = true;
    } catch { /* the rows on screen */ }
    // A page's own answer is kept when the rows could not be read: without it a page already sent would read as not sent.
    if (readNow || !shared) setJustSent({});
    const again = !pending.length;
    const sent: ScheduledRow[] = [];
    let missed = false;
    // One page after another. A page someone else sent meanwhile is left as it is.
    for (const [i, v] of toSend.entries()) {
      // The page before this one can take minutes (a large video), so where this one stands is read again.
      if (i > 0) {
        rows = await queryClient.fetchQuery({ queryKey: ["scheduled-posts-full", clientId], queryFn: () => readScheduledPosts(clientId), staleTime: 0, retry: false }).catch(() => rows);
      }
      if (shared && !again && sendStateOf(rowOn(rows, v.page), Date.now()) === "sent") continue;
      const row = await sendPage(v.page, String(v.profile.id), rows);
      if (row) sent.push(row);
      else missed = true;
    }
    setScheduling(false);
    if (missed) return;
    const said = sent.length > 1 ? `Two drafts sent to ${tool}, one for ${pages[0]} and one for ${pages[1]}.` : sent.length ? sproutDraftLine(sent[0].scheduled_time, clientTimezone, isClient) : null;
    if (said) {
      if (isDocument) toast.success(said, { description: `Its document title is on the Schedule tab, ready to copy into ${tool}.` });
      else toast.success(said);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Send className="h-4 w-4" /> Send to {tool}
          </DialogTitle>
          <DialogDescription>
            {shared
              ? isClient ? "Each page gets its own draft in your scheduling tool, with the same copy and media." : "Each of the client's pages gets its own draft in Sprout, with the same copy and media."
              : sendState === "unconfirmed"
              ? sendStateLine(sentState, clientTimezone, Date.now(), isClient)
              : heldOnPress
              ? "This post is already being sent."
              : sendState === "none"
              ? isClient ? "The copy and media go to your scheduling tool." : "The copy and media go to the client's Sprout profile."
              : sendStateLine(sentState, clientTimezone, Date.now(), isClient)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="schedule-profile">{isClient ? (shared ? "Profiles" : "Profile") : shared ? "Sprout profiles" : "Sprout profile"}</Label>

            {!dbProfiles && (
              <div className="flex items-center gap-2 t-secondary py-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading profiles…
              </div>
            )}

            {shared && dbProfiles && views.map((v) => (
              <div key={v.page} role="group" aria-label={v.page} className="rounded-md border bg-[rgba(255,255,255,0.03)] px-3 py-2 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 t-body">
                  <PlatformIcon platform={v.page} className="h-4 w-4 shrink-0" />
                  <span className="font-medium">{v.page}</span>
                  {v.profiles.length === 1 && <span className="t-secondary">{v.profiles[0].name || v.profiles[0].native_name || "Profile"}</span>}
                </div>
                {v.profiles.length > 1 && (
                  <Select value={selectedProfiles[v.page] ?? ""} onValueChange={(id) => setSelectedProfiles((cur) => ({ ...cur, [v.page]: id }))}>
                    <SelectTrigger aria-label={`${v.page} profile`}><SelectValue placeholder="Select profile" /></SelectTrigger>
                    <SelectContent>
                      {v.profiles.map((profile: any) => <SelectItem key={String(profile.id)} value={String(profile.id)}>{profile.name || profile.native_name || "Profile"}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                <p role="status" className="t-secondary">
                  {!v.profiles.length ? `${isClient ? "You have" : "This client has"} no ${v.page} account in ${tool}.`
                    : v.stillReading ? stillReadingLine(tool)
                    : v.held ? "This post is already being sent."
                    : sendStateLine(v.sentState, clientTimezone, clock, isClient)}
                </p>
              </div>
            ))}

            {!shared && autoSelected && selectedProfile && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-[rgba(255,255,255,0.03)] px-3 py-2 t-body">
                <span className="font-medium">{selectedProfile.name || selectedProfile.native_name || "Profile"}</span>
                <Badge variant="secondary" className="t-label">{platformName(selectedProfile.network_type)}</Badge>
                <span className="ml-auto t-secondary">{isClient ? "Your" : "The client's"} {platformName(post?.platform)} account</span>
              </div>
            )}

            {!shared && !autoSelected && displayProfiles.length > 0 && (
              <Select value={selectedProfiles[pages[0]] ?? ""} onValueChange={(id) => setSelectedProfiles({ [pages[0]]: id })}>
                <SelectTrigger id="schedule-profile">
                  <SelectValue placeholder="Select profile" />
                </SelectTrigger>
                <SelectContent>
                  {displayProfiles.map((profile: any) => (
                    <SelectItem key={String(profile.id)} value={String(profile.id)}>
                      {profile.name || profile.native_name || "Profile"} ({platformName(profile.network_type)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {!shared && dbProfiles && displayProfiles.length === 0 && (
              <p className="t-secondary">{isClient ? "You have" : "This client has"} no {platformName(post?.platform) || "matching"} account in {tool}.</p>
            )}
          </div>

          <RadioGroup value={mode} onValueChange={(v) => setMode(v === "now" ? "now" : "schedule")} className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex items-center gap-2">
              <RadioGroupItem value="now" id="send-now" />
              <Label htmlFor="send-now" className="t-body font-normal">Send to {tool} now</Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="schedule" id="send-schedule" />
              <Label htmlFor="send-schedule" className="t-body font-normal">Send to {tool} for a set time</Label>
            </div>
          </RadioGroup>

          <p className="t-secondary">{isClient ? "It arrives in your scheduling tool as a draft, and is posted once it's approved there." : "It arrives in Sprout as a draft. Approve it there to post it."}</p>
          {mode === "schedule" && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="schedule-date" className="flex items-center gap-1"><Calendar className="h-3 w-3" aria-hidden="true" /> Date</Label>
              <Input id="schedule-date" type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="schedule-time" className="flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> Time ({timeZoneName(clientTimezone)})</Label>
              <Input id="schedule-time" type="time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} />
            </div>
          </div>}

          <div className="space-y-2">
            <Label htmlFor="schedule-copy">Post copy (includes hashtags)</Label>
            <Textarea id="schedule-copy" value={postContent} onChange={(e) => setPostContent(e.target.value)} rows={6} className="whitespace-pre-wrap" />
          </div>

          {isDocument && (
            <div className="space-y-2">
              <Label htmlFor="schedule-document-title">Document title</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="schedule-document-title" className="min-w-0 flex-1" value={title} maxLength={DOCUMENT_TITLE_MAX} onChange={(e) => setWrittenTitle(e.target.value)} />
                <CopyDocumentTitle title={title.trim()} />
              </div>
              <p className="t-secondary">LinkedIn shows it on the PDF. It can't be sent from here, so paste it into the draft's document title in {tool}.</p>
            </div>
          )}

          {mediaUrls.length > 0 && (
            <div className="space-y-2">
              <Label className="flex items-center gap-1">
                <ImageIcon className="h-3 w-3" /> Attached media ({mediaUrls.length} {mediaUrls.length === 1 ? "file" : "files"})
              </Label>
              {asPdf && <p className="t-secondary">These slides go to {tool} as one PDF, a slide per page.</p>}
              {ownPdf && <p className="t-secondary">The uploaded PDF goes to {tool} as it is.</p>}
              <div className={mediaUrls.length > 1 ? "grid grid-cols-2 gap-2" : ""}>
                {mediaUrls.map((url, i) => {
                  const isDataImage = url.startsWith("data:image/");
                  const isVideo = !isDataImage && (url.startsWith("data:video/") || url.startsWith("blob:") || /\.(mp4|webm|mov)(\?|#|$)/i.test(url) || url.includes("generativelanguage.googleapis.com") || url.includes("video")); // cost-guard: not a call (a Gemini file URL is recognised as a video)
                  return isVideo ? (
                    <video key={i} src={url} controls className="w-full max-h-48 rounded-md border object-contain" />
                  ) : (
                    <img key={i} src={url} alt={`Media ${i + 1}`} className="w-full max-h-48 object-contain rounded-md border" />
                  );
                })}
              </div>
            </div>
          )}

          {/* What the post still needs, as facts about the post; the button waits for them. */}
          {dbProfiles && views.some((v) => v.profiles.length > 0) && waitingFor.length > 0 && (
            <ul className="space-y-1" role="status">
              {waitingFor.map((p) => <li key={p} className="t-secondary">{p}</li>)}
            </ul>
          )}
          {/* The outcome of this press. With no earlier send, the post is not in Sprout; with one, only this press failed. */}
          {/* QA 22 Nov 2026 (P61-02): Sprout drafts cannot be changed or removed from here, so a second send adds a second draft. */}
          {!pending.length && !notScheduled && (
            <p className="t-secondary">{shared ? `Sending again makes a second draft in ${tool} for each page. The first drafts stay there until they are removed in ${tool}.` : `Sending again makes a second draft in ${tool}. The first draft stays there until it is removed in ${tool}.`}</p>
          )}
          {!shared && stillReading && <p role="status" className="t-secondary">{stillReadingLine(tool)}</p>}
          {shared && notScheduledOn.length > 0 && <p role="status" className="t-secondary">{`The draft for ${notScheduledOn.join(" and ")} did not go through. Everything above is kept as it is.`}</p>}
          {!shared && notScheduled && (
            <p role="status" className="t-secondary">
              {sendState === "none" ? `Not sent to ${tool} yet. Everything above is kept as it is.` : "This send did not go through. Everything above is kept as it is."}
            </p>
          )}
        </div>

        {/* Cancel and Send stay at the bottom of the dialog while the copy and media scroll. */}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void handleSend()} disabled={scheduling || !ready} why={!ready ? "Choose the profile, date and time first, and fix any line above." : null}>
            {scheduling ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />}
            {shared ? (toSend.length < pages.length ? `Send to ${toSend[0].page}` : pending.length ? "Send" : "Send again") : sentState ? "Send again" : "Send"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
