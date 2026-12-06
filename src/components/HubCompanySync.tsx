import { useCopy } from "@/hooks/useCopy";
import { NotYet } from "@/components/ui/not-yet";
import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getHubToken } from "@/utils/hubAuth";
import { fetchActiveClients } from "@/lib/activeClients";
import { ClientLogo } from "@/components/clients/ClientLogo";
import { InfoTip, StatusPill } from "@/components/ui/hint";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Section } from "@/components/ui/section";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { Copy, Check, Pencil, RefreshCw, AlertCircle, CheckCircle2 } from "lucide-react";

// Admin-only panel. Shows both sides of the mapping:
//   - "Hub Companies" — fetched live from https://tools-server.moburst.com/api/companies
//   - "Tool Clients" — each client with its hub_company_name, flagged if it doesn't
//     match any Hub company (typos, case drift, missing entries)
//
// The bridge auto-maps Client-role users to tool clients whose hub_company_name
// matches the user's Hub profile.company (case-insensitive). Getting this mapping
// right is the single most important setup step for Client-role visibility.

const HUB_BACKEND_URL = import.meta.env.VITE_HUB_BACKEND_URL || "https://tools-server.moburst.com";

interface HubCompany {
  _id: string;
  name: string;
}

export function HubCompanySync() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const { copied, line: notCopied, copy: copyMissing } = useCopy();

  // The portal hands its sign-in over only when Socialytics is opened from it.
  const hubToken = getHubToken();

  const { data: clients, isLoading: clientsLoading, isError: clientsFailed, error: clientsError, refetch: refetchClients } = useQuery({
    queryKey: ["clients-hub-sync"],
    queryFn: async () => {
      // Active clients only, the one shared definition.
      return fetchActiveClients<{ id: string; name: string; hub_company_name: string | null; logo_url: string | null; design_brand_settings?: { logo_path?: string | null; background?: string | null } | null }>("id, name, hub_company_name, logo_url", undefined, { includeTlOnly: true });
    },
  });

  const {
    data: hub,
    isLoading: hubLoading,
    isError: hubFailed,
    error: hubError,
    refetch: refetchHub,
  } = useQuery({
    queryKey: ["hub-companies"],
    enabled: !!hubToken,
    queryFn: async (): Promise<{ companies: HubCompany[]; adminOnly: boolean }> => {
      const res = await fetch(`${HUB_BACKEND_URL}/api/companies`, {
        headers: { Authorization: `Bearer ${getHubToken()}` },
      });
      // The list is open to portal admins only; for everyone else that is the answer, not a load to try again.
      if (res.status === 401 || res.status === 403) return { companies: [], adminOnly: true };
      if (!res.ok) throw new Error(`hub companies ${res.status}`);
      return { companies: (await res.json()) as HubCompany[], adminOnly: false };
    },
    retry: false,
  });
  const hubCompanies = hub && !hub.adminOnly ? hub.companies : undefined;

  // Setting a name repeats safely, so a save that does not get through is sent again quietly.
  const updateMutation = useMutation({
    mutationFn: async ({ id, hub_company_name }: { id: string; hub_company_name: string }) => {
      const { error } = await sendQuietly(() => supabase
        .from("clients")
        .update({ hub_company_name: hub_company_name || null })
        .eq("id", id), { again: writeResendable });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["clients-hub-sync"] });
      setEditingId(null);
      toast({ title: "Hub company name updated" });
    },
    // The editor stays open with the typed name and says it is not saved yet.
    onError: (err: Error) => console.warn("[hub company name] not saved yet", err),
  });

  const hubCompanySet = useMemo(
    () => new Set((hubCompanies || []).map((c) => c.name.toLowerCase())),
    [hubCompanies],
  );

  const toolCompanyNames = useMemo(
    () =>
      Array.from(
        new Set(
          (clients || [])
            .map((c) => c.hub_company_name?.trim())
            .filter((n): n is string => !!n),
        ),
      ).sort(),
    [clients],
  );

  const missingInHub = useMemo(
    () => toolCompanyNames.filter((n) => hubCompanies && !hubCompanySet.has(n.toLowerCase())),
    [toolCompanyNames, hubCompanies, hubCompanySet],
  );

  const mapped = (clients || []).filter((c) => !!c.hub_company_name?.trim()).length;

  const handleCopyMissing = () => copyMissing(() => navigator.clipboard.writeText(missingInHub.join("\n")));

  return (
    <Section
      layout="split"
      eyebrow="Portal access"
      title={<>Hub company mapping <InfoTip label="About Hub company mapping" text="moburst.ai matches client users by company slug, set for every client. tools.moburst matches them by the Hub company name. A client without one is linked by its own name at its first sign-in." /></>}
      action={
        <Button variant="outline" size="sm" onClick={() => refetchHub()} disabled={!hubToken || hubLoading} why={!hubToken ? "Open Socialytics from the Hub first: the companies are read with its sign-in." : null}>
          <RefreshCw className={hubLoading ? "animate-spin" : ""} />
          Reload Hub companies
        </Button>
      }
    >
        {!clientsLoading && (clients?.length ?? 0) > 0 && (
          <StatGrid min={140}>
            <StatCard size="compact" label="Mapped" value={<span data-testid="hub-mapped">{mapped} of {clients!.length}</span>} />
            {hubCompanies && <StatCard size="compact" label="Hub companies" value={hubCompanies.length} />}
            {missingInHub.length > 0 && hubCompanies && <StatCard size="compact" label="Not in the Hub" value={missingInHub.length} />}
          </StatGrid>
        )}

        {/* ── Hub companies side ── */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className="t-h4">Hub companies</h3>
            <Badge variant="outline">
              {hubCompanies?.length ?? 0} from Hub
            </Badge>
          </div>
          {!hubToken ? (
            <p className="t-label">Shown when opened from the Moburst portal.</p>
          ) : hub?.adminOnly ? (
            <p className="t-label">Portal admins only.</p>
          ) : hubFailed ? (
            <LoadRetry context="hub companies" error={hubError} label="Loading from the Hub" onRetry={() => refetchHub()} />
          ) : hubLoading ? (
            <Loading label="Loading from the Hub" />
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(hubCompanies || []).map((c) => (
                <span
                  key={c._id}
                  className="px-2.5 py-0.5 rounded-full t-label !text-[#b9e045] bg-[rgba(185,224,69,0.1)] border border-[rgba(185,224,69,0.25)]"
                >
                  {c.name}
                </span>
              ))}
              {(!hubCompanies || hubCompanies.length === 0) && (
                <p className="t-secondary">
                  No companies registered in the Hub yet.
                </p>
              )}
            </div>
          )}
        </div>

        {/* ── Missing-in-Hub warning ── */}
        {missingInHub.length > 0 && hubCompanies && (
          <div className="rounded-[12px] border border-warning/30 bg-warning/5 p-inner space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="t-h4 !text-warning flex items-center gap-2">
                <AlertCircle className="h-4 w-4" aria-hidden />
                {missingInHub.length} client company name{missingInHub.length === 1 ? "" : "s"} not found in the Hub
              </p>
              <Button variant="outline" size="sm" onClick={handleCopyMissing}>
                {copied ? <Check /> : <Copy />}
                {copied ? "Copied" : "Copy list"}
              </Button>
            </div>
            {notCopied && <NotYet>{notCopied}</NotYet>}
            <p className="t-label">Add these in the Hub admin.</p>
            <div className="flex flex-wrap gap-1.5">
              {missingInHub.map((n) => (
                <span key={n} className="px-2.5 py-0.5 rounded-full t-label bg-[rgba(245,158,11,0.1)] border border-[rgba(245,158,11,0.3)]">
                  {n}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* ── Socialytics clients side ── */}
        <div className="space-y-2">
          <h3 className="t-h4">Socialytics clients</h3>
          {clientsLoading ? (
            <Loading label="Loading clients" />
          ) : clientsFailed ? (
            // A read that did not come back is not an empty workspace.
            <LoadRetry context="clients" error={clientsError} onRetry={() => refetchClients()} />
          ) : (
            <div className="glass-inner divide-y divide-[rgba(255,255,255,0.05)]">
              {(clients || []).map((c) => {
                const matchesHub =
                  c.hub_company_name &&
                  hubCompanySet.has(c.hub_company_name.toLowerCase());
                return (
                  <div key={c.id} data-hub-row={c.name} className="grid gap-x-4 gap-y-2 px-inner py-3 sm:grid-cols-2 sm:items-center">
                    <div className="flex items-center gap-3 min-w-0">
                      <ClientLogo client={c} size="compact" />
                      <p className="t-body font-medium text-white min-w-0 break-words">{c.name}</p>
                    </div>
                    <div className="min-w-0">
                      {editingId === c.id ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            list={`hub-companies-${c.id}`}
                            value={editingValue}
                            onChange={(e) => setEditingValue(e.target.value)}
                            placeholder="Hub company name"
                            aria-label={`Hub company name for ${c.name}`}
                            className="h-9 min-w-[10rem] flex-1"
                            autoFocus
                          />
                          <datalist id={`hub-companies-${c.id}`}>
                            {(hubCompanies || []).map((hc) => (
                              <option key={hc._id} value={hc.name} />
                            ))}
                          </datalist>
                          <Button
                            size="sm"
                            onClick={() =>
                              updateMutation.mutate({ id: c.id, hub_company_name: editingValue.trim() })
                            }
                            disabled={updateMutation.isPending}
                          >
                            Save
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => { updateMutation.reset(); setEditingId(null); }}>
                            Cancel
                          </Button>
                          {updateMutation.isError && updateMutation.variables?.id === c.id && (
                            <span role="status" className="t-secondary">Not saved yet. The name is kept here.</span>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          {c.hub_company_name ? (
                            matchesHub ? (
                              <CheckCircle2 className="h-3.5 w-3.5 text-[#b9e045] shrink-0" aria-label="Found in the Hub" />
                            ) : hubCompanies ? (
                              <AlertCircle className="h-3.5 w-3.5 text-warning shrink-0" aria-label="Not found in the Hub" />
                            ) : null
                          ) : null}
                          {c.hub_company_name ? (
                            <span className="t-body text-white min-w-0 break-words">{c.hub_company_name}</span>
                          ) : (
                            <StatusPill tone="warning">Not set</StatusPill>
                          )}
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="shrink-0"
                            aria-label={`Edit the hub company name for ${c.name}`}
                            onClick={() => {
                              updateMutation.reset();
                              setEditingId(c.id);
                              setEditingValue(c.hub_company_name || c.name);
                            }}
                          >
                            <Pencil aria-hidden />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {(!clients || clients.length === 0) && (
                <EmptyState compact framed={false} className="p-inner" title="No clients yet" />
              )}
            </div>
          )}
        </div>
    </Section>
  );
}
