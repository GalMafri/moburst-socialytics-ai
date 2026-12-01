/**
 * What a strategy-only client's closed screens show (18 Nov 2026): one calm
 * sentence in place of the content, with the way to its calendar and, for
 * staff, its strategy and its setup. A client with no active account in
 * Sprout gets its strategy, its calendar, its designs and its competitive
 * report like any client (1 Dec 2026); its analytics and monthly social
 * report open by themselves once an account is connected
 * (src/lib/strategyOnly.ts).
 *
 * The Strategy page and the setup page are staff pages, so their links are
 * shown to staff only. A client's own user reads the same sentence without
 * the name Sprout, which only staff see.
 */

import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Compass, Plug, Settings } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Hint, StatusPill } from "@/components/ui/hint";
import { strategyOnlyLead, strategyOnlyOpens, useStrategyOnlyClients } from "@/lib/strategyOnly";

/** The way to the client's calendar, which is open for every client. */
function CalendarLink({ clientId, primary }: { clientId: string; primary: boolean }) {
  return <Button asChild size="sm" variant={primary ? "default" : "outline"}><Link to={`/clients/${clientId}/calendar`}><CalendarDays /> Open the calendar</Link></Button>;
}

/** The links a notice carries, for staff: the client's strategy, its calendar, then its setup (left out where the screen already offers it). */
export function StrategyOnlyLinks({ clientId, setup = true, quiet = false }: { clientId: string; setup?: boolean; quiet?: boolean }) {
  return (
    <>
      <Button asChild size="sm" variant={quiet ? "outline" : "default"}><Link to={`/clients/${clientId}/strategy`}><Compass /> Open the strategy</Link></Button>
      <CalendarLink clientId={clientId} primary={false} />
      {setup && <Button asChild size="sm" variant="outline"><Link to={`/clients/${clientId}/setup`}><Settings /> Client setup</Link></Button>}
    </>
  );
}

/**
 * The notice: an amber "No social accounts" badge (its tooltip says what
 * opens once accounts are connected), the client's state as a short
 * heading on a full page, and the ways on. `clientName` saves the read when the
 * screen already has it; `compact` is the form for inside a card, and
 * `setupLink={false}` is for a card that has its own way to the setup page.
 */
export function StrategyOnlyNotice({ clientId, clientName, compact = false, setupLink = true }: { clientId: string; clientName?: string | null; compact?: boolean; setupLink?: boolean }) {
  const { isMoburstStaff } = useAuth();
  const named = useQuery({
    queryKey: ["strategy-only-name", clientId],
    enabled: clientName === undefined,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("name").eq("id", clientId).maybeSingle();
      if (error) throw error;
      return (data?.name as string | null | undefined) ?? null;
    },
  });
  const lead = strategyOnlyLead(clientName ?? named.data);
  const opens = strategyOnlyOpens(!!isMoburstStaff);
  // An amber badge whose tooltip says what opens once accounts are connected.
  const badge = (
    <Hint text={opens}>
      <span tabIndex={0} data-testid="no-accounts-badge" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <StatusPill tone="warning" icon={<Plug aria-hidden />}>No social accounts</StatusPill>
      </span>
    </Hint>
  );
  if (compact) {
    // Inside a card: the badge, the client's state in its tooltip, and the notice's own two links.
    return (
      <div data-testid="strategy-only-notice" className="rounded-[12px] border border-warning/25 bg-warning/5 p-inner flex flex-wrap items-center gap-2">
        <Hint text={`${lead}. ${opens}`}>
          <span tabIndex={0} data-testid="no-accounts-badge" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <StatusPill tone="warning" icon={<Plug aria-hidden />}>No social accounts</StatusPill>
          </span>
        </Hint>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {isMoburstStaff ? <StrategyOnlyLinks clientId={clientId} setup={setupLink} quiet /> : <CalendarLink clientId={clientId} primary={false} />}
        </div>
      </div>
    );
  }
  // In place of a page: the badge, one short heading, and the ways on.
  return (
    <div data-testid="strategy-only-notice" className="glass flex flex-col items-center text-center gap-3 px-card py-10">
      {badge}
      <h2 className="t-h3">{lead}</h2>
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        {isMoburstStaff ? <StrategyOnlyLinks clientId={clientId} setup={setupLink} /> : <CalendarLink clientId={clientId} primary />}
      </div>
    </div>
  );
}

/**
 * Around a client's Analytics and monthly report pages: the page for a
 * client in Sprout, the sentence for a strategy-only one. The page is mounted
 * from the start, so its own reads run as they always did, and is only shown
 * once the client's state is known; for a strategy-only client it is taken
 * away and the sentence stands in its place. A state that cannot be read
 * closes nothing.
 */
export function StrategyOnlyGate({ title, children }: { title: string; children: ReactNode }) {
  const { id } = useParams();
  const only = useStrategyOnlyClients();
  if (!only.isLoading && id && only.has(id)) {
    return (
      <AppLayout title={title}>
        <StrategyOnlyNotice clientId={id} />
      </AppLayout>
    );
  }
  return (
    <>
      {only.isLoading && (
        <div className="flex min-h-screen items-center justify-center bg-background">
          <Loading variant="page" label="Loading" />
        </div>
      )}
      <div style={{ display: only.isLoading ? "none" : "contents" }}>{children}</div>
    </>
  );
}
