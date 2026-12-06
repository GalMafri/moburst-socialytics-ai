/**
 * A person's page (spec 7; rebuilt 2 Dec 2026 after the owner's "a wall of
 * text and a tiny pop up"). The person and where they stand lead, then the
 * one next thing to do, the figures, and the plan as a week by week board:
 * written pieces show their image (or the start of their text), ideas are
 * dashed cards with a bulb so they never pass for drafts. Filters narrow the
 * board to ideas, drafts, pieces waiting or approved; there is no second
 * "Drafts" list that looked the same as the plan. Published and Voice and
 * topics are their own tabs.
 *
 * A piece whose day has gone by (the plan job set it aside, or its date is before today) leaves "Planned" and the
 * Next step, shows under "Date passed" with that status, and staff give it a new date (RedatePiece). The weeks sit
 * side by side on a wide screen, each as wide as its pieces (WEEKS).
 *
 * A piece opens in a large workspace over the page (PieceEditor, ArticleEditor)
 * and its address carries ?piece=, so a link opens it and Back closes it.
 *
 * Opening the page puts the client's stuck work back in line (client.sweep,
 * no spend), and again once if a piece stays under way for 5 minutes. Paid
 * buttons show only while spend is on. The linked person sees how many pieces
 * wait for their approval. Extend the plan leads; the other person actions
 * sit under More, Connect or Disconnect LinkedIn among them once the LinkedIn
 * app is set up (LinkedInPosting.tsx).
 *
 * A press that could not do anything is held with its reason (2 Dec 2026,
 * "some of the buttons don't work"): Extend the plan while the person's posts
 * are being read, when every date of the next four weeks is planned, or, for a
 * short posting history, when the window holds the 4 pieces the plan job
 * allows (the job would end with nothing new; planDates copies its rule, and
 * the button stays off until the person's posts are counted), and once asked
 * for until the new pieces land;
 * Read posts again while they are being read, and for a client user until a
 * week after the last read. Where the person stands shows beside their name
 * whenever they are not ready, so a read asked for shows at once.
 */

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Archive, ArrowLeft, ArrowRight, CalendarPlus, Camera, ExternalLink, FileText, Lightbulb, Link2, Loader2, RefreshCw, Trash2, UserX } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import { STUCK_MS, tlImageUrl, useAsked, useClientSweep, useSessionUserId, useStuckSweep, useTlAction, useTlLinkedIn, useTlPerson, useTlOwnPost, useTlPieces, useTlPostCount, useTlProof, useTlWaiting } from "@/hooks/useThoughtLeadership";
import { AppLayout } from "@/components/layout/AppLayout";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { MoreMenu } from "@/components/ui/more-menu";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArticleEditor } from "@/components/thought-leadership/ArticleEditor";
import { HeldButton } from "@/components/thought-leadership/Held";
import { JobProgress } from "@/components/thought-leadership/JobProgress";
import { DisconnectLinkedIn, LinkedInMenuItems, useLinkedInReturn } from "@/components/thought-leadership/LinkedInPosting";
import { LinkPersonDialog } from "@/components/thought-leadership/LinkPersonDialog";
import { MAX_IMAGE, readAsDataUrl } from "@/components/thought-leadership/PieceActions";
import { PieceEditor, PieceThumb } from "@/components/thought-leadership/PieceEditor";
import { RedatePiece } from "@/components/thought-leadership/RedatePiece";
import { VoiceAndTopics } from "@/components/thought-leadership/VoiceAndTopics";
import { mondayOf, shortDate } from "@/lib/calendarPosts";
import { formatDate } from "@/lib/display";
import {
  datePassed, firstName, nextReadAt, personStatusLabel, planDates, personStatusTone, ideaAngle, pieceHeadline, pieceStatusLabel, pieceStatusShort, pieceStatusTone, THIN_PIECES, todayIso, type TlPiece,
} from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";

/** How long the page looks again for work it asked for: as long as a press is held as under way. */
const WATCH_MS = STUCK_MS;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const dayOf = (iso: string) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
const when = (p: TlPiece) => (p.planned_for ? `${dayOf(p.planned_for)} ${shortDate(p.planned_for)}` : "Not dated");

/** True when an ISO time falls in the current calendar month. */
function inThisMonth(iso: string | null | undefined, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

type Filter = "all" | "idea" | "draft" | "waiting" | "approved";
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["idea", "Ideas"], ["draft", "Drafts"], ["waiting", "Waiting"], ["approved", "Approved"]];
const matches = (f: Filter, p: TlPiece) => f === "all"
  || (f === "idea" && p.status === "idea")
  || (f === "draft" && (p.status === "draft" || p.status === "drafting"))
  || (f === "waiting" && p.status === "waiting_approval")
  || (f === "approved" && p.status === "approved");

/**
 * A piece on the board. A written piece shows its image, or the start of its
 * text as a text post when it has none; an idea is a dashed card with a bulb
 * and its headline, so the two never look alike. The headline is cut to a few
 * lines; the whole of it is in the workspace.
 */
/** A calm stand-in for an article's cover until it has one (owner, 2 Dec 2026: article cards need a visual). */
function ArticleCover() {
  return (
    <span className="flex aspect-[3/1] w-full items-center justify-center rounded-[8px] border border-[rgba(255,255,255,0.06)] bg-gradient-to-br from-primary/10 via-transparent to-info/10" data-testid="article-cover-placeholder" aria-hidden>
      <FileText className="h-6 w-6 text-muted-foreground" />
    </span>
  );
}

function PieceCard({ piece, first, late, canRedate, onOpen }: { piece: TlPiece; first: string; late: boolean; canRedate: boolean; onOpen: () => void }) {
  const title = pieceHeadline(piece);
  const idea = piece.status === "idea";
  const hasPicture = !!piece.image_path || piece.image_source === "pending";
  return (
    <li className="flex min-w-0 flex-col gap-2" data-kind={idea ? "idea" : "written"}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${title}`}
        className={cn(
          "hover-lift flex w-full flex-1 flex-col gap-3 rounded-[12px] p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          idea ? "border border-dashed border-info/40 bg-info/5 hover:bg-info/10" : "glass-inner",
        )}
      >
        {idea ? (
          <>
            <span className="t-subhead inline-flex items-center gap-1.5 text-info"><Lightbulb className="h-3.5 w-3.5" aria-hidden />{piece.kind === "article" ? "Article idea" : "Idea"}</span>
            {piece.kind === "article" && <ArticleCover />}
          </>
        ) : hasPicture ? (
          <PieceThumb piece={piece} />
        ) : piece.status === "drafting" ? (
          <span className="flex aspect-video w-full items-center justify-center gap-2 rounded-[8px] border border-primary/15 bg-primary/5" data-testid="piece-writing">
            <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden /><span className="t-label">Writing the draft</span>
          </span>
        ) : piece.kind === "article" ? (
          <ArticleCover />
        ) : piece.body ? (
          <span className="glass-inner w-full p-3" data-testid="piece-text-tile">
            <span className="t-label line-clamp-4 whitespace-pre-wrap break-words !text-white/80">{piece.body}</span>
          </span>
        ) : null}
        <span className="t-h4 line-clamp-3 break-words" title={title}>{title}</span>
        {idea && ideaAngle(piece) && <span className="t-label line-clamp-3 break-words" data-testid="card-angle">{ideaAngle(piece)}</span>}
        <span className="mt-auto flex w-full flex-wrap items-center justify-between gap-2">
          <span className="t-label inline-flex min-w-0 items-center gap-1.5">
            {piece.kind === "article" && <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            {when(piece)}
          </span>
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {late && <StatusBadge tone="warning">Date passed</StatusBadge>}
            {!idea && <StatusBadge tone={pieceStatusTone(piece.status)} title={pieceStatusLabel(piece.status, first)}>{pieceStatusShort(piece.status)}</StatusBadge>}
          </span>
        </span>
      </button>
      {late && canRedate && <RedatePiece piece={piece} />}
    </li>
  );
}

function byWeek(pieces: TlPiece[]): Array<[string, TlPiece[]]> {
  const weeks = new Map<string, TlPiece[]>();
  for (const p of pieces) {
    const key = p.planned_for ? mondayOf(p.planned_for) : "";
    weeks.set(key, [...(weeks.get(key) ?? []), p]);
  }
  return [...weeks].sort(([a], [b]) => (a || "9999").localeCompare(b || "9999"));
}

/** Up to three cards a row on a wide screen, two from small screens, one on a phone. */
const GRID = "grid gap-inner sm:grid-cols-2 xl:grid-cols-3";

/**
 * The board's weeks sit side by side on a wide screen (QA 6 Dec 2026, TL-L3): a week takes as many of three columns
 * as it has pieces, so a week of two pieces no longer leaves the right third empty. Each card keeps one column's
 * width, and the weeks stay in order. Full class names, so Tailwind finds them.
 */
const WEEKS = "grid gap-x-inner gap-y-section xl:grid-cols-3";
const WEEK_SPAN = ["", "xl:col-span-1", "xl:col-span-2", "xl:col-span-3"];
const WEEK_COLS = ["", "xl:grid-cols-1", "xl:grid-cols-2", "xl:grid-cols-3"];
const weekWidth = (n: number) => Math.min(Math.max(n, 1), 3);

/** Who is looking and what they can press, so the Next step only names something that can be done. */
interface Viewing { isPerson: boolean; staff: boolean; linked: boolean; spend: boolean }

/**
 * The one thing to do next for this person, and the piece it is on. Pieces whose date passed are not offered (they
 * are given a new date first). The words follow what the viewer can press: a person with no account is never sent
 * anything (staff post it for them), and Write the draft is named only while paid work is on, since without it the
 * piece has no such button. QA 6 Dec 2026, TLS-01, TLS-02, TLS-04.
 */
function nextStep(pieces: TlPiece[], v: Viewing, first: string, today = todayIso()): { piece: TlPiece; what: string } | null {
  const live = pieces.filter((p) => !datePassed(p, today));
  const waiting = live.find((p) => p.status === "waiting_approval");
  if (v.isPerson && waiting) return { piece: waiting, what: "Review and approve" };
  const draft = live.find((p) => p.status === "draft");
  if (draft) {
    const what = v.isPerson ? "Review the draft"
      : !v.linked ? (v.staff ? `Review the draft, post it for ${first} and mark it as posted` : "Review the draft")
      : `Review the draft and send it to ${first}`;
    return { piece: draft, what };
  }
  const approved = live.find((p) => p.status === "approved");
  if (approved) return { piece: approved, what: "Post it" };
  const idea = live.find((p) => p.status === "idea");
  if (idea && v.spend) return { piece: idea, what: "Write the draft" };
  return null;
}

export default function ThoughtLeadershipPerson() {
  const { id, personId } = useParams();
  const { isMoburstStaff, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [deleting, setDeleting] = useState(false);
  const [linking, setLinking] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const viewerId = useSessionUserId();
  const { spend } = useClientSweep(id);
  const [watchUntil, setWatchUntil] = useState(0);
  const person = useTlPerson(personId, watchUntil);
  const pieces = useTlPieces(personId, watchUntil);
  useStuckSweep(id, pieces.data);
  const proof = useTlProof(id);
  const waiting = useTlWaiting(personId);
  const [archiving, setArchiving] = useState(false);
  const { run, busy } = useTlAction();
  const extending = useAsked(String((pieces.data ?? []).length));
  const postCount = useTlPostCount(personId);
  const linkedin = useTlLinkedIn(personId);
  const [disconnecting, setDisconnecting] = useState(false);
  useLinkedInReturn();
  // A read asked for is held as under way until the person's state moves (the job takes it within a minute).
  const readAsk = useAsked(person.data?.status ?? "");
  const extendFrom = useRef<number | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const wasReading = useRef(false);

  const p = person.data;
  const first = firstName(p?.full_name);
  const name = p ? p.full_name || p.linkedin_slug : "";
  const all = pieces.data ?? [];
  const planned = all.filter((x) => x.status !== "published" && x.status !== "discarded");
  const today = todayIso();
  // Pieces whose day went by are not "planned" any more: they wait for a new date (QA 6 Dec 2026, TLS-02).
  const ahead = planned.filter((x) => !datePassed(x, today));
  const published = all.filter((x) => x.status === "published").reverse();
  const waitingAll = all.filter((x) => x.status === "waiting_approval").length;
  const publishedThisMonth = published.filter((x) => inThisMonth(x.published_at)).length;
  const openId = params.get("piece");
  const open = all.find((x) => x.id === openId) ?? null;
  const ownPost = useTlOwnPost(open?.proof_kind === "own_post" ? open.own_post_id : null);
  const setOpenId = (pieceId: string | null) => {
    const next = new URLSearchParams(params);
    if (pieceId) next.set("piece", pieceId);
    else next.delete("piece");
    setParams(next, { replace: !pieceId });
  };
  const viewer = { id: viewerId, staff: !!isMoburstStaff };
  const isPerson = !!p?.user_id && p.user_id === viewerId;
  const watch = () => setWatchUntil(Date.now() + WATCH_MS);
  const proofOf = (x: TlPiece) => (proof.data ?? []).find((r) => r.id === x.proof_id) ?? null;
  const unread = [person, pieces].find((q) => q.isError && q.data === undefined);
  const shown = planned.filter((x) => matches(filter, x));
  const shownLate = shown.filter((x) => datePassed(x, today));
  const shownAhead = shown.filter((x) => !datePassed(x, today));
  const next = nextStep(planned, { isPerson, staff: !!isMoburstStaff, linked: !!p?.user_id, spend }, first, today);
  const count = (f: Filter) => planned.filter((x) => matches(f, x)).length;
  const readingNow = !!p && (p.status === "reading" || readAsk.waiting);

  // Say when work asked for from this page lands: the read finished, or the plan grew.
  // A finished read queues the plan (learnJob.ts), which lands a minute or so later: keep looking for it.
  useEffect(() => {
    if (!p) return;
    if (wasReading.current && !readingNow) {
      setWatchUntil(Date.now() + WATCH_MS);
      if (p.status === "ready") toast({ title: `Finished reading ${first}'s posts. The voice and topics are up to date.` });
    }
    wasReading.current = readingNow;
  }, [p, readingNow, first]);
  useEffect(() => {
    const n = pieces.data?.length;
    if (extendFrom.current === null || n === undefined || n <= extendFrom.current) return;
    const added = n - extendFrom.current;
    extendFrom.current = null;
    toast({ title: added === 1 ? "1 new idea is in the plan" : `${added} new ideas are in the plan` });
  }, [pieces.data?.length]);

  // What the plan job would plan now; unknown until the pieces and the person's posts are read.
  const plan = p && pieces.data && typeof postCount.data === "number" ? planDates(p, all, postCount.data) : null;
  const extendWhy = !p ? null
    : p.status !== "ready" ? `Plans are made once ${first}'s posts are read.`
    : plan && plan.open === 0 ? "Every date in the next four weeks is planned."
    : plan && plan.dates === 0 ? `The next four weeks hold the ${THIN_PIECES} pieces a short posting history allows.`
    : null;
  const readAgainOn = p ? nextReadAt(p, !!isMoburstStaff) : null;
  const readItem = !p || !spend ? null
    : p.status === "reading" ? <DropdownMenuItem disabled><Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />Reading posts now</DropdownMenuItem>
    : readAgainOn ? <DropdownMenuItem disabled><RefreshCw className="h-4 w-4 mr-2" aria-hidden />{`Read posts again on ${formatDate(readAgainOn, { year: false })}`}</DropdownMenuItem>
    : <DropdownMenuItem onSelect={async () => { if (await run("person.read", { person_id: p.id })) { readAsk.ask(); watch(); } }}><RefreshCw className="h-4 w-4 mr-2" aria-hidden />Read posts again</DropdownMenuItem>;

  // Change photo: a LinkedIn photo shown only to signed-in members cannot be read, so the team sets it (no spend).
  const changePhoto = async (f: File | undefined) => {
    if (!f || !p) return;
    if (!/^image\/(png|jpeg)$/.test(f.type) || f.size > MAX_IMAGE) return void toast({ title: "Upload a PNG or JPEG image of at most 8 MB." });
    if (await run("person.update", { person_id: p.id, photo: await readAsDataUrl(f) }, { done: "Photo changed" })) void person.refetch();
  };

  const deleteItem = isAdmin && (
    <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(true)}>
      <Trash2 className="h-4 w-4 mr-2" aria-hidden />Delete person
    </DropdownMenuItem>
  );

  return (
    <AppLayout
      title={p ? (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={name} src={tlImageUrl(p.photo_path)} size="lg" />
          <span className="min-w-0">
            {name}
            {p.role && <span className="t-h3 ml-2 font-normal text-muted-foreground">{p.role}</span>}
          </span>
        </span>
      ) : "Thought leadership"}
      description={p?.headline ? <span className="break-words">{p.headline}</span> : undefined}
      meta={p && (p.status !== "ready" || (isPerson && waiting > 0)) ? (
        <span className="flex flex-wrap items-center gap-2">
          {p.status !== "ready" && <StatusBadge tone={personStatusTone(p.status)}>{personStatusLabel(p.status)}</StatusBadge>}
          {isPerson && waiting > 0 && <Badge>{`${waiting} waiting for ${first}`}</Badge>}
        </span>
      ) : undefined}
      back={<Button asChild size="sm" variant="ghost"><Link to={`/clients/${id}/thought-leadership`}><ArrowLeft className="h-3.5 w-3.5 mr-1.5" aria-hidden />People</Link></Button>}
      actions={p && !p.archived_at ? (
        <>
          {spend && (extending.waiting ? (
            <Button size="sm" disabled><Loader2 className="animate-spin" aria-hidden />Extending the plan</Button>
          ) : (
            <HeldButton
              size="sm"
              disabled={!!busy || !plan}
              why={extendWhy}
              onClick={async () => {
                const answer = await run("plan.extend", { person_id: p.id });
                if (!answer) return;
                extendFrom.current = all.length;
                extending.ask();
                watch();
              }}
            >
              <CalendarPlus aria-hidden />Extend the plan
            </HeldButton>
          ))}
          <input ref={photoInput} type="file" accept="image/png,image/jpeg" className="hidden" aria-label="Photo to upload" onChange={(e) => { void changePhoto(e.target.files?.[0]); e.target.value = ""; }} />
          <MoreMenu label={`More actions for ${name}`} disabled={!!busy}>
            {readItem}
            <DropdownMenuItem onSelect={() => photoInput.current?.click()}><Camera className="h-4 w-4 mr-2" aria-hidden />Change photo</DropdownMenuItem>
            {isMoburstStaff && <DropdownMenuItem onSelect={() => setLinking(true)}><Link2 className="h-4 w-4 mr-2" aria-hidden />Link to an account</DropdownMenuItem>}
            <LinkedInMenuItems person={p} viewer={viewer} li={linkedin} onDisconnect={() => setDisconnecting(true)} />
            <DropdownMenuItem onSelect={() => setArchiving(true)}><Archive className="h-4 w-4 mr-2" aria-hidden />Archive</DropdownMenuItem>
            {deleteItem && <DropdownMenuSeparator />}
            {deleteItem}
          </MoreMenu>
        </>
      ) : p && isAdmin ? (
        <MoreMenu label={`More actions for ${name}`} disabled={!!busy}>{deleteItem}</MoreMenu>
      ) : undefined}
    >
      {person.isLoading || pieces.isLoading ? (
        <Loading label="Loading the person" />
      ) : unread ? (
        <LoadRetry context="thought leadership person" error={unread.error} onRetry={() => { void person.refetch(); void pieces.refetch(); }} />
      ) : !p ? (
        <EmptyState icon={UserX} title="This person is not in the list" description="They may have been removed, or your account may not have access to them." />
      ) : (
        <div className="space-y-section">
          {readingNow && (
            <JobProgress
              label={`Reading ${first}'s posts, then learning the voice and topics`}
              usually={p.status === "reading" ? "Reading now. Usually a few minutes in all" : "Starting. Usually a few minutes in all"}
              typicalMs={4 * 60_000}
              since={readAsk.since}
            />
          )}
          {extending.waiting && !readingNow && (
            <JobProgress label="Planning the next weeks" usually="New ideas appear on the board below. Usually 1 to 2 minutes" typicalMs={90_000} since={extending.since} />
          )}
          {next && (
            <section aria-label="Next step" className="glass-accent flex flex-wrap items-center gap-4 p-inner">
              {next.piece.image_path ? <PieceThumb piece={next.piece} className="!w-28 shrink-0" /> : null}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="t-subhead text-primary">Next: {next.what}</p>
                <p className="t-h4 line-clamp-2 break-words">{pieceHeadline(next.piece)}</p>
                <p className="t-label">{when(next.piece)}</p>
              </div>
              <Button size="sm" onClick={() => setOpenId(next.piece.id)}>Open<ArrowRight aria-hidden /></Button>
            </section>
          )}
          <section aria-label="Figures">
            <StatGrid min={180}>
              <StatCard label="Planned" value={ahead.length} />
              {/* The same pieces as the Drafts filter below. QA 6 Dec 2026, TLS-03. */}
              <StatCard label="Drafts" value={count("draft")} />
              {/* Only a linked person approves; nothing of anyone else ever waits. QA 2 Dec 2026, L6. */}
              {p.user_id && <StatCard label="Waiting for approval" value={waitingAll} />}
              <StatCard label="Published this month" value={publishedThisMonth} />
            </StatGrid>
          </section>
          <Tabs defaultValue="plan">
            <TabsList>
              <TabsTrigger value="plan">Plan</TabsTrigger>
              <TabsTrigger value="published">Published</TabsTrigger>
              <TabsTrigger value="voice">Voice and topics</TabsTrigger>
            </TabsList>
            <TabsContent value="plan" className="space-y-section mt-section">
              {planned.length === 0 ? <EmptyState compact title="Nothing planned yet" /> : (
                <>
                  <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
                    {FILTERS.map(([f, label]) => (
                      <Button key={f} size="sm" variant={filter === f ? "secondary" : "ghost"} aria-pressed={filter === f} onClick={() => setFilter(f)}
                        className={cn("rounded-full", filter === f && "!text-white")}>
                        {label}<span className="t-label tabular-nums">{count(f)}</span>
                      </Button>
                    ))}
                  </div>
                  {shown.length === 0 ? <EmptyState compact title="Nothing here this time" /> : (
                    <div className={WEEKS}>
                      {/* Pieces whose day went by wait in one place for a new date, not in the weeks they were set for. */}
                      {shownLate.length > 0 && (
                        <section className="space-y-3 xl:col-span-3" aria-label="Date passed">
                          <h3 className="flex items-baseline gap-3 border-b border-[rgba(255,255,255,0.06)] pb-2">
                            <span className="t-h4">Date passed</span>
                            <span className="t-label">{shownLate.length === 1 ? "1 piece" : `${shownLate.length} pieces`}</span>
                          </h3>
                          <ul className={GRID}>{shownLate.map((x) => <PieceCard key={x.id} piece={x} first={first} late canRedate={!!isMoburstStaff} onOpen={() => setOpenId(x.id)} />)}</ul>
                        </section>
                      )}
                      {byWeek(shownAhead).map(([monday, list]) => (
                        <section key={monday || "undated"} className={cn("min-w-0 space-y-3", WEEK_SPAN[weekWidth(list.length)])} aria-label={monday ? `Week of ${shortDate(monday)}` : "Not dated"}>
                          <h3 className="flex items-baseline gap-3 border-b border-[rgba(255,255,255,0.06)] pb-2">
                            <span className="t-h4">{monday ? `Week of ${shortDate(monday)}` : "Not dated"}</span>
                            <span className="t-label">{list.length === 1 ? "1 piece" : `${list.length} pieces`}</span>
                          </h3>
                          <ul className={cn("grid gap-inner sm:grid-cols-2", WEEK_COLS[weekWidth(list.length)])}>{list.map((x) => <PieceCard key={x.id} piece={x} first={first} late={false} canRedate={false} onOpen={() => setOpenId(x.id)} />)}</ul>
                        </section>
                      ))}
                    </div>
                  )}
                </>
              )}
            </TabsContent>
            <TabsContent value="published" className="mt-section">
              {published.length ? (
                <ul className={GRID} aria-label="Published pieces">
                  {published.map((x) => (
                    <li key={x.id} className="glass-inner flex min-w-0 flex-col gap-3 p-3">
                      <PieceThumb piece={x} />
                      <span className="t-label">{formatDate(x.published_at, { year: false })}</span>
                      <button type="button" className="t-h4 line-clamp-3 break-words text-left hover:underline" onClick={() => setOpenId(x.id)}>{pieceHeadline(x)}</button>
                      {x.published_url && (
                        <a href={x.published_url} target="_blank" rel="noopener noreferrer" className="t-link mt-auto inline-flex items-center gap-1">
                          Open on LinkedIn<ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              ) : <EmptyState compact title="Nothing posted yet" />}
            </TabsContent>
            <TabsContent value="voice" className="mt-section">
              <VoiceAndTopics person={p} />
            </TabsContent>
          </Tabs>
        </div>
      )}

      <Dialog open={!!open} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        <DialogContent className="h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-[1280px] gap-0 p-0 sm:h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)]">
          {open && p && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-[rgba(255,255,255,0.06)] px-inner pb-4 pr-14 pt-8 sm:px-section">
                <p className="t-label">{open.kind === "article" ? "Article" : "LinkedIn post"} for {name}, {when(open)}</p>
                <DialogTitle className="t-h3 mt-1 line-clamp-2 break-words !leading-[24px]">{pieceHeadline(open)}</DialogTitle>
                <DialogDescription className="sr-only">{`The ${open.kind === "article" ? "article" : "post"} as it will look, with what can be done with it.`}</DialogDescription>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-inner py-section sm:px-section">
                {open.kind === "article"
                  ? <ArticleEditor key={open.id} piece={open} person={p} proof={proofOf(open)} ownPost={ownPost.data ?? null} viewer={viewer} onQueued={watch} />
                  : <PieceEditor key={open.id} piece={open} person={p} proof={proofOf(open)} ownPost={ownPost.data ?? null} viewer={viewer} onQueued={watch} />}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {p && isMoburstStaff && <LinkPersonDialog person={p} open={linking} onOpenChange={setLinking} />}
      {p && linkedin.available && <DisconnectLinkedIn person={p} open={disconnecting} onOpenChange={setDisconnecting} />}
      {p && (
        <ConfirmDialog
          open={archiving}
          onOpenChange={setArchiving}
          title={`Archive ${p.full_name || "this person"}?`}
          description="Their plan stops and they leave the list. Their pieces are kept, and they can be added again."
          confirmLabel="Archive"
          destructive={false}
          onConfirm={async () => {
            const done = await run("person.archive", { person_id: p.id });
            setArchiving(false);
            // Archived, they leave the list: the page goes back to it, as after a delete.
            if (done) navigate(`/clients/${id}/thought-leadership`, { replace: true });
          }}
        />
      )}
      {p && isAdmin && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={`Delete ${p.full_name || p.linkedin_slug}?`}
          description={`This removes ${p.full_name || "this person"} with their posts, drafts and images. It cannot be undone.`}
          onConfirm={async () => {
            const done = await run("person.delete", { person_id: p.id });
            setDeleting(false);
            if (done) navigate(`/clients/${id}/thought-leadership`, { replace: true });
          }}
        />
      )}
    </AppLayout>
  );
}
