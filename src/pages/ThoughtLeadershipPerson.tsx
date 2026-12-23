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
 * A piece whose day has gone by leaves "Planned" and the Next step, shows under "Date passed" with that status, and
 * staff give it a new date (RedatePiece). A week later the plan job sets it aside (date_passed): it then leaves the
 * plan for a closed "Set aside" list at the board's end (spec 8.5; 16 Dec 2026, owner: "stale dates remaining", every
 * plan opened on pieces from two weeks before), still opened and given a new date there. Each week is a full-width
 * agenda row on one list (BOARD_LIST, PieceCard.tsx).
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
import { Archive, ArrowLeft, ArrowRight, CalendarPlus, Camera, ExternalLink, LineChart, Link2, Loader2, RefreshCw, Trash2, UserX } from "lucide-react";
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
import { PieceCard } from "@/components/thought-leadership/PieceCard";
import { BOARD_LIST, when } from "@/components/thought-leadership/pieceBoard";
import { MAX_IMAGE, readAsDataUrl } from "@/components/thought-leadership/PieceActions";
import { PieceEditor, PieceThumb } from "@/components/thought-leadership/PieceEditor";
import { RedatePiece } from "@/components/thought-leadership/RedatePiece";
import { VoiceAndTopics } from "@/components/thought-leadership/VoiceAndTopics";
import { mondayOf, shortDate } from "@/lib/calendarPosts";
import { formatDate } from "@/lib/display";
import {
  datePassed, firstName, isCompanyPage, nextReadAt, personStatusLabel, planDates, personStatusTone, personSubtitle, pieceHeadline, THIN_PIECES, todayIso, type TlPiece,
} from "@/lib/thoughtLeadership";
import { cn } from "@/lib/utils";

/** How long the page looks again for work it asked for: as long as a press is held as under way. */
const WATCH_MS = STUCK_MS;

/** True when an ISO time falls in the current calendar month. */
function inThisMonth(iso: string | null | undefined, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

type Filter = "all" | "idea" | "draft" | "waiting" | "approved";
const FILTER_TRACK = { all: "person.filter.all", idea: "person.filter.idea", draft: "person.filter.draft", waiting: "person.filter.waiting", approved: "person.filter.approved" } as const;
const FILTERS: Array<[Filter, string]> = [["all", "All"], ["idea", "Ideas"], ["draft", "Drafts"], ["waiting", "Waiting"], ["approved", "Approved"]];
const matches = (f: Filter, p: TlPiece) => f === "all"
  || (f === "idea" && p.status === "idea")
  || (f === "draft" && (p.status === "draft" || p.status === "drafting"))
  || (f === "waiting" && p.status === "waiting_approval")
  || (f === "approved" && p.status === "approved");

function byWeek(pieces: TlPiece[]): Array<[string, TlPiece[]]> {
  const weeks = new Map<string, TlPiece[]>();
  for (const p of pieces) {
    const key = p.planned_for ? mondayOf(p.planned_for) : "";
    weeks.set(key, [...(weeks.get(key) ?? []), p]);
  }
  return [...weeks].sort(([a], [b]) => (a || "9999").localeCompare(b || "9999"));
}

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
  const [showAside, setShowAside] = useState(false);
  const viewerId = useSessionUserId();
  const { spend } = useClientSweep(id);
  const [watchUntil, setWatchUntil] = useState(0);
  const person = useTlPerson(personId, watchUntil);
  const pieces = useTlPieces(personId, watchUntil);
  useStuckSweep(id, pieces.data);
  const proof = useTlProof(id);
  const waiting = useTlWaiting(personId);
  const [archiving, setArchiving] = useState(false);
  // Words typed in an open piece and not saved (QA 15 Dec 2026, TL2): closing the workspace asks first.
  const [unsaved, setUnsaved] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  // The workspace closed another way (the browser's Back): no question is left hanging.
  const workspaceOpen = !!params.get("piece");
  useEffect(() => { if (!workspaceOpen) setDiscarding(false); }, [workspaceOpen]);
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
  // Set aside by the plan job a week after their date: out of the plan, the filters and the figures (spec 8.5).
  // Only ideas and drafts are set aside; a piece that moved on (sent, approved) stays on the board.
  const isSetAside = (x: (typeof planned)[number]) => x.date_passed === true && (x.status === "idea" || x.status === "draft");
  const setAside = planned.filter(isSetAside);
  const onBoard = planned.filter((x) => !isSetAside(x));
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
  const shown = onBoard.filter((x) => matches(filter, x));
  const shownLate = shown.filter((x) => datePassed(x, today));
  const shownAhead = shown.filter((x) => !datePassed(x, today));
  const next = nextStep(planned, { isPerson, staff: !!isMoburstStaff, linked: !!p?.user_id, spend }, first, today);
  const count = (f: Filter) => onBoard.filter((x) => matches(f, x)).length;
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
    : !plan && (pieces.isError || postCount.isError) ? "The plan is not loaded yet. Reload the page to try again."
    : !plan ? "Checking what the plan holds."
    : plan && plan.open === 0 ? "Every date in the next four weeks is planned."
    : plan && plan.dates === 0 ? `The next four weeks hold the ${THIN_PIECES} pieces a short posting history allows.`
    : null;
  const readAgainOn = p ? nextReadAt(p, !!isMoburstStaff) : null;
  const readItem = !p || !spend ? null
    : p.status === "reading" ? <DropdownMenuItem disabled><Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />Reading posts now</DropdownMenuItem>
    : readAgainOn ? <DropdownMenuItem disabled><RefreshCw className="h-4 w-4 mr-2" aria-hidden />{`Read posts again on ${formatDate(readAgainOn, { year: false })}`}</DropdownMenuItem>
    : <DropdownMenuItem data-track="person.read" onSelect={async () => { if (await run("person.read", { person_id: p.id })) { readAsk.ask(); watch(); } }}><RefreshCw className="h-4 w-4 mr-2" aria-hidden />Read posts again</DropdownMenuItem>;

  // Change photo: a LinkedIn photo shown only to signed-in members cannot be read, so the team sets it (no spend).
  const changePhoto = async (f: File | undefined) => {
    if (!f || !p) return;
    if (!/^image\/(png|jpeg)$/.test(f.type) || f.size > MAX_IMAGE) return void toast({ title: "Upload a PNG or JPEG image of at most 8 MB." });
    if (await run("person.update", { person_id: p.id, photo: await readAsDataUrl(f) }, { done: "Photo changed" })) void person.refetch();
  };

  const deleteItem = isAdmin && (
    <DropdownMenuItem data-track="person.delete" className="text-destructive" onSelect={() => setDeleting(true)}>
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
            {personSubtitle(p) && <span className="t-h3 ml-2 font-normal text-muted-foreground">{personSubtitle(p)}</span>}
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
      back={<Button data-track="person.back" asChild size="sm" variant="ghost"><Link to={`/clients/${id}/thought-leadership`}><ArrowLeft className="h-3.5 w-3.5 mr-1.5" aria-hidden />People</Link></Button>}
      actions={p && !p.archived_at ? (
        <>
          <Button data-track="person.performance" asChild size="sm" variant="outline"><Link to={`/thought-leadership/performance?person=${p.id}`}><LineChart aria-hidden />Performance</Link></Button>
          {spend && (extending.waiting ? (
            <Button size="sm" disabled><Loader2 className="animate-spin" aria-hidden />Extending the plan</Button>
          ) : (
            <HeldButton data-track="person.extend"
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
          <MoreMenu track="person.more" label={`More actions for ${name}`} disabled={!!busy}>
            {readItem}
            <DropdownMenuItem data-track="person.photo" onSelect={() => photoInput.current?.click()}><Camera className="h-4 w-4 mr-2" aria-hidden />Change photo</DropdownMenuItem>
            {isMoburstStaff && !isCompanyPage(p) && <DropdownMenuItem data-track="person.link-account" onSelect={() => setLinking(true)}><Link2 className="h-4 w-4 mr-2" aria-hidden />Link to an account</DropdownMenuItem>}
            <LinkedInMenuItems person={p} viewer={viewer} li={linkedin} onDisconnect={() => setDisconnecting(true)} />
            <DropdownMenuItem data-track="person.archive" onSelect={() => setArchiving(true)}><Archive className="h-4 w-4 mr-2" aria-hidden />Archive</DropdownMenuItem>
            {deleteItem && <DropdownMenuSeparator />}
            {deleteItem}
          </MoreMenu>
        </>
      ) : p && isAdmin ? (
        <MoreMenu track="person.more-delete" label={`More actions for ${name}`} disabled={!!busy}>{deleteItem}</MoreMenu>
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
              <Button data-track="person.open-next" size="sm" onClick={() => setOpenId(next.piece.id)}>Open<ArrowRight aria-hidden /></Button>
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
              <TabsTrigger data-track="person.tab.plan" value="plan">Plan</TabsTrigger>
              <TabsTrigger data-track="person.tab.published" value="published">Published</TabsTrigger>
              <TabsTrigger data-track="person.tab.voice" value="voice">Voice and topics</TabsTrigger>
            </TabsList>
            <TabsContent value="plan" className="space-y-section mt-section">
              {onBoard.length === 0 ? <EmptyState compact title="Nothing planned yet" /> : (
                <>
                  <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
                    {FILTERS.map(([f, label]) => (
                      <Button data-track={FILTER_TRACK[f]} key={f} size="sm" variant={filter === f ? "secondary" : "ghost"} aria-pressed={filter === f} onClick={() => setFilter(f)}
                        className={cn("rounded-full", filter === f && "!text-white")}>
                        {label}<span className="t-label tabular-nums">{count(f)}</span>
                      </Button>
                    ))}
                  </div>
                  {shown.length === 0 ? <EmptyState compact title="Nothing here this time" /> : (
                    <div className="space-y-section">
                      {byWeek(shownAhead).map(([monday, list]) => (
                        <section key={monday || "undated"} className="min-w-0 space-y-3" aria-label={monday ? `Week of ${shortDate(monday)}` : "Not dated"}>
                          <h3 className="flex items-baseline gap-3 border-b border-[rgba(255,255,255,0.06)] pb-2">
                            <span className="t-h4">{monday ? `Week of ${shortDate(monday)}` : "Not dated"}</span>
                            <span className="t-label">{list.length === 1 ? "1 piece" : `${list.length} pieces`}</span>
                          </h3>
                          <ul className={BOARD_LIST}>{list.map((x) => <PieceCard key={x.id} piece={x} first={first} late={false} canRedate={false} onOpen={() => setOpenId(x.id)} />)}</ul>
                        </section>
                      ))}
                      {/* Pieces whose day went by wait in one place for a new date, not in the weeks they were set for,
                          after what is still to come. */}
                      {shownLate.length > 0 && (
                        <section className="space-y-3" aria-label="Date passed">
                          <h3 className="flex items-baseline gap-3 border-b border-[rgba(255,255,255,0.06)] pb-2">
                            <span className="t-h4">Date passed</span>
                            <span className="t-label">{shownLate.length === 1 ? "1 piece" : `${shownLate.length} pieces`}</span>
                          </h3>
                          <ul className={BOARD_LIST}>{shownLate.map((x) => <PieceCard key={x.id} piece={x} first={first} late canRedate={!!isMoburstStaff} onOpen={() => setOpenId(x.id)} />)}</ul>
                        </section>
                      )}
                    </div>
                  )}
                </>
              )}
              {setAside.length > 0 && (
                <section className="space-y-3" aria-label="Set aside">
                  <div className="flex flex-wrap items-baseline gap-3 border-b border-[rgba(255,255,255,0.06)] pb-2">
                    <h3 className="flex flex-wrap items-baseline gap-3">
                      <span className="t-h4">Set aside</span>
                      <span className="t-label">{setAside.length === 1 ? "1 piece" : `${setAside.length} pieces`}</span>
                    </h3>
                    <Button data-track="person.set-aside.toggle" size="sm" variant="ghost" className="ml-auto" aria-expanded={showAside} aria-controls="tl-set-aside-list" onClick={() => setShowAside((v) => !v)}>
                      {showAside ? "Hide the set-aside pieces" : "Show the set-aside pieces"}
                    </Button>
                  </div>
                  <p className="t-label">
                    {isMoburstStaff ? "Their date passed over a week ago. Give one a new date to bring it back to the plan." : "Their date passed over a week ago."}
                  </p>
                  {showAside && <ul id="tl-set-aside-list" className={BOARD_LIST}>{setAside.map((x) => <PieceCard key={x.id} piece={x} first={first} late canRedate={!!isMoburstStaff} onOpen={() => setOpenId(x.id)} />)}</ul>}
                </section>
              )}
            </TabsContent>
            <TabsContent value="published" className="mt-section">
              {published.length ? (
                <ul className={BOARD_LIST} aria-label="Published pieces">
                  {published.map((x) => (
                    <PieceCard key={x.id} piece={{ ...x, planned_for: x.published_at ? x.published_at.slice(0, 10) : x.planned_for }} first={first} late={false} canRedate={false} onOpen={() => setOpenId(x.id)} />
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

      <Dialog open={!!open} onOpenChange={(o) => { if (!o) { if (unsaved) setDiscarding(true); else setOpenId(null); } }}>
        <DialogContent className="h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-[1280px] gap-0 p-0 sm:h-[calc(100dvh-3rem)] sm:w-[calc(100%-3rem)]">
          {open && p && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="border-b border-[rgba(255,255,255,0.06)] px-inner pb-4 pr-14 pt-8 sm:px-section">
                <p className="t-label">{open.kind === "article" ? "Article" : "LinkedIn post"} for {name}, {when(open)}</p>
                <DialogTitle className="t-h3 mt-1 line-clamp-2 break-words !leading-[24px]">{pieceHeadline(open)}</DialogTitle>
                <DialogDescription className="sr-only">{`The ${open.kind === "article" ? "article" : "post"} as it will look, with what can be done with it.`}</DialogDescription>
              </div>
              {/* No top padding here: the actions bar carries it, so the bar sticks at the very top and no text shows above it (6 Dec 2026). */}
              <div className="min-h-0 flex-1 overflow-y-auto px-inner pb-section sm:px-section" data-testid="piece-scroll">
                {open.kind === "article"
                  ? <ArticleEditor key={open.id} piece={open} person={p} proof={proofOf(open)} ownPost={ownPost.data ?? null} viewer={viewer} onQueued={watch} onUnsaved={setUnsaved} />
                  : <PieceEditor key={open.id} piece={open} person={p} proof={proofOf(open)} ownPost={ownPost.data ?? null} viewer={viewer} onQueued={watch} onUnsaved={setUnsaved} />}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        track="person.discard-changes"
        title="Discard your changes?"
        description="You typed changes that are not saved. Cancel to keep editing, or discard them and close."
        confirmLabel="Discard changes"
        onConfirm={() => { setDiscarding(false); setUnsaved(false); setOpenId(null); }}
      />
      {p && isMoburstStaff && !isCompanyPage(p) && <LinkPersonDialog person={p} open={linking} onOpenChange={setLinking} />}
      {p && linkedin.available && <DisconnectLinkedIn person={p} open={disconnecting} onOpenChange={setDisconnecting} />}
      {p && (
        <ConfirmDialog
          open={archiving}
          onOpenChange={setArchiving}
          track="person.archive-dialog"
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
          track="person.delete-dialog"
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
