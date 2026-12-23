/**
 * Thought leadership performance (23 Dec 2026), its own page in the menu: how everyone's LinkedIn posts do, side by
 * side, and one person's results opened in place (?person=). Staff see every client; a client user sees only their own
 * companies that have thought leadership on. The client's Analytics figures stay on the Analytics page.
 * Design: docs/superpowers/specs/2026-12-23-tl-performance-design.md.
 */

import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, LineChart, UserX } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { tlImageUrl } from "@/hooks/useThoughtLeadership";
import { useTlEveryone, useTlEveryonesPosts, useTlPersonResults } from "@/hooks/useTlPerformance";
import { AppLayout } from "@/components/layout/AppLayout";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { Section } from "@/components/ui/section";
import { Segment, SegmentedGroup } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EveryoneTable } from "@/components/thought-leadership/performance/EveryoneTable";
import { PersonResults } from "@/components/thought-leadership/performance/PersonResults";
import { isDemoClient, useActiveClients, viewerClients } from "@/lib/activeClients";
import { formatDate } from "@/lib/display";
import { builtAt, isResultsRange, RESULTS_RANGES, type ResultsRange } from "@/lib/tlPerformance";
import { firstName, isCompanyPage, personSubtitle } from "@/lib/thoughtLeadership";

type ClientRow = { id: string; name: string; hub_company_name: string | null; thought_leadership_enabled: boolean; demo_job_id: string | null };
const PATH = "/thought-leadership/performance";
const ALL = "all";

export default function ThoughtLeadershipPerformance() {
  const [params, setParams] = useSearchParams();
  const { isClient, user, isGosSession } = useAuth();
  const clients = useActiveClients<ClientRow>("id, name, hub_company_name, thought_leadership_enabled, demo_job_id", { includeTlOnly: true });
  const everyone = useTlEveryone();
  const asked = params.get("range");
  const range: ResultsRange = isResultsRange(asked) ? asked : "90d";
  const posts = useTlEveryonesPosts(range);
  const personId = params.get("person");
  const results = useTlPersonResults(personId);

  // The same clients the section's first page lists (ThoughtLeadershipIndex).
  const real = clients.data?.filter((c) => !isDemoClient(c));
  const mine = isClient ? viewerClients(real, { company: user?.company, isGosSession }).filter((c) => c.thought_leadership_enabled) : real ?? [];
  const nameOf = new Map(mine.map((c) => [c.id, c.name]));
  const people = (everyone.data ?? []).filter((p) => nameOf.has(p.client_id));
  const withPeople = mine.filter((c) => people.some((p) => p.client_id === c.id)).sort((a, b) => a.name.localeCompare(b.name));
  const clientId = withPeople.some((c) => c.id === params.get("client")) ? params.get("client")! : ALL;
  const shown = people.filter((p) => clientId === ALL || p.client_id === clientId)
    .sort((a, b) => nameOf.get(a.client_id)!.localeCompare(nameOf.get(b.client_id)!) || (a.full_name || a.linkedin_slug).localeCompare(b.full_name || b.linkedin_slug));
  const person = personId ? people.find((p) => p.id === personId) ?? null : null;
  const name = person ? person.full_name || person.linkedin_slug : "";
  const readAt = person ? builtAt(person.performance) : null;

  const withParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  };
  const hrefTo = (next: URLSearchParams) => (next.toString() ? `${PATH}?${next}` : PATH);
  const unread = [clients, everyone, personId ? results : posts].find((q) => q.isError && q.data === undefined);
  const loading = clients.isLoading || everyone.isLoading || (personId ? results.isLoading : posts.isLoading);

  return (
    <AppLayout
      title={person ? (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={name} src={tlImageUrl(person.photo_path)} size="lg" />
          <span className="min-w-0">
            {name}
            {personSubtitle(person) && <span className="t-h3 ml-2 font-normal text-muted-foreground">{personSubtitle(person)}</span>}
          </span>
        </span>
      ) : "Thought leadership performance"}
      description={person ? `${nameOf.get(person.client_id)}${readAt ? `. Results from ${formatDate(readAt)}` : ""}` : "How everyone's LinkedIn posts do. Results are read every Monday and shape the next posts."}
      back={personId ? <Button data-track="performance.back" asChild size="sm" variant="ghost"><Link to={hrefTo(withParam("person", null))}><ArrowLeft className="h-3.5 w-3.5 mr-1.5" aria-hidden />Everyone</Link></Button> : undefined}
      actions={(
        <>
          {!personId && withPeople.length > 1 && (
            <Select value={clientId} onValueChange={(v) => setParams(withParam("client", v === ALL ? null : v), { replace: true })}>
              <SelectTrigger className="w-[220px]" aria-label="Filter by client"><SelectValue placeholder="All clients" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All clients</SelectItem>
                {withPeople.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <SegmentedGroup>
            {RESULTS_RANGES.map(([value, label]) => <Segment key={value} active={range === value} ariaLabel={value === "all" ? "All posts" : `Last ${label.toLowerCase()}`} onClick={() => setParams(withParam("range", value), { replace: true })}>{label}</Segment>)}
          </SegmentedGroup>
          {person && <Button data-track="performance.plan" asChild size="sm" variant="outline"><Link to={`/clients/${person.client_id}/thought-leadership/${person.id}`}><CalendarDays aria-hidden />Plan</Link></Button>}
        </>
      )}
    >
      {loading ? (
        <Loading label="Loading performance" />
      ) : unread ? (
        <LoadRetry context="thought leadership performance" error={unread.error} onRetry={() => { void clients.refetch(); void everyone.refetch(); void (personId ? results : posts).refetch(); }} />
      ) : personId && !person ? (
        <EmptyState icon={UserX} title="This person is not in the list" description="They may have been removed, or your account may not have access to them." />
      ) : person ? (
        <PersonResults key={person.id} name={isCompanyPage(person) ? name : firstName(person.full_name)} status={person.status} performance={person.performance} posts={results.data?.posts ?? []} pieces={results.data?.pieces ?? []} range={range} />
      ) : !shown.length ? (
        <EmptyState icon={LineChart} title="No people yet" description="Results show here once a person is added under Thought leadership." />
      ) : (
        <Section title="Everyone" meta={`${shown.length}`}>
          <EveryoneTable people={shown} clientNames={withPeople.length > 1 ? nameOf : null} posts={posts.data ?? new Map()} range={range}
            hrefOf={(id) => hrefTo(withParam("person", id))} onOpen={(id) => setParams(withParam("person", id))} />
        </Section>
      )}
    </AppLayout>
  );
}
