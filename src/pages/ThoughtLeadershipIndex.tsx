/**
 * The Thought leadership section's first page (spec 7, "Where it sits"), like
 * the Calendar tab: staff choose a client; a client user goes straight to
 * their company when one of their clients has the tab on, or chooses when
 * several do.
 */

import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Feather } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { ClickableCard } from "@/components/ui/clickable-card";
import { CardContent } from "@/components/ui/card";
import { useActiveClients, viewerClients } from "@/lib/activeClients";

type Row = { id: string; name: string; hub_company_name: string | null; thought_leadership_enabled: boolean };

export default function ThoughtLeadershipIndex() {
  const navigate = useNavigate();
  const { isClient, user, isGosSession } = useAuth();
  const clients = useActiveClients<Row>("id, name, hub_company_name, thought_leadership_enabled");

  const list = isClient
    ? clients.data ? viewerClients(clients.data, { company: user?.company, isGosSession }).filter((c) => c.thought_leadership_enabled) : null
    : clients.data ?? null;
  const only = isClient && list?.length === 1 ? list[0] : null;
  useEffect(() => {
    if (only) navigate(`/clients/${only.id}/thought-leadership`, { replace: true });
  }, [only, navigate]);

  return (
    <AppLayout title="Thought leadership" description="LinkedIn posts and articles for the people who speak for each company.">
      {clients.isError ? (
        <LoadRetry context="thought leadership clients" error={clients.error} onRetry={() => void clients.refetch()} />
      ) : !list || only ? (
        <Loading label="Opening thought leadership" />
      ) : list.length === 0 ? (
        <EmptyState icon={Feather} title="No clients yet" description="Clients appear here once they are added." />
      ) : (
        <div className="grid gap-inner sm:grid-cols-2 lg:grid-cols-3 stagger-children">
          {list.map((c) => (
            <ClickableCard key={c.id} className="hover-lift" ariaLabel={`Open thought leadership for ${c.name}`} onClick={() => navigate(`/clients/${c.id}/thought-leadership`)}>
              <CardContent className="t-h4 truncate">{c.name}</CardContent>
            </ClickableCard>
          ))}
        </div>
      )}
    </AppLayout>
  );
}
