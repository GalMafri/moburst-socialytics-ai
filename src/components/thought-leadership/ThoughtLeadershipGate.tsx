/**
 * Around every Thought leadership route (spec 7): staff always pass, so they
 * can set people up before the tab is turned on. A client user on a client
 * whose tab is off, or with no client that has it on, goes to their
 * dashboard, with no message. A read that has not answered yet keeps loading
 * and is tried again.
 */

import type { ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { useThoughtLeadershipVisibility, useTlClient } from "@/hooks/useThoughtLeadership";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";

export function ThoughtLeadershipGate({ children }: { children: ReactNode }) {
  const { id } = useParams();
  const { isMoburstStaff, isClient } = useAuth();
  const visibility = useThoughtLeadershipVisibility();
  const client = useTlClient(isClient && !isMoburstStaff ? id : undefined);

  if (isMoburstStaff || !isClient) return <>{children}</>;
  if (id) {
    if (client.isError) return <LoadRetry context="thought leadership switch" error={client.error} onRetry={() => void client.refetch()} />;
    if (client.isLoading) return <Loading label="Opening thought leadership" />;
    return client.data?.thought_leadership_enabled ? <>{children}</> : <Navigate to="/" replace />;
  }
  if (visibility.error) return <LoadRetry context="thought leadership switch" error={visibility.error} onRetry={visibility.retry} />;
  if (visibility.loading) return <Loading label="Opening thought leadership" />;
  return visibility.visible ? <>{children}</> : <Navigate to="/" replace />;
}
