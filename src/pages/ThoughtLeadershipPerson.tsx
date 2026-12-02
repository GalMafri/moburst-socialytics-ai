/**
 * A person's page (spec 7): their figures, the plan and the drafts as a week
 * grid of piece cards, what was posted, and what was learned about their
 * voice and topics. A piece opens in its editor beside the list. Opening the
 * page puts the client's stuck work back in line (client.sweep, no spend),
 * and again once if a piece stays under way for 5 minutes. Paid buttons show
 * only while spend is on. The linked person sees how many pieces wait for
 * their approval. Extend the plan leads; the other person actions sit under
 * More, Connect or Disconnect LinkedIn among them once the LinkedIn app is set
 * up (LinkedInPosting.tsx).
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

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Archive, ArrowLeft, CalendarPlus, ExternalLink, FileText, Link2, Loader2, PenLine, RefreshCw, Trash2, UserX } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { STUCK_MS, useAsked, useClientSweep, useSessionUserId, useStuckSweep, useTlAction, useTlLinkedIn, useTlPerson, useTlPieces, useTlPostCount, useTlProof, useTlWaiting } from "@/hooks/useThoughtLeadership";
import { AppLayout } from "@/components/layout/AppLayout";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { MoreMenu } from "@/components/ui/more-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArticleEditor } from "@/components/thought-leadership/ArticleEditor";
import { HeldButton } from "@/components/thought-leadership/Held";
import { DisconnectLinkedIn, LinkedInMenuItems, useLinkedInReturn } from "@/components/thought-leadership/LinkedInPosting";
import { LinkPersonDialog } from "@/components/thought-leadership/LinkPersonDialog";
import { PieceEditor, PieceThumb } from "@/components/thought-leadership/PieceEditor";
import { VoiceAndTopics } from "@/components/thought-leadership/VoiceAndTopics";
import { mondayOf, shortDate } from "@/lib/calendarPosts";
import { formatDate } from "@/lib/display";
import {
  firstName, nextReadAt, personStatusLabel, planDates, personStatusTone, pieceStatusLabel, pieceStatusShort, pieceStatusTone, THIN_PIECES, WORKING, type TlPiece,
} from "@/lib/thoughtLeadership";

/** How long the page looks again for work it asked for: as long as a press is held as under way. */
const WATCH_MS = STUCK_MS;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pieceTitle = (p: TlPiece) => p.title || p.hook || p.angle || p.topic || "Untitled";
const dayOf = (iso: string) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
const kindLabel = (p: TlPiece) => (p.kind === "article" ? "Article" : p.planned_for ? `Post · ${dayOf(p.planned_for)}` : "Post");

/** True when an ISO time falls in the current calendar month. */
function inThisMonth(iso: string | null | undefined, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

/** A piece as a calendar card: its whole picture (none when it has none), the day, the whole headline, the topic and its state. */
function PieceCard({ piece, first, onOpen }: { piece: TlPiece; first: string; onOpen: () => void }) {
  const title = pieceTitle(piece);
  const Kind = piece.kind === "article" ? FileText : PenLine;
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        className="glass-inner hover-lift flex h-full w-full flex-col gap-3 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <PieceThumb piece={piece} />
        <div className="flex w-full items-center justify-between gap-2">
          <span className="t-label inline-flex min-w-0 items-center gap-1.5">
            <Kind className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{piece.kind === "article" ? "Article" : "Post"}{piece.planned_for ? `, ${dayOf(piece.planned_for)} ${shortDate(piece.planned_for)}` : ""}</span>
          </span>
          <StatusBadge tone={pieceStatusTone(piece.status)} title={pieceStatusLabel(piece.status, first)}>{pieceStatusShort(piece.status)}</StatusBadge>
        </div>
        <span className="flex w-full min-w-0 flex-col gap-0.5">
          <span className="t-h4 break-words">{title}</span>
          {piece.topic && <span className="t-label break-words">{piece.topic}</span>}
        </span>
      </button>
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

/**
 * Two cards to a row from small screens up, one on a phone: a week is
 * usually two pieces, so the row is filled, and each image (made 16:9,
 * PieceThumb) shows whole at a readable size. Cards in a row share the
 * tallest card's height. (2 Dec 2026: as many 260px columns as fit left a
 * week of two pieces as two narrow cards and an empty two thirds.)
 */
const GRID = "grid gap-inner sm:grid-cols-2";

export default function ThoughtLeadershipPerson() {
  const { id, personId } = useParams();
  const { isMoburstStaff, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const [linking, setLinking] = useState(false);
  const viewerId = useSessionUserId();
  const { spend } = useClientSweep(id);
  const [watchUntil, setWatchUntil] = useState(0);
  const person = useTlPerson(personId);
  const pieces = useTlPieces(personId, watchUntil);
  useStuckSweep(id, pieces.data);
  const proof = useTlProof(id);
  const waiting = useTlWaiting(personId);
  const [openId, setOpenId] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const { run, busy } = useTlAction();
  const extending = useAsked(String((pieces.data ?? []).length));
  const postCount = useTlPostCount(personId);
  const linkedin = useTlLinkedIn(personId);
  const [disconnecting, setDisconnecting] = useState(false);
  useLinkedInReturn();

  const p = person.data;
  const first = firstName(p?.full_name);
  const name = p ? p.full_name || p.linkedin_slug : "";
  const all = pieces.data ?? [];
  const planned = all.filter((x) => x.status !== "published" && x.status !== "discarded");
  const drafts = all.filter((x) => WORKING.includes(x.status) || x.status === "drafting");
  const published = all.filter((x) => x.status === "published").reverse();
  const waitingAll = all.filter((x) => x.status === "waiting_approval").length;
  const publishedThisMonth = published.filter((x) => inThisMonth(x.published_at)).length;
  const open = all.find((x) => x.id === openId) ?? null;
  const viewer = { id: viewerId, staff: !!isMoburstStaff };
  const watch = () => setWatchUntil(Date.now() + WATCH_MS);
  const proofOf = (x: TlPiece) => (proof.data ?? []).find((r) => r.id === x.proof_id) ?? null;
  const unread = [person, pieces].find((q) => q.isError && q.data === undefined);
  const weeks = (rows: TlPiece[]) => byWeek(rows).map(([monday, list]) => (
    <section key={monday || "undated"} className="space-y-3" aria-label={monday ? `Week of ${shortDate(monday)}` : "Not dated"}>
      <h3 className="flex items-baseline gap-3">
        <span className="t-h4">{monday ? `Week of ${shortDate(monday)}` : "Not dated"}</span>
        <span className="t-label">{list.length === 1 ? "1 piece" : `${list.length} pieces`}</span>
      </h3>
      <ul className={GRID}>{list.map((x) => <PieceCard key={x.id} piece={x} first={first} onOpen={() => setOpenId(x.id)} />)}</ul>
    </section>
  ));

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
    : <DropdownMenuItem onSelect={() => void run("person.read", { person_id: p.id })}><RefreshCw className="h-4 w-4 mr-2" aria-hidden />Read posts again</DropdownMenuItem>;

  const deleteItem = isAdmin && (
    <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(true)}>
      <Trash2 className="h-4 w-4 mr-2" aria-hidden />Delete person
    </DropdownMenuItem>
  );

  return (
    <AppLayout
      title={p ? (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={name} size="lg" />
          <span className="min-w-0">
            {name}
            {p.role && <span className="t-h3 ml-2 font-normal text-[#b1b7c1]">{p.role}</span>}
          </span>
        </span>
      ) : "Thought leadership"}
      description={p?.headline ? <span className="break-words">{p.headline}</span> : undefined}
      meta={p && (p.status !== "ready" || (p.user_id && p.user_id === viewerId && waiting > 0)) ? (
        <span className="flex flex-wrap items-center gap-2">
          {p.status !== "ready" && <StatusBadge tone={personStatusTone(p.status)}>{personStatusLabel(p.status)}</StatusBadge>}
          {p.user_id && p.user_id === viewerId && waiting > 0 && <Badge>{`${waiting} waiting for ${first}`}</Badge>}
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
                extending.ask();
                watch();
              }}
            >
              <CalendarPlus aria-hidden />Extend the plan
            </HeldButton>
          ))}
          <MoreMenu label={`More actions for ${name}`} disabled={!!busy}>
            {readItem}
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
          <section aria-label="Figures">
          <StatGrid min={180}>
            <StatCard label="Planned" value={planned.length} />
            <StatCard label="Drafts" value={drafts.length} />
            {/* Only a linked person approves; nothing of anyone else ever waits. QA 2 Dec 2026, L6. */}
            {p.user_id && <StatCard label="Waiting for approval" value={waitingAll} />}
            <StatCard label="Published this month" value={publishedThisMonth} />
          </StatGrid>
          </section>
          <Tabs defaultValue="plan">
            <TabsList>
              <TabsTrigger value="plan">Plan</TabsTrigger>
              <TabsTrigger value="drafts">Drafts</TabsTrigger>
              <TabsTrigger value="published">Published</TabsTrigger>
              <TabsTrigger value="voice">Voice and topics</TabsTrigger>
            </TabsList>
            <TabsContent value="plan" className="space-y-section mt-section">
              {planned.length === 0 ? <EmptyState compact title="Nothing planned yet" /> : weeks(planned)}
            </TabsContent>
            <TabsContent value="drafts" className="space-y-section mt-section">
              {drafts.length ? weeks(drafts) : <EmptyState compact title="No drafts yet" />}
            </TabsContent>
            <TabsContent value="published" className="mt-section">
              {published.length ? (
                <ul className={GRID} aria-label="Published pieces">
                  {published.map((x) => (
                    <li key={x.id} className="glass-inner flex min-w-0 flex-col gap-3 p-3">
                      <PieceThumb piece={x} />
                      <span className="t-label">{formatDate(x.published_at, { year: false })}</span>
                      <span className="t-h4 break-words">{pieceTitle(x)}</span>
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

      <Sheet open={!!open} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto overflow-x-hidden sm:max-w-4xl">
          {open && p && (
            <>
              <SheetHeader>
                <SheetTitle className="pr-8 break-words">{pieceTitle(open)}</SheetTitle>
                <SheetDescription>{open.planned_for ? `${kindLabel(open)}, ${shortDate(open.planned_for)}` : kindLabel(open)}</SheetDescription>
              </SheetHeader>
              <div className="mt-section">
                {open.kind === "article"
                  ? <ArticleEditor key={open.id} piece={open} person={p} proof={proofOf(open)} viewer={viewer} onQueued={watch} />
                  : <PieceEditor key={open.id} piece={open} person={p} proof={proofOf(open)} viewer={viewer} onQueued={watch} />}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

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
