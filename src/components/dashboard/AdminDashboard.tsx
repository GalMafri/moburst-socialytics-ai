import { ClientPicker } from "@/components/clients/ClientPicker";
import { ClientLogo } from "@/components/clients/ClientLogo";
import { ClientOverview } from "@/components/dashboard/ClientOverview";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadRetry } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Plus, Play, Calendar, BarChart3, MoreVertical, Archive, RotateCcw, Trash2, Crosshair, Users, Settings, FileText, Loader2 } from "lucide-react";
import { PlatformBadge } from "@/lib/platform-config";
import { isActiveClient, isDemoClient, LOGO_SURFACE_SELECT } from "@/lib/activeClients";
import { rememberClient, rememberedClient } from "@/lib/rememberedClient";
import { formatDate } from "@/lib/display";
import { ClientOrigin } from "@/components/clients/ClientOrigin";
import { SproutSyncButton, SproutSyncLine } from "@/components/dashboard/SproutSync";
import { useSproutSync } from "@/hooks/useSproutSync";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { invokeResendable, sendQuietly, writeResendable } from "@/lib/quietSend";
import { useAuth } from "@/hooks/useAuth";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { StrategyOnlyNotice } from "@/components/clients/StrategyOnly";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";
import { useStrategyOnlyClients } from "@/lib/strategyOnly";

/** A way to one of the client's pages: an icon tile, quieter than the card's one primary action. */
function PageTile({ icon: Icon, label, onClick }: { icon: typeof Settings; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="glass-inner hover-lift press-effect flex items-center gap-2.5 p-3 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="h-8 w-8 shrink-0 rounded-full bg-[rgba(255,255,255,0.06)] flex items-center justify-center" aria-hidden>
        <Icon className="h-4 w-4 text-[#b1b7c1]" />
      </span>
      <span className="t-label !text-white font-medium min-w-0 break-words">{label}</span>
    </button>
  );
}

/**
 * The plain reason the database gave for refusing to bring a client back, or
 * null for any other failure. Only the one-brand-per-client and one-client-per-
 * Sprout-account rules refuse a restore (unique_violation), each with a sentence
 * written for people: "Parure is already a client.", "The Sprout account "X" is
 * already used by Y."
 */
function restoreRefusal(error: unknown): string | null {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (!e || e.code !== "23505") return null;
  const message = String(e.message ?? "").trim();
  return message && !/duplicate key|violates|constraint/i.test(message) ? message : null;
}

export function AdminDashboard() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { canManageClients, canRunAnalysis, canDelete } = useAuth();
  const [search, setSearch] = useState("");
  const [archiving, setArchiving] = useState<{ id: string; name: string } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  // "Sync from Sprout", for the people who can add a client: the run the weekly sync does, now.
  const sproutSync = useSproutSync(canManageClients);

  // Each of these repeats safely, so one that does not get through is sent
  // again quietly. The list is read again either way, so it shows where each
  // client stands: archived or still active, deleted or still there.
  const archiveMutation = useMutation({
    mutationFn: async (clientId: string) => {
      const { error } = await sendQuietly(() => supabase
        .from("clients")
        .update({ archived_at: new Date().toISOString() } as any)
        .eq("id", clientId), { again: writeResendable });
      if (error) throw error;
    },
    onSuccess: () => toast.success("Client archived"),
    onError: (err: any) => console.warn("[archive client] not archived yet", err),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });

  const restoreMutation = useMutation({
    mutationFn: async (clientId: string) => {
      const { error } = await sendQuietly(() => supabase
        .from("clients")
        .update({ archived_at: null } as any)
        .eq("id", clientId), { again: writeResendable });
      if (error) throw error;
    },
    onSuccess: () => toast.success("Client restored"),
    onError: (err: any) => console.warn("[restore client] not restored yet", err),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });

  // delete-client deletes whatever is left of the client, so asking twice deletes it once.
  const deleteMutation = useMutation({
    mutationFn: async (clientId: string) => {
      const { data, error } = await sendQuietly(() => supabase.functions.invoke("delete-client", {
        body: { client_id: clientId },
      }), { again: (e) => invokeResendable(e, { idempotent: true }) });
      if (error) throw error;
      return data;
    },
    onSuccess: () => toast.success("Client permanently deleted"),
    onError: (err: any) => console.warn("[delete client] not deleted yet", err),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["clients"] }),
  });

  // QA 22 Nov 2026: what is happening to a client, on its own card. A delete,
  // archive or restore is resent quietly for up to 13 s, so the card says it
  // is under way, and when the last try still did not get through it says the
  // client is not deleted (archived, restored) yet. Before, the dialog closed
  // and the card looked as if nothing had been pressed.
  const actionLine = (clientId: string): { busy: boolean; line: string } | null => {
    const runs = [
      { m: deleteMutation, busy: "Deleting the client…", notYet: NOT_YET.delete },
      { m: archiveMutation, busy: "Archiving the client…", notYet: "Not archived yet." },
      { m: restoreMutation, busy: "Restoring the client…", notYet: "Not restored yet." },
    ];
    for (const r of runs) {
      if (r.m.variables !== clientId) continue;
      if (r.m.isPending) return { busy: true, line: r.busy };
      // QA 2 Dec 2026, F1-10: a restore the database refuses (its brand is an active client again, or another
      // client now uses one of its Sprout accounts) says so with the database's plain reason; trying again
      // would not help, so it is not "not restored yet".
      if (r.m.isError && r.m === restoreMutation) {
        const refusal = restoreRefusal(r.m.error);
        if (refusal) return { busy: false, line: `Not restored. ${refusal}` };
      }
      if (r.m.isError) return { busy: false, line: r.notYet };
    }
    return null;
  };

  // Realtime: listen for any report changes to refresh dashboard
  useEffect(() => {
    const channel = supabase
      .channel("admin-reports")
      .on("postgres_changes", { event: "*", schema: "public", table: "reports" }, () => {
        queryClient.invalidateQueries({ queryKey: ["clients"] });
        // Each client's overview reads its latest report, so it is read again too.
        queryClient.invalidateQueries({ queryKey: ["client-overview"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const { data: clients, isLoading, isError: clientsFailed, error: clientsError, refetch: refetchClients } = useQuery({
    queryKey: ["clients"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clients")
        .select(`*, reports(id, status, created_at), competitive_reports(id, status, created_at), ${LOGO_SURFACE_SELECT}`)
        .order("name");
      if (error) throw error;
      return data;
    },
  });

  // A strategy-only client (no active account in Sprout): its card says that its analytics and monthly social report
  // wait for an account, and leads to its strategy and its calendar, in place of its performance and its monthly
  // reports. Its competitive analyses are offered as for any client (src/lib/strategyOnly.ts).
  const strategyOnly = useStrategyOnlyClients();

  // The dashboard is the one screen that shows the archive, on request. The
  // active list uses the shared definition every other client list uses.
  const filtered = clients?.filter((c: any) => {
    // A company that buys only thought leadership is on the Thought leadership page, not here (src/lib/activeClients.ts).
    if (c.tl_only === true) return false;
    // A Satellite site is managed from Satellites and has no card here (src/lib/activeClients.ts).
    if (c.satellite_site_id != null) return false;
    const matchesSearch = c.name.toLowerCase().includes(search.trim().toLowerCase());
    return matchesSearch && (showArchived ? !isActiveClient(c) : isActiveClient(c));
  });

  // The client in the address, else the one last chosen in this tab (the sidebar's Dashboard link and the logo
  // carry no ?client=), else the first real client: a demo is listed with its badge but never opened on by
  // default (QA 2 Dec 2026, F2-05, F2-06).
  const linked = params.get("client");
  const selectedClient = filtered?.find(c => c.id === linked)
    || filtered?.find(c => c.id === rememberedClient())
    || filtered?.find(c => !isDemoClient(c))
    || filtered?.[0];
  const chooseClient = (id: string) => {
    rememberClient(id);
    setParams(prev => { prev.set("client", id); return prev; }, { replace: true });
  };
  // A client opened by a link is the one chosen, too.
  useEffect(() => {
    if (linked && clients?.some((c) => c.id === linked)) rememberClient(linked);
  }, [linked, clients]);

  // The tiles and the header count the agency's clients: a demo client is a prospect's (QA 2 Dec 2026, F2-05),
  // and a company that buys only thought leadership is counted on the Thought leadership page.
  const active = (clients ?? []).filter((c) => isActiveClient(c) && !isDemoClient(c) && c.tl_only !== true && c.satellite_site_id == null);
  // The tiles describe the active clients; an archived client's reports are not theirs,
  // and a strategy-only client's stored monthly reports are not shown anywhere. Its
  // competitor reports are, as every client's are (1 Dec 2026: 14 November competitor
  // reports ran and "Reports this month" read 0, because only monthly reports were counted).
  const allReports = [
    ...active.filter((c) => !strategyOnly.has(c.id)).flatMap((c: any) => c.reports ?? []),
    ...active.flatMap((c: any) => c.competitive_reports ?? []),
  ];
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const reportsThisMonth = allReports.filter((r: any) => new Date(r.created_at) >= monthStart).length;
  // A monthly report finishes "completed", a competitor report "complete".
  const runningNow = allReports.filter((r: any) => r.status === "running" || r.status === "analyzing").length;
  const completedReports = allReports.filter((r: any) => r.status === "completed" || r.status === "complete").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clients"
        description={
          clientsFailed
            ? "Loading the client list."
            : `${active.length} active ${active.length === 1 ? "client" : "clients"}, each with its setup, competitors and reports.`
        }
        actions={
          <>
            <Button
              variant={showArchived ? "secondary" : "outline"}
              onClick={() => setShowArchived(!showArchived)}
              aria-pressed={showArchived}
            >
              <Archive />
              {showArchived ? "Show active" : "Show archived"}
            </Button>
            {canManageClients && <SproutSyncButton sync={sproutSync} />}
            {canManageClients && (
              <Button onClick={() => navigate("/clients/new/setup")}>
                <Plus /> Add client
              </Button>
            )}
          </>
        }
      />
      {/* What the sync from Sprout came to, or that it is taking its time. */}
      {canManageClients && <SproutSyncLine sync={sproutSync} />}

      {/* A failed load leaves `clients` undefined, and every tile below counts
          off it. Rendering them would put four confident zeros on the staff
          landing page for an agency with a full roster. */}
      {!isLoading && !strategyOnly.isLoading && !clientsFailed && (
        <StatGrid>
          <StatCard label="Active clients" value={active.length} icon={<Users />} />
          <StatCard label="Completed reports" value={completedReports} icon={<BarChart3 />} />
          <StatCard label="Reports this month" value={reportsThisMonth} icon={<Calendar />} />
          <StatCard label="Running now" value={runningNow} icon={<Play />} sub={runningNow ? "analysis in progress" : undefined} />
        </StatGrid>
      )}

      {clientsFailed ? (
        <LoadRetry
          context="clients"
          error={clientsError}
          onRetry={() => refetchClients()}
        />
      ) : isLoading || strategyOnly.isLoading ? (
        // The same two columns the loaded page has, so nothing jumps when it lands.
        <div className="grid gap-section lg:grid-cols-[260px_minmax(0,1fr)]">
          {[0, 1].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardContent className="space-y-3">
                <div className="h-5 bg-[rgba(255,255,255,0.04)] rounded w-1/2" />
                <div className="h-4 bg-[rgba(255,255,255,0.04)] rounded w-3/4" />
                <div className="h-4 bg-[rgba(255,255,255,0.04)] rounded w-1/2" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : clients && clients.length > 0 ? (
        <div className="grid gap-section lg:grid-cols-[260px_minmax(0,1fr)] items-start">
          <ClientPicker clients={filtered || []} selectedId={selectedClient?.id} onSelect={chooseClient} search={search} onSearch={setSearch} />
          <div className="min-w-0">
          {!selectedClient && <EmptyState icon={Users} title={search ? "No client by that name" : showArchived ? "No archived clients" : "No active clients"} description={search ? "No client name contains that text." : undefined} />}
          {(selectedClient ? [selectedClient] : []).map((client: any) => {
            // PostgREST returns an embedded resource in no particular order, so
            // pick the newest row here rather than trusting reports[0].
            // Finished reports only: a run that failed or is still running is not a report (QA 2 Dec 2026, F2-08).
            const finished = (client.reports ?? []).filter((r: { status?: string | null }) => r.status === "completed");
            const lastReport = finished.reduce(
              (newest: any, r: any) => (!newest || new Date(r.created_at) > new Date(newest.created_at) ? r : newest),
              null,
            );
            const reportCount = finished.length;
            const closed = !client.archived_at && strategyOnly.has(client.id);
            return (
              <Card key={client.id}>
                <CardHeader className="border-b border-white/10">
                  <p className="t-subhead">Selected client</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <ClientLogo client={client} />
                    <div className="flex flex-wrap items-center gap-2 min-w-[12rem] flex-1">
                      {/* The name opens setup. The card itself is no longer a
                          control: a button wrapping five other buttons is a
                          control inside a control, and screen readers and the
                          Tab key both lose track of which one they are on. */}
                      <CardTitle className="t-h2">
                        <button
                          type="button"
                          onClick={() => navigate(`/clients/${client.id}/setup`)}
                          aria-label={`Open ${client.name} client setup`}
                          className="text-left hover:underline underline-offset-4 decoration-[rgba(255,255,255,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-[8px]"
                        >
                          {client.name}
                        </button>
                      </CardTitle>
                      {(client as any).archived_at && (
                        <Badge variant="secondary">Archived</Badge>
                      )}
                      {(client as any).demo_job_id && (
                        <Badge variant="outline" title="Made for a product demo">Demo</Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label="More actions">
                              <MoreVertical />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {canRunAnalysis && (
                              <DropdownMenuItem onClick={() => navigate(`/clients/${client.id}/competitive`)}>
                                <Crosshair className="h-4 w-4 mr-2" /> Edit competitors
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem onClick={() => navigate(`/clients/${client.id}/setup`)}>
                              <Settings className="h-4 w-4 mr-2" /> Client setup
                            </DropdownMenuItem>
                            {canDelete && ((client as any).archived_at ? (
                              <>
                                <DropdownMenuItem onClick={() => restoreMutation.mutate(client.id)}>
                                  <RotateCcw className="h-4 w-4 mr-2" /> Restore
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onClick={() => {
                                    setDeleteTarget({ id: client.id, name: client.name });
                                    setDeleteConfirmText("");
                                  }}
                                >
                                  <Trash2 className="h-4 w-4 mr-2" /> Permanently delete
                                </DropdownMenuItem>
                              </>
                            ) : (
                              <DropdownMenuItem onClick={() => setArchiving({ id: client.id, name: client.name })}>
                                <Archive className="h-4 w-4 mr-2" /> Archive client
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                  </div>
                  {/* A client the weekly Sprout onboarding added says so under its name. */}
                  <ClientOrigin origin={(client as any).origin} />
                  {(() => {
                    const action = actionLine(client.id);
                    if (!action) return null;
                    return action.busy
                      ? <p role="status" className="t-secondary flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> {action.line}</p>
                      : <NotYet>{action.line}</NotYet>;
                  })()}
                </CardHeader>
                <CardContent className="space-y-4 pt-card">
                  {/* The client's status at a glance, with what needs doing. */}
                  {closed
                    ? <StrategyOnlyNotice clientId={client.id} clientName={client.name} compact setupLink={false} />
                    : !client.archived_at && <ClientOverview clientId={client.id} />}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 t-label">
                    {!closed && (
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5" aria-hidden />
                      {lastReport ? `Last report ${formatDate(lastReport.created_at)}` : "No reports yet"}
                      {reportCount > 0 ? ` · ${reportCount} report${reportCount === 1 ? "" : "s"}` : ""}
                    </span>
                    )}
                    <span className="flex flex-wrap items-center gap-1.5">
                      {client.primary_platforms?.map((p: string) => (
                        <PlatformBadge key={p} platform={p} size="sm" />
                      ))}
                    </span>
                  </div>
                  {/* Straight to this client's work: one primary action, and the
                      client's pages as a row of icon tiles. */}
                  <nav aria-label={`${client.name} pages`} className="space-y-3">
                    {canRunAnalysis && !client.archived_at && (
                      <Button size="sm" onClick={() => navigate(`/clients/${client.id}/competitive/run`)}><Play /> Run competitive analysis</Button>
                    )}
                    <div className="grid gap-2 grid-cols-2 sm:grid-cols-3">
                      {canRunAnalysis && !client.archived_at && !closed && <PageTile icon={Play} label="Run monthly report" onClick={() => navigate(`/clients/${client.id}/analyze`)} />}
                      <PageTile icon={Settings} label="Client setup" onClick={() => navigate(`/clients/${client.id}/setup`)} />
                      {canRunAnalysis && !client.archived_at && <PageTile icon={Crosshair} label="Edit competitors" onClick={() => navigate(`/clients/${client.id}/competitive`)} />}
                      {!closed && <PageTile icon={FileText} label="Monthly reports" onClick={() => navigate(`/clients/${client.id}/reports`)} />}
                      <PageTile icon={Crosshair} label="Competitive analyses" onClick={() => navigate(`/clients/${client.id}/competitive/reports`)} />
                      {!closed && <PageTile icon={BarChart3} label="Analytics" onClick={() => navigate(`/clients/${client.id}/analytics`)} />}
                    </div>
                  </nav>
                </CardContent>
              </Card>
            );
          })}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={Plus}
          title={canManageClients ? "Add your first client" : "No clients yet"}
          description={canManageClients ? "Add a client to see its reports, competitors and content here." : "No clients have been added yet."}
          action={
            canManageClients ? (
              <>
                <Button onClick={() => navigate("/clients/new/setup")}>
                  <Plus /> Add client
                </Button>
                <SproutSyncButton sync={sproutSync} />
              </>
            ) : undefined
          }
        />
      )}

      {/* Permanent delete confirmation */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
            setDeleteConfirmText("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete this client?</AlertDialogTitle>
            <AlertDialogDescription>
              This cannot be undone. The client, all of its reports, scheduled
              posts, and uploaded files will be deleted. Type the
              client name below to confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="confirm-name" className="t-body">
              Confirm by typing <span className="font-mono">{deleteTarget?.name}</span>
            </Label>
            <Input
              id="confirm-name"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={deleteTarget?.name}
              autoFocus
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteConfirmText !== deleteTarget?.name}
              onClick={() => {
                if (deleteTarget && deleteConfirmText === deleteTarget.name) {
                  deleteMutation.mutate(deleteTarget.id);
                  setDeleteTarget(null);
                  setDeleteConfirmText("");
                }
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Permanently delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ConfirmDialog
        open={!!archiving}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Archive ${archiving?.name ?? "this client"}?`}
        description={
          <>
            <p>The client comes off the dashboard and stops being scheduled. Reports, designs and competitor sets stay.</p>
            <p className="t-secondary">You can bring an archived client back at any time.</p>
          </>
        }
        confirmLabel="Archive client"
        destructive={false}
        onConfirm={() => {
          if (archiving) archiveMutation.mutate(archiving.id);
          setArchiving(null);
        }}
      />
    </div>
  );
}
