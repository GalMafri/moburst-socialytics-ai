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
import { useNavigate } from "react-router-dom";
import { CalendarDays, Clock, Feather, Users } from "lucide-react";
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
import { CardContent } from "@/components/ui/card";
import { useActiveClients, viewerClients } from "@/lib/activeClients";
import { addDays, isoDate } from "@/lib/calendarPosts";
import { cn } from "@/lib/utils";

type Row = { id: string; name: string; hub_company_name: string | null; thought_leadership_enabled: boolean; logo_url: string | null };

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
  const clients = useActiveClients<Row>("id, name, hub_company_name, thought_leadership_enabled, logo_url", { includeTlOnly: true });
  const [monthStart, monthEnd] = thisMonth();
  const overview = useTlOverview(monthStart, monthEnd);

  const list = isClient
    ? clients.data ? viewerClients(clients.data, { company: user?.company, isGosSession }).filter((c) => c.thought_leadership_enabled) : null
    : clients.data ?? null;
  const only = isClient && list?.length === 1 ? list[0] : null;
  useEffect(() => {
    if (only) navigate(`/clients/${only.id}/thought-leadership`, { replace: true });
  }, [only, navigate]);

  return (
    <AppLayout
      title="Thought leadership"
      description="LinkedIn posts and articles for the people who speak for each company."
      actions={isMoburstStaff && !isClient ? <AddCompanyDialog /> : undefined}
    >
      {clients.isError ? (
        <LoadRetry context="thought leadership clients" error={clients.error} onRetry={() => void clients.refetch()} />
      ) : !list || only ? (
        <Loading label="Opening thought leadership" />
      ) : list.length === 0 ? (
        <EmptyState icon={Feather} title="No clients yet" />
      ) : (
        <div className="grid gap-inner sm:grid-cols-2 lg:grid-cols-3 stagger-children">
          {list.map((c) => {
            const o = overview.data?.get(c.id) ?? { people: 0, month: 0, waiting: 0 };
            return (
              <ClickableCard key={c.id} className="hover-lift" ariaLabel={`Open thought leadership for ${c.name}`} onClick={() => navigate(`/clients/${c.id}/thought-leadership`)}>
                <CardContent className="flex h-full flex-col gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <ClientLogo client={c} size="compact" />
                    <span className="t-h4 min-w-0 break-words">{c.name}</span>
                  </div>
                  {overview.data && (
                    <div className="flex flex-wrap gap-2" data-testid={`tl-overview-${c.id}`}>
                      <Chip icon={<Users />} value={o.people} label={o.people === 1 ? "person" : "people"} />
                      <Chip icon={<CalendarDays />} value={o.month} label="this month" />
                      <Chip icon={<Clock />} value={o.waiting} label="waiting" warn />
                    </div>
                  )}
                </CardContent>
              </ClickableCard>
            );
          })}
        </div>
      )}
    </AppLayout>
  );
}
