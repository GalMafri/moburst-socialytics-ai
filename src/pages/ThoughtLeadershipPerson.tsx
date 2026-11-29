/**
 * A person's page (spec 7): the plan by week, the drafts, what was posted,
 * and what was learned about their voice and topics. A piece opens in its
 * editor beside the list. Opening the page puts the client's stuck work back
 * in line (client.sweep, no spend), and again once if a piece stays under way
 * for 5 minutes. Paid buttons show only while spend is on. The linked person
 * sees how many pieces wait for their approval.
 */

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Archive, ArrowLeft, CalendarPlus, ChevronRight, RefreshCw, Trash2, UserX } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useClientSweep, useSessionUserId, useStuckSweep, useTlAction, useTlPerson, useTlPieces, useTlProof, useTlWaiting } from "@/hooks/useThoughtLeadership";
import { AppLayout } from "@/components/layout/AppLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArticleEditor } from "@/components/thought-leadership/ArticleEditor";
import { LinkPersonDialog } from "@/components/thought-leadership/LinkPersonDialog";
import { PieceEditor } from "@/components/thought-leadership/PieceEditor";
import { VoiceAndTopics } from "@/components/thought-leadership/VoiceAndTopics";
import { mondayOf, shortDate } from "@/lib/calendarPosts";
import { formatDate } from "@/lib/display";
import { firstName, pieceStatusLabel, WORKING, type TlPiece } from "@/lib/thoughtLeadership";

const WATCH_MS = 2 * 60_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pieceTitle = (p: TlPiece) => p.title || p.hook || p.angle || p.topic || "Untitled";
const kindLabel = (p: TlPiece) => (p.kind === "article" ? "Article" : p.planned_for ? `Post · ${DAYS[new Date(`${p.planned_for}T00:00:00Z`).getUTCDay()]}` : "Post");

function PieceRow({ piece, first, onOpen }: { piece: TlPiece; first: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="glass-inner flex w-full items-center gap-4 p-inner text-left hover:bg-[rgba(255,255,255,0.04)]">
        <span className="t-label w-24 shrink-0">{kindLabel(piece)}</span>
        <span className="t-body min-w-0 flex-1 truncate">{pieceTitle(piece)}</span>
        <Badge variant="secondary">{pieceStatusLabel(piece.status, first)}</Badge>
        <ChevronRight className="h-4 w-4 text-[#b1b7c1]" aria-hidden />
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

export default function ThoughtLeadershipPerson() {
  const { id, personId } = useParams();
  const { isMoburstStaff, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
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

  const p = person.data;
  const first = firstName(p?.full_name);
  const all = pieces.data ?? [];
  const planned = all.filter((x) => x.status !== "published" && x.status !== "discarded");
  const drafts = all.filter((x) => WORKING.includes(x.status) || x.status === "drafting");
  const published = all.filter((x) => x.status === "published").reverse();
  const open = all.find((x) => x.id === openId) ?? null;
  const viewer = { id: viewerId, staff: !!isMoburstStaff };
  const watch = () => setWatchUntil(Date.now() + WATCH_MS);
  const proofOf = (x: TlPiece) => (proof.data ?? []).find((r) => r.id === x.proof_id) ?? null;
  const unread = [person, pieces].find((q) => q.isError && q.data === undefined);
  const list = (rows: TlPiece[]) => <ul className="space-y-2">{rows.map((x) => <PieceRow key={x.id} piece={x} first={first} onOpen={() => setOpenId(x.id)} />)}</ul>;

  return (
    <AppLayout
      title={p ? `${p.full_name || p.linkedin_slug}${p.role ? ` · ${p.role}` : ""}` : "Thought leadership"}
      description={p?.headline ?? undefined}
      meta={p && p.user_id && p.user_id === viewerId && waiting > 0 ? <Badge>{`${waiting} waiting for ${first}`}</Badge> : undefined}
      back={<Button asChild size="sm" variant="ghost"><Link to={`/clients/${id}/thought-leadership`}><ArrowLeft className="h-3.5 w-3.5 mr-1.5" aria-hidden />People</Link></Button>}
      actions={p && !p.archived_at ? (
        <>
          {spend && <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => { if ((await run("plan.extend", { person_id: p.id }))?.queued) watch(); }}><CalendarPlus className="h-3.5 w-3.5 mr-1.5" aria-hidden />Extend the plan</Button>}
          {spend && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void run("person.read", { person_id: p.id })}><RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden />Read posts again</Button>}
          {isMoburstStaff && <LinkPersonDialog person={p} />}
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setArchiving(true)}><Archive className="h-3.5 w-3.5 mr-1.5" aria-hidden />Archive</Button>
          {isAdmin && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setDeleting(true)}><Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />Delete person</Button>}
        </>
      ) : p && isAdmin ? (
        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setDeleting(true)}><Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />Delete person</Button>
      ) : undefined}
    >
      {person.isLoading || pieces.isLoading ? (
        <Loading label="Loading the person" />
      ) : unread ? (
        <LoadRetry context="thought leadership person" error={unread.error} onRetry={() => { void person.refetch(); void pieces.refetch(); }} />
      ) : !p ? (
        <EmptyState icon={UserX} title="This person is not in the list" description="They may have been removed, or your account may not have access to them." />
      ) : (
        <Tabs defaultValue="plan">
          <TabsList>
            <TabsTrigger value="plan">Plan</TabsTrigger>
            <TabsTrigger value="drafts">Drafts</TabsTrigger>
            <TabsTrigger value="published">Published</TabsTrigger>
            <TabsTrigger value="voice">Voice and topics</TabsTrigger>
          </TabsList>
          <TabsContent value="plan" className="space-y-section mt-section">
            {planned.length === 0 ? (
              <EmptyState compact title="Nothing planned yet" description={`Pieces appear here once ${first}'s plan is made.`} />
            ) : byWeek(planned).map(([monday, rows]) => (
              <section key={monday || "undated"} className="space-y-2">
                <h3 className="t-label">{monday ? `Week of ${shortDate(monday)}` : "Not dated"}</h3>
                {list(rows)}
              </section>
            ))}
          </TabsContent>
          <TabsContent value="drafts" className="mt-section">
            {drafts.length ? list(drafts) : <EmptyState compact title="No drafts yet" description="Drafts appear here once a planned piece is written." />}
          </TabsContent>
          <TabsContent value="published" className="mt-section">
            {published.length ? (
              <ul className="space-y-2">
                {published.map((x) => (
                  <li key={x.id} className="glass-inner flex items-center gap-4 p-inner">
                    <span className="t-label w-24 shrink-0">{formatDate(x.published_at, { year: false })}</span>
                    <span className="t-body min-w-0 flex-1 truncate">{pieceTitle(x)}</span>
                    {x.published_url && <a href={x.published_url} target="_blank" rel="noopener noreferrer" className="t-link">Open on LinkedIn</a>}
                  </li>
                ))}
              </ul>
            ) : <EmptyState compact title="Nothing posted yet" description="Pieces marked as posted appear here." />}
          </TabsContent>
          <TabsContent value="voice" className="mt-section">
            <VoiceAndTopics person={p} />
          </TabsContent>
        </Tabs>
      )}

      <Sheet open={!!open} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-4xl">
          {open && p && (
            <>
              <SheetHeader>
                <SheetTitle>{pieceTitle(open)}</SheetTitle>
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

      {p && (
        <ConfirmDialog
          open={archiving}
          onOpenChange={setArchiving}
          title={`Archive ${p.full_name || "this person"}?`}
          description="Their plan stops and they leave the list. Their pieces are kept, and they can be added again."
          confirmLabel="Archive"
          destructive={false}
          onConfirm={async () => { await run("person.archive", { person_id: p.id }); setArchiving(false); }}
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
