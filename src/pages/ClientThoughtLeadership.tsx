/**
 * One client's Thought leadership page (spec 7): its people as cards, each
 * with where they stand and how many pieces are planned this month, the way
 * to add a person, and the company's proof library, each one card with its
 * title inside.
 */

import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Feather, LineChart } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useReadsLanding, useTlClient, useTlMonthCounts, useTlPeople, useTlProof } from "@/hooks/useThoughtLeadership";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { Section } from "@/components/ui/section";
import { AddPersonDialog } from "@/components/thought-leadership/AddPersonDialog";
import { PeopleList } from "@/components/thought-leadership/PeopleList";
import { ProofLibrary } from "@/components/thought-leadership/ProofLibrary";
import { addDays, isoDate } from "@/lib/calendarPosts";

function thisMonth(now = new Date()): [string, string] {
  const start = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const next = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  return [start, addDays(next, -1)];
}

export default function ClientThoughtLeadership() {
  const { id } = useParams();
  const { isMoburstStaff } = useAuth();
  const client = useTlClient(id);
  const people = useTlPeople(id);
  const proof = useTlProof(id);
  const [monthStart, monthEnd] = thisMonth();
  const readsLanding = useReadsLanding(people.data);
  const counts = useTlMonthCounts(id, monthStart, monthEnd, readsLanding);
  const unread = [client, people, proof].find((q) => q.isError && q.data === undefined);

  return (
    <AppLayout
      title="Thought leadership"
      description={client.data?.name ?? undefined}
      back={isMoburstStaff ? <Button asChild size="sm" variant="ghost"><Link to="/thought-leadership"><ArrowLeft className="h-3.5 w-3.5 mr-1.5" aria-hidden />All clients</Link></Button> : undefined}
      actions={id && client.data ? (
        <>
          {!!people.data?.length && <Button asChild size="sm" variant="outline"><Link to={`/thought-leadership/performance?client=${id}`}><LineChart aria-hidden />Performance</Link></Button>}
          <AddPersonDialog clientId={id} active={people.data?.length ?? 0} pagesAllowed={!!client.data.tl_only} />
        </>
      ) : undefined}
    >
      {client.isLoading || people.isLoading || proof.isLoading ? (
        <Loading label="Loading thought leadership" />
      ) : unread ? (
        <LoadRetry context="thought leadership" error={unread.error} onRetry={() => { void client.refetch(); void people.refetch(); void proof.refetch(); }} />
      ) : !client.data || !id ? (
        <EmptyState icon={Feather} title="That client is not available" description="It may have been deleted, or your account may not have access to it." />
      ) : (
        <div className="space-y-section">
          <Section layout="card" title="People" meta={people.data?.length ? `${people.data.length}` : undefined}>
            <PeopleList clientId={id} people={people.data ?? []} monthCounts={counts.data} />
          </Section>
          <ProofLibrary clientId={id} proof={proof.data ?? []} />
        </div>
      )}
    </AppLayout>
  );
}
