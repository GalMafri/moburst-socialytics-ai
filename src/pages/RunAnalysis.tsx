import { useReportRun } from "@/hooks/useReportRun";
import { ReportRunStatus } from "@/components/reports/ReportRunStatus";
import { RUN_ESTIMATE, lastCompleteMonth } from "@/lib/reportRun";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { track } from "@/lib/telemetry";
import { AppLayout } from "@/components/layout/AppLayout";
import { Section } from "@/components/ui/section";
import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { Play, CheckCircle2, CalendarDays } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loading } from "@/components/ui/loading";
import { EmptyState } from "@/components/ui/empty-state";
import { useRealtimeReports } from "@/hooks/useRealtimeReport";
import { Navigate } from "react-router-dom";
import { todayInZone } from "@/lib/weekWindow";
import { socialRangeError } from "../../supabase/functions/run-report/competitiveRange";

// A person's monthly report run. Asking queues it (run-report); the
// scheduled path makes the report and runs it again quietly when it does not
// finish, so this page shows it running from the request until the report
// exists, and never a failure (useReportRun).


export default function RunAnalysis() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { canRunAnalysis } = useAuth();
  const run = useReportRun(id, "social");
  const active = run.view.state !== "idle" && run.view.state !== "ready";
  // The period: the last complete month, counted from today in the client's
  // own zone once the client is loaded (the browser's zone is the staff
  // member's, not the client's). Today in that zone is the last day offered.
  const [picked, setPicked] = useState<{ start?: string; end?: string }>({});
  // Wall-clock for the whole run, so latency is measured as the user feels it.
  const runStartedAt = useRef(0);

  // Subscribe to realtime report updates
  useRealtimeReports(id);

  const { data: client, isSuccess: clientRead } = useQuery({
    queryKey: ["client", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!id,
    // QA 22 Nov 2026 (P21-04): a read that did not answer stayed on "Loading
    // the client" until a refocus; it is read again while the page is open.
    refetchInterval: (query) => (query.state.status === "error" ? 10_000 : false),
  });

  const today = client ? todayInZone(client.timezone) : "";
  const defaults = client ? lastCompleteMonth(today) : { start: "", end: "" };
  const dateRangeStart = picked.start ?? defaults.start;
  const dateRangeEnd = picked.end ?? defaults.end;
  const rangeError = client ? socialRangeError({ start: dateRangeStart, end: dateRangeEnd }, client.timezone) : null;

  const { data: profiles } = useQuery({
    queryKey: ["sprout-profiles", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("sprout_profiles")
        .select("*")
        .eq("client_id", id!)
        .eq("is_active", true);
      if (error) throw error;
      return data;
    },
    enabled: !!id,
    // QA 22 Nov 2026 (P21-05): a read that did not answer left the run button
    // disabled with nothing saying why; it is read again while the page is open.
    refetchInterval: (query) => (query.state.status === "error" ? 10_000 : false),
  });

  // A run that is already going shows its own period.
  const runRange = "range" in run.view ? run.view.range : null;
  useEffect(() => {
    if (!runRange) return;
    setPicked({ start: runRange.start, end: runRange.end });
  }, [runRange?.start, runRange?.end]);

  // The run this page watched made its report: open it.
  const readyId = run.view.state === "ready" ? run.view.reportId : null;
  useEffect(() => {
    if (!readyId) return;
    track("analysis_completed", {
      client_id: id, entity_id: readyId, ok: true,
      duration_ms: runStartedAt.current ? performance.now() - runStartedAt.current : null,
    });
    const timer = setTimeout(() => navigate(`/clients/${id}/reports/${readyId}`), 1500);
    return () => clearTimeout(timer);
  }, [readyId, id, navigate]);

  const runAnalysis = async () => {
    if (active || run.sending) return;
    runStartedAt.current = performance.now();
    track("analysis_started", {
      client_id: id,
      range_days: dateRangeStart && dateRangeEnd ? Math.round((new Date(dateRangeEnd).getTime() - new Date(dateRangeStart).getTime()) / 86400000) : null,
    });
    await run.start({ date_range_start: dateRangeStart || undefined, date_range_end: dateRangeEnd || undefined });
  };

  if (!canRunAnalysis) return <Navigate to="/" replace />;

  // A client read that answered with no row says so (QA 22 Nov 2026, P21-04).
  if (!client)
    return (
      <AppLayout title="Monthly report" description="Pick the period and run it. Finished reports are on the Reports page.">
        {clientRead ? <EmptyState title="This client is not available" description="It may have been removed, or your account may not have access to it." />
          : <Loading label="Loading the client" />}
      </AppLayout>
    );

  return (
    <AppLayout title={`Monthly report: ${client.name}`} description="Pick the period and run it. Finished reports are on the Reports page.">
        <Section
          layout="split"
          eyebrow="Period"
          title={<><CalendarDays className="h-4 w-4 text-[#b9e045]" aria-hidden /> Report date range</>}
          description="Defaults to the last complete month."
        >
          <div className="grid gap-inner sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="range-start">Start date</Label>
              <Input id="range-start" disabled={active} type="date" value={dateRangeStart} onChange={(e) => setPicked((p) => ({ ...p, start: e.target.value }))} max={dateRangeEnd} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="range-end">End date</Label>
              <Input id="range-end" disabled={active} type="date" value={dateRangeEnd} onChange={(e) => setPicked((p) => ({ ...p, end: e.target.value }))} min={dateRangeStart} max={today} />
            </div>
          </div>
          {rangeError && <p className="t-secondary">{rangeError}</p>}
          {profiles && profiles.length === 0 && <p className="t-secondary">No social accounts are connected to this client yet.</p>}
          <div className="border-t border-[rgba(255,255,255,0.06)] pt-4 space-y-4">
            {run.view.state === "idle" && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button onClick={runAnalysis} disabled={!profiles || profiles.length === 0 || !!rangeError || run.isLoading || run.sending} why={!profiles ? "Reading the connected profiles." : profiles.length === 0 ? "No profile is connected for this client yet." : rangeError ? "Fix the period first." : null}>
                  <Play /> Run monthly report
                </Button>
                <p className="t-secondary">{run.notStarted ? "The monthly report has not started yet." : RUN_ESTIMATE}</p>
              </div>
            )}

            <ReportRunStatus view={run.view} kind="monthly" />

            {run.view.state === "ready" && (
              <p className="inline-flex items-center gap-2 t-h4 !text-success">
                <CheckCircle2 className="h-5 w-5" aria-hidden /> Monthly report complete. Opening the report.
              </p>
            )}
          </div>
        </Section>
    </AppLayout>
  );
}
