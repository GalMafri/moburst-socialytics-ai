/**
 * The Thought leadership section's first page (spec 7, "Where it sits"), like
 * the Calendar tab: staff choose a client from cards with its logo, its
 * people, its pieces this month and what waits for approval; a client user
 * goes straight to their company when one of their clients has the tab on, or
 * chooses when several do. Staff add a company here (AddCompanyDialog), and a
 * company that buys only thought leadership is listed here and on no social
 * screen.
 */

import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarDays, ChevronRight, Clock, Feather, LineChart, UserPlus, Users } from "lucide-react";
import type { ReactNode } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useTlOverview } from "@/hooks/useThoughtLeadership";
import { AppLayout } from "@/components/layout/AppLayout";
import { ClientLogo } from "@/components/clients/ClientLogo";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { ClickableCard } from "@/components/ui/clickable-card";
import { AddCompanyDialog } from "@/components/thought-leadership/AddCompanyDialog";
import { Button } from "@/components/ui/button";
import { CardContent } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { isDemoClient, useActiveClients, viewerClients } from "@/lib/activeClients";
import { addDays, isoDate } from "@/lib/calendarPosts";
import { cn } from "@/lib/utils";

type Row = { id: string; name: string; hub_company_name: string | null; thought_leadership_enabled: boolean; logo_url: string | null; demo_job_id: string | null };

function thisMonth(now = new Date()): [string, string] {
  const start = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const next = isoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
  return [start, addDays(next, -1)];
}

function Chip({ icon, value, label, warn = false }: { icon: ReactNode; value: number; label: string; warn?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 t-label", warn && value > 0 ? "border-warning/30 bg-warning/15 !text-warning" : "border-white/10 bg-[rgba(255,255,255,0.04)]")}>
      <span className="[&_svg]:h-3.5 [&_svg]:w-3.5" aria-hidden>{icon}</span>
      <span className="font-semibold !text-white tabular-nums">{value}</span>
      {label}
    </span>
  );
}

export default function ThoughtLeadershipIndex() {
  const navigate = useNavigate();
  const { isClient, isMoburstStaff, user, isGosSession } = useAuth();
  const clients = useActiveClients<Row>("id, name, hub_company_name, thought_leadership_enabled, logo_url, demo_job_id", { includeTlOnly: true });
  const [monthStart, monthEnd] = thisMonth();
  const overview = useTlOverview(monthStart, monthEnd);

  // A demo is a prospect's, never one of the agency's clients: left out here as on the Dashboard (design pass 6 Dec 2026).
  const real = clients.data?.filter((c) => !isDemoClient(c));
  const list = isClient
    ? real ? viewerClients(real, { company: user?.company, isGosSession }).filter((c) => c.thought_leadership_enabled) : null
    : real ?? null;
  const only = isClient && list?.length === 1 ? list[0] : null;
  useEffect(() => {
    if (only) navigate(`/clients/${only.id}/thought-leadership`, { replace: true });
  }, [only, navigate]);

  return (
    <AppLayout
      title="Thought leadership"
      description="LinkedIn posts and articles for the people who speak for each company."
      actions={(
        <>
          <Button asChild size="sm" variant="outline"><Link to="/thought-leadership/performance"><LineChart aria-hidden />Performance</Link></Button>
          {isMoburstStaff && !isClient && <AddCompanyDialog />}
        </>
      )}
    >
      {clients.isError ? (
        <LoadRetry context="thought leadership clients" error={clients.error} onRetry={() => void clients.refetch()} />
      ) : !list || only ? (
        <Loading label="Opening thought leadership" />
      ) : list.length === 0 ? (
        <EmptyState icon={Feather} title="No clients yet" />
      ) : (
        <ClientTiles list={list} overview={overview.data} staff={isMoburstStaff && !isClient} onOpen={(id) => navigate(`/clients/${id}/thought-leadership`)} />
      )}
    </AppLayout>
  );
}

type Overview = Map<string, { people: number; month: number; waiting: number }>;

/**
 * Clients with people first, as rich tiles (logo, name, people, this month, waiting); clients with nobody after
 * them as one compact list, each row with the one way to add a person. Until the counts are known every client is a
 * tile, as before.
 */
function ClientTiles({ list, overview, staff, onOpen }: { list: Row[]; overview: Overview | undefined; staff: boolean; onOpen: (id: string) => void }) {
  const countsOf = (id: string) => overview?.get(id) ?? { people: 0, month: 0, waiting: 0 };
  const withPeople = overview ? list.filter((c) => countsOf(c.id).people > 0) : list;
  const without = overview ? list.filter((c) => countsOf(c.id).people === 0) : [];
  return (
    <div className="space-y-section">
      {withPeople.length > 0 && (
        <ul className="grid gap-inner sm:grid-cols-2 lg:grid-cols-3 stagger-children" aria-label="Clients with people">
          {withPeople.map((c) => {
            const o = countsOf(c.id);
            return (
              <li key={c.id} className="min-w-0">
                <ClickableCard className="hover-lift h-full" ariaLabel={`Open thought leadership for ${c.name}`} onClick={() => onOpen(c.id)}>
                  <CardContent className="flex h-full flex-col gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <ClientLogo client={c} size="compact" />
                      <span className="t-h4 min-w-0 flex-1 break-words">{c.name}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#b1b7c1]" aria-hidden />
                    </div>
                    {overview && (
                      <div className="mt-auto flex flex-wrap gap-2" data-testid={`tl-overview-${c.id}`}>
                        <Chip icon={<Users />} value={o.people} label={o.people === 1 ? "person" : "people"} />
                        <Chip icon={<CalendarDays />} value={o.month} label="this month" />
                        <Chip icon={<Clock />} value={o.waiting} label="waiting" warn />
                      </div>
                    )}
                  </CardContent>
                </ClickableCard>
              </li>
            );
          })}
        </ul>
      )}
      {without.length > 0 && (
        <Section layout="card" title="No people yet" meta={`${without.length}`}>
          <ul className="grid gap-x-inner gap-y-2 lg:grid-cols-2" aria-label="Clients with no people yet">
            {without.map((c) => (
              <li key={c.id} className="min-w-0">
                <Link
                  to={`/clients/${c.id}/thought-leadership`}
                  aria-label={staff ? `Add a person for ${c.name}` : `Open thought leadership for ${c.name}`}
                  className="glass-inner hover-lift group flex min-h-[56px] items-center gap-3 px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <ClientLogo client={c} size="compact" />
                  <span className="t-h4 min-w-0 flex-1 break-words">{c.name}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[15px] font-medium text-primary" aria-hidden>
                    {staff ? <><UserPlus className="h-3.5 w-3.5" />Add a person</> : <>Open<ChevronRight className="h-3.5 w-3.5" /></>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
