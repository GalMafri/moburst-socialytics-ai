// Competitor identification + review (project steps 3-6).
//
// Staff-only workspace for one client's competitor set. The client lifecycle
// picks and confirms a set on its own (the three closest competitors with a
// website), and its profiles are read every week (social-read); a person may
// change it at any time:
//   - "Re-identify" runs the AI proposal into a new draft, then profile lookup.
//   - The draft list supports deselect/select, manual add, remove, and
//     ranking the top 3. Remove keeps a competitor Socialytics has read as a
//     candidate, with its read history; only one never read is deleted.
//   - "Confirm top 3" confirms three ranked competitors (confirm-competitor-set,
//     the same rule the lifecycle confirms by), and the profile reads follow on their own.
//
// Every change a person makes is sent again quietly when it does not get
// through (src/lib/quietSend.ts); the page then shows what the database has,
// never a failure. The page works on the client's NEWEST set; re-running
// identification creates a fresh draft and leaves history behind.

import { useEffect, useMemo, useRef, useState } from "react";
import { CompetitiveSteps } from "@/components/competitive/CompetitiveSteps";
import { describeProfiles, describeSelection, pickRunSelection, profileStatus, readsPublicly, stateLine, type SetRow } from "@/lib/competitiveFlow";
import { useReadProfiles } from "@/hooks/useReadProfiles";
import { invokeResendable, sendQuietly, writeResendable } from "@/lib/quietSend";

import { readTypedHandle, removeFromSet } from "@/lib/competitorEdit";
import { isReviewReadyHandle } from "../../supabase/functions/_shared/competitive/extractSocialHandles";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { track } from "@/lib/telemetry";
import { AppLayout } from "@/components/layout/AppLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Favicon } from "@/components/ui/favicon";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/hooks/use-toast";
import { PlatformBadge, prettyPlatformName } from "@/lib/platform-config";
import { countOf, profileName } from "@/lib/display";
import { portalUrl } from "@/utils/gosAuth";
import { displayCompanyName } from "@/lib/companyName";
import {
  Crosshair, Loader2, Plus, RefreshCw, Search, ShieldCheck, Trash2, Trophy, Play,
} from "lucide-react";

type CompetitorRow = {
  id: string;
  set_id: string;
  client_id: string;
  name: string;
  website_url: string | null;
  rationale: string | null;
  similarity_score: number | null;
  source: string;
  is_selected: boolean;
  selected_rank: number | null;
  profile_detection?: { status: string; detail?: string; checked_at?: string; discovery_version?: number } | null;
};

/**
 * A profile search that has said nothing for this long has stopped. The
 * server stamps checked_at when a search starts, so a row still saying
 * "running" after this is not going to change on its own: the page stops
 * polling for it and says so, rather than showing a spinner for ever.
 */
const PROFILE_CHECK_STALE_MS = 3 * 60000;
const liveProfileCheck = (c: { profile_detection?: CompetitorRow["profile_detection"] }, now = Date.now()) =>
  c.profile_detection?.status === "running" && now - Date.parse(c.profile_detection.checked_at || "") < PROFILE_CHECK_STALE_MS;

function readProfileCheck(value: unknown): CompetitorRow["profile_detection"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.status !== "string") return null;
  return { status: record.status,
    discovery_version: typeof record.discovery_version === "number" ? record.discovery_version : undefined,
    detail: typeof record.detail === "string" ? record.detail : undefined,
    checked_at: typeof record.checked_at === "string" ? record.checked_at : undefined };
}

type HandleRow = {
  id: string;
  competitor_id: string;
  platform: string;
  handle: string;
  profile_url: string | null;
  is_active: boolean;
  source?: string;
  detection_confidence?: number | null;
  /** The profile's own name (a channel or page title), when known. */
  display_name?: string | null;
};

export default function CompetitorReview() {
  const { id: clientId } = useParams();
  const navigate = useNavigate();
  const { canRunAnalysis } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [identifying, setIdentifying] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string; keep: boolean } | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [showUnverified, setShowUnverified] = useState(false);
  const attemptedProfiles = useRef(new Set<string>());
  const profileSessionExpired = useRef(false);
  const [needsPortalSession, setNeedsPortalSession] = useState(false);
  const [profileChecks, setProfileChecks] = useState<Record<string, { state: string; detail?: string }>>({});
  const [removingHandle, setRemovingHandle] = useState<HandleRow | null>(null);
  const [detectProgress, setDetectProgress] = useState<{ done: number; total: number } | null>(null);
  const [addingHandleFor, setAddingHandleFor] = useState<string | null>(null);
  const [newHandlePlatform, setNewHandlePlatform] = useState("instagram");
  const [newHandle, setNewHandle] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  /** A person's change that has not reached the database yet; the page keeps their input. */
  const [notSaved, setNotSaved] = useState<string | null>(null);
  // Proposing competitors spends AI and web lookups, so it is asked first.
  const [confirmIdentify, setConfirmIdentify] = useState(false);

  const { data: client, isLoading: clientLoading, isError: clientFailed, error: clientError, refetch: refetchClient } = useQuery({
    queryKey: ["client", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("*").eq("id", clientId!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!clientId,
  });

  // Every set for this client, newest first. The whole (short) list is needed
  // because a newer draft and the older confirmed set that a report would
  // actually use are different rows, and both have to be shown.
  const { data: sets, isLoading: setLoading, isError: setsFailed, error: setsError, refetch: refetchSets } = useQuery({
    queryKey: ["competitor-set", clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("competitor_sets")
        .select("*")
        .eq("client_id", clientId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data || [];
    },
    enabled: !!clientId,
  });
  const [selectionParams, setSelectionParams] = useSearchParams();
  // QA 22 Nov 2026 (P20-1): opened on a set (the run page's "Open this
  // selection"), the page stayed on it after Re-identify or an import made a
  // new draft. A new draft is the newest set, so the page goes back to it.
  const showNewestSet = () => {
    if (!selectionParams.has('set')) return;
    setSelectionParams((params) => {
      const next = new URLSearchParams(params);
      next.delete('set');
      return next;
    }, { replace: true });
  };
  const requestedSet = selectionParams.get('set');
  const currentSet = (requestedSet ? sets?.find(s => s.id === requestedSet) : sets?.[0]) ?? null;
  const { runnable: runnableSet } = pickRunSelection((sets || []) as SetRow[]);
  const selectionState = describeSelection((sets || []) as SetRow[]);
  // The steps say what a report would use: the confirmed selection, which is
  // not the set on screen while a newer draft waits for review.
  const viewingDraftBesideRun = !!runnableSet && currentSet?.status === "draft";
  // A confirmed set is read by Socialytics itself: its step is its profiles' reads, and its report runs from them.
  const publicSet = readsPublicly((runnableSet ?? null) as SetRow | null);
  const readProfiles = useReadProfiles(publicSet && clientId ? [clientId] : []);
  const profilesState = describeProfiles(readProfiles.data ?? []);
  const analysisState = publicSet && selectionState.ready && profilesState.ready ? { headline: "Ready to run", ready: false } : { headline: "", ready: false };
  /** One handle's read, shown under it on the confirmed set Socialytics reads. */
  const readStatusOf = (competitorId: string, platform: string, handle: string | null) => {
    if (!publicSet || currentSet?.id !== runnableSet?.id) return "";
    const row = readProfiles.data?.find((p) => p.competitor_id === competitorId && p.platform === platform && p.handle.toLowerCase() === String(handle ?? "").replace(/^@/, "").toLowerCase());
    return row ? profileStatus(row) : "";
  };


  const { data: competitors, isLoading: competitorsLoading, isError: competitorsFailed, error: competitorsError, refetch: refetchCompetitors } = useQuery({
    queryKey: ["competitors", currentSet?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("competitors")
        .select("*")
        .eq("set_id", currentSet!.id)
        .order("similarity_score", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return (data || []).map(row => ({ ...row, profile_detection: readProfileCheck(row.profile_detection) }));
    },
    enabled: !!currentSet?.id,
    refetchInterval: query => (query.state.data || []).some(c => liveProfileCheck(c)) ? 5000 : false,
  });

  const { data: handles, isLoading: handlesLoading, isError: handlesFailed } = useQuery({
    queryKey: ["competitor-handles", currentSet?.id, (competitors || []).map(c => c.id).sort().join(",")],
    queryFn: async () => {
      const ids = (competitors || []).map((c) => c.id);
      if (ids.length === 0) return [] as HandleRow[];
      const { data, error } = await supabase
        .from("competitor_handles")
        .select("*")
        .in("competitor_id", ids)
        // A handle someone removed is kept as the record of that decision,
        // so the detector stops re-adding it. It is not shown.
        .neq("is_active", false);
      if (error) throw error;
      return data as HandleRow[];
    },
    enabled: !!competitors && competitors.length > 0,
    // QA 22 Nov 2026 (P20-4): a read that did not answer is read again while
    // the page is open; until then the rows say the profiles are not read yet.
    refetchInterval: (query) => (query.state.status === "error" ? 10_000 : false),
  });

  // The draft's competitors Socialytics has read (they have social_profiles
  // rows). Remove keeps these, with their read history (QA 2 Dec 2026, K1-05).
  const { data: readIds } = useQuery({
    queryKey: ["competitor-read-history", currentSet?.id, (competitors || []).map(c => c.id).sort().join(",")],
    queryFn: async () => {
      const ids = (competitors || []).map((c) => c.id);
      const { data, error } = await supabase.from("social_profiles").select("competitor_id").in("competitor_id", ids);
      if (error) throw error;
      return [...new Set((data || []).map((r: { competitor_id: string | null }) => r.competitor_id).filter(Boolean))] as string[];
    },
    enabled: currentSet?.status === "draft" && !!competitors && competitors.length > 0,
  });
  /** Whether Remove keeps this competitor as a candidate. Until the history is known, it is kept. */
  const keptOnRemove = (id: string) => !readIds || readIds.includes(id);

  const handlesByCompetitor = useMemo(() => {
    const m = new Map<string, HandleRow[]>();
    for (const h of handles || []) {
      if (!m.has(h.competitor_id)) m.set(h.competitor_id, []);
      m.get(h.competitor_id)!.push(h);
    }
    return m;
  }, [handles]);

  const selected = useMemo(
    () => (competitors || []).filter((c) => c.is_selected).sort((a, b) => (a.selected_rank || 9) - (b.selected_rank || 9)),
    [competitors],
  );
  // QA 22 Nov 2026 (P20-2): a rank given by a Select whose write landed but
  // which the list has not re-read yet. A second Select pressed meanwhile
  // read the old list and took the same rank, and Confirm was then refused.
  // A claim goes once the list shows that rank on that row.
  const claimedRanks = useRef(new Map<string, number>());
  useEffect(() => {
    for (const [id, rank] of claimedRanks.current) {
      const row = (competitors || []).find((c) => c.id === id);
      if (!row || (row.is_selected && row.selected_rank === rank)) claimedRanks.current.delete(id);
    }
  }, [competitors]);


  const isDraft = currentSet?.status === "draft";
  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["competitor-set", clientId] });
    queryClient.invalidateQueries({ queryKey: ["competitors"] });
    queryClient.invalidateQueries({ queryKey: ["competitor-handles"] });
  };

  // ── Actions ────────────────────────────────────────────────────────────────

  const identify = async () => {
    setIdentifying(true);
    track("competitor_identification_started", { client_id: clientId });
    setNotSaved(null);
    try {
      // Each run makes a new draft, so it is sent again only when it never reached the server.
      const { data, error } = await sendQuietly(() => supabase.functions.invoke("identify-competitors", {
        body: { client_id: clientId },
      }));
      if (error || data?.error) {
        track("competitor_identification_failed", { client_id: clientId, ok: false, error_code: "not_taken" });
        setNotSaved("No new proposal yet.");
        return;
      }
      track("competitor_identification_completed", {
        client_id: clientId, entity_id: data.set_id, ok: true,
        props: { proposed: data.competitors?.length },
      });
      refreshAll();
      showNewestSet();

      // Detect handles ONE COMPETITOR PER CALL. A whole-set call scrapes up
      // to 12 third-party sites serially inside one edge request, and the
      // platform kills requests at 150s, so the tail of the list never ran.
      // Driving the loop from here keeps every call small, and handles
      // appear row by row as they land.
      setDetecting(true);
      await detectForAll(data.competitors || []);
    } finally {
      setIdentifying(false);
      setDetecting(false);
    }
  };

  const detectProfile = async (id: string, refresh = false) => {
    attemptedProfiles.current.add(id);
    if (profileSessionExpired.current) {
      setProfileChecks(prev => ({ ...prev, [id]: { state: "session_required" } }));
      return { id, found: 0, failed: "Reopen Socialytics from your portal to resume profile discovery." };
    }
    setProfileChecks(prev => ({ ...prev, [id]: { state: "searching" } }));
    try {
      const { data, error } = await sendQuietly(() => supabase.functions.invoke("detect-competitor-handles", {
        body: { competitor_id: id, refresh },
      }), { again: (e) => invokeResendable(e, { idempotent: true }) });
      if ((error as { context?: { status?: number } } | null)?.context?.status === 401) {
        profileSessionExpired.current = true;
        setNeedsPortalSession(true);
        setProfileChecks(prev => ({ ...prev, [id]: { state: "session_required" } }));
        return { id, found: 0, failed: "Reopen Socialytics from your portal to resume profile discovery." };
      }
      if (error || data?.error || data?.write_errors?.length) throw new Error("The profile lookup did not finish.");
      const result = data?.results?.[0];
      const found = result?.detected?.length || 0;
      const state = result?.status || (found ? "found" : "not_found");
      const detail = result?.warnings?.join(" ");
      setProfileChecks(prev => ({ ...prev, [id]: { state, detail } }));
      return { id, found, failed: ["failed", "partial", "missing_website"].includes(state) ? detail || "The profile lookup did not complete." : undefined };
    } catch (e: any) {
      const detail = e?.message || "The request did not complete.";
      setProfileChecks(prev => ({ ...prev, [id]: { state: "failed", detail } }));
      return { id, found: 0, failed: detail };
    } finally { refreshAll(); }
  };

  // A bounded worker pool updates each row immediately. A completed empty
  // search is not blindly repeated; the user can retry all missing profiles.
  const detectForAll = async (comps: Array<{ id: string; name?: string }>, opts: { refresh?: boolean } = {}) => {
    setProfileChecks(prev => ({ ...prev, ...Object.fromEntries(comps.map(c => [c.id, { state: "queued" }])) }));
    setDetectProgress({ done: 0, total: comps.length });
    let next = 0, done = 0;
    const results: Array<{ id: string; found: number; failed?: string }> = [];
    await Promise.all(Array.from({ length: Math.min(4, comps.length) }, async () => {
      while (next < comps.length) {
        const comp = comps[next++];
        results.push(await detectProfile(comp.id, opts.refresh));
        setDetectProgress({ done: ++done, total: comps.length });
      }
    }));
    setDetectProgress(null);
    return { empty: results.filter(r => !r.found).map(r => r.id), failures: results.flatMap(r => r.failed ? [r.failed] : []) };
  };

  const addManual = useMutation({
    mutationFn: async () => {
      if (!manualName.trim()) return;
      setNotSaved(null);
      let setId = currentSet?.id;
      // Adding a competitor with no set yet creates a draft set to hold it.
      if (!setId) {
        const { data: newSet, error: setErr } = await sendQuietly(() => supabase
          .from("competitor_sets")
          .insert({ client_id: clientId! })
          .select("id")
          .single(), { again: writeResendable });
        if (setErr) throw setErr;
        setId = newSet.id;
      }
      const { data: comp, error } = await sendQuietly(() => supabase
        .from("competitors")
        .insert({
          set_id: setId,
          client_id: clientId!,
          name: manualName.trim(),
          website_url: manualUrl.trim() || null,
          source: "manual",
        })
        .select("id")
        .single(), { again: writeResendable });
      if (error) throw error;
      // Detect handles for the new row (best-effort).
      if (manualUrl.trim()) {
        refreshAll();
        await detectProfile(comp.id);
      }
    },
    onSuccess: () => {
      setManualName("");
      setManualUrl("");
      refreshAll();
    },
    // The name and website stay in the form.
    onError: () => { refreshAll(); setNotSaved("Not added yet."); },
  });

  /**
   * A handle typed by a person.
   *
   * The detector is good but not perfect, and a wrong or missing handle used
   * to be unfixable: the run sent whatever the scraper decided. These rows
   * are marked manual, and a re-detect leaves them alone.
   */
  const addHandle = useMutation({
    mutationFn: async ({ competitorId }: { competitorId: string }) => {
      const typed = readTypedHandle(newHandle, newHandlePlatform);
      if (!typed) return;
      const { platform, handle, fromUrl } = typed;
      setNotSaved(null);
      const { error } = await sendQuietly(() => supabase.from("competitor_handles").upsert(
        {
          competitor_id: competitorId,
          client_id: clientId!,
          platform,
          handle,
          profile_url: fromUrl?.profile_url || null,
          is_active: true,
          detection_confidence: 1,
          source: "manual",
        } as any,
        { onConflict: "competitor_id,platform" },
      ), { again: writeResendable });
      if (error) throw error;
    },
    onSuccess: () => {
      setNewHandle("");
      setAddingHandleFor(null);
      refreshAll();
      toast({ title: "Profile saved", description: "Automatic lookups leave it as it is." });
    },
    // What was typed stays in the field.
    onError: () => setNotSaved("That profile is not saved yet."),
  });

  const removeHandle = useMutation({
    // Marked rejected rather than deleted. A deleted row left no trace that a
    // person had judged the handle wrong, so the next handle refresh detected
    // it again and put it straight back; correcting a wrong handle only ever
    // lasted until the next refresh.
    mutationFn: async (handleId: string) => {
      const { error } = await sendQuietly(() => supabase
        .from("competitor_handles")
        .update({ is_active: false, source: "rejected" })
        .eq("id", handleId), { again: writeResendable });
      if (error) throw error;
    },
    onMutate: () => setNotSaved(null),
    // QA 6 Dec 2026 (button audit): a refused Remove profile said nothing.
    onError: () => setNotSaved("Not removed yet."),
    // Either way the list shows what the database has.
    onSettled: () => refreshAll(),
  });

  // QA 2 Dec 2026, K1-05: a competitor Socialytics has read leaves the three
  // and stays a candidate with its read history; one never read is deleted
  // (competitorEdit.ts removeFromSet). A refusal says so.
  const removeCompetitor = useMutation({
    onMutate: () => setNotSaved(null),
    mutationFn: async ({ id, keep }: { id: string; keep: boolean }) => {
      await removeFromSet(supabase, { setId: currentSet!.id, competitorId: id, keep });
      claimedRanks.current.delete(id);
    },
    onError: () => setNotSaved("Not removed yet."),
    onSettled: () => {
      refreshAll();
      queryClient.invalidateQueries({ queryKey: ["competitor-read-history"] });
    },
  });

  /**
   * Toggle selection. Selecting assigns the lowest free rank (1-3); at 3
   * already selected the click is refused. Deselecting frees its rank.
   */
  const toggleSelect = useMutation({
    mutationFn: async (row: CompetitorRow) => {
      if (row.is_selected) {
        claimedRanks.current.delete(row.id);
        const { error } = await sendQuietly(() => supabase
          .from("competitors")
          .update({ is_selected: false, selected_rank: null })
          .eq("id", row.id), { again: writeResendable });
        if (error) throw error;
      } else {
        const used = new Set<number | null>([
          ...selected.filter((s) => s.id !== row.id).map((s) => s.selected_rank),
          ...claimedRanks.current.values(),
        ]);
        const free = [1, 2, 3].find((r) => !used.has(r));
        // Select is not offered with three selected.
        if (!free) return;
        claimedRanks.current.set(row.id, free);
        const { error } = await sendQuietly(() => supabase
          .from("competitors")
          .update({ is_selected: true, selected_rank: free })
          .eq("id", row.id), { again: writeResendable });
        if (error) {
          claimedRanks.current.delete(row.id);
          throw error;
        }
      }
    },
    onMutate: () => setNotSaved(null),
    // QA 6 Dec 2026 (button audit): a refused Select or Unselect said nothing.
    onError: (_e, row) => setNotSaved(row.is_selected ? "Not unselected yet." : "Not selected yet."),
    onSettled: refreshAll,
  });

  const confirmSet = useMutation({
    onMutate: () => setNotSaved(null),
    mutationFn: async () => {
      // Confirming a draft twice confirms it once (it is guarded on 'draft').
      const { data, error } = await sendQuietly(() => supabase.functions.invoke("confirm-competitor-set", {
        body: { set_id: currentSet!.id },
      }), { again: (e) => invokeResendable(e, { idempotent: true }) });
      if (error || data?.error) throw new Error("not confirmed");
    },
    onSuccess: () => {
      track("competitor_set_confirmed", { client_id: clientId, entity_id: currentSet?.id, ok: true });
      toast({ title: "Competitors confirmed", description: "Their public profiles are read automatically." });
    },
    // QA 22 Nov 2026 (P20-2): a refusal re-enabled the button with nothing
    // else changing on screen; the page says the true state.
    onError: () => setNotSaved("These three are not confirmed yet."),
    // The page shows the set as the database has it: still a draft, or confirmed.
    onSettled: refreshAll,
  });

  const reopenSet = useMutation({
    mutationFn: async () => {
      const { error } = await sendQuietly(() => supabase
        .from("competitor_sets")
        .update({ status: "draft", confirmed_by: null, confirmed_at: null })
        .eq("id", currentSet!.id)
        // Never pull a set out from under a run that is going. The page's
        // idea of the status can be minutes old, and it has no realtime
        // subscription, so the guard belongs on the write.
        .neq("status", "analyzing")
        .select("id"), { again: writeResendable });
      if (error) throw error;
    },
    onMutate: () => setNotSaved(null),
    onError: () => setNotSaved("Not reopened yet."),
    onSettled: refreshAll,
  });

  useEffect(() => {
    if (!canRunAnalysis || !currentSet || !competitors || !handles || handlesLoading || handlesFailed || identifying || detecting) return;
    const due = competitors.filter(c => {
      if (attemptedProfiles.current.has(c.id)) return false;
      const savedHandles = handlesByCompetitor.get(c.id) || [];
      if (savedHandles.length && savedHandles.every(h => h.source === "manual" || h.source === "rivaliq")) return false;
      const check = c.profile_detection;
      if ((check?.discovery_version || 0) < 2 && c.website_url) return true;
      if ((handlesByCompetitor.get(c.id) || []).length) return false;
      if (!check) return true;
      const age = Date.now() - Date.parse(check.checked_at || "");
      if (check.status === "unverified") return Number.isFinite(age) && age > 24 * 60 * 60 * 1000;
      return check.status === "running" ? !Number.isFinite(age) || age > 120000
        : ["failed", "partial"].includes(check.status) && (!Number.isFinite(age) || age > 15 * 60 * 1000);
    });
    if (!due.length) return;
    setDetecting(true);
    void detectForAll(due).finally(() => setDetecting(false));
  }, [canRunAnalysis, currentSet?.id, competitors, handles, handlesLoading, handlesFailed, identifying, detecting]);

  const isUnverified = (c: CompetitorRow) => !c.is_selected &&
    (profileChecks[c.id]?.state || c.profile_detection?.status) === "unverified" &&
    !(handlesByCompetitor.get(c.id) || []).some(isReviewReadyHandle);
  const unverifiedCount = (competitors || []).filter(isUnverified).length;
  // Profiles read: from the confirmed set's reads once Socialytics reads them, otherwise none of the profiles found yet.
  const liveReads = (readProfiles.data ?? []).filter((r) => r.active !== false);
  const profilesRead = liveReads.length
    ? { read: liveReads.filter((r) => r.last_read_status === "done").length, total: liveReads.length }
    : { read: 0, total: (handles || []).filter((h) => h.is_active).length };

  if (!canRunAnalysis) return <Navigate to="/" replace />;

  // Three outcomes, not one. Gating purely on `!client` meant a client that
  // failed to load, and a client id that does not resolve, both sat on a
  // spinner that never resolved.
  if (clientLoading || setLoading) {
    return (
      <AppLayout title="Competitors" description="The three closest competitors, chosen automatically. Change them any time.">
        <Loading label="Loading" />
      </AppLayout>
    );
  }

  if (clientFailed || !client) {
    return (
      <AppLayout title="Competitors" description="The three closest competitors, chosen automatically. Change them any time.">
        {clientFailed
          ? <LoadRetry context="client" error={clientError} label="Loading the client" onRetry={() => refetchClient()} />
          : <EmptyState title="That client is not available" description="It may have been deleted, or your account may not have access to it." />}
      </AppLayout>
    );
  }

  // Not "no competitor set yet": that state offers to start a new draft,
  // and starting one on top of a set that merely failed to load duplicates it.
  if (setsFailed) {
    return (
      <AppLayout title={`Competitors: ${client.name}`} description="The three closest competitors, chosen automatically. Change them any time.">
        <LoadRetry context="competitor selection" error={setsError} onRetry={() => refetchSets()} />
      </AppLayout>
    );
  }

  return (
    <AppLayout title={`Competitors: ${client.name}`} description="The three closest competitors, chosen automatically. Change them any time.">
        {/* Where this client is in the four steps, before any control. */}
        <CompetitiveSteps
          current={selectionState.ready ? 1 : 0}
          steps={[
            { title: "Competitors", ...selectionState },
            // How many of the confirmed set's profiles are read.
            { title: "Profiles", ...profilesState },
            {
              title: "Analysis",
              // An analysis runs once the selection's profiles are read; until then the step links nowhere.
              ...analysisState,
              href: selectionState.ready && publicSet && profilesState.ready ? `/clients/${clientId}/competitive/run` : undefined,
              linkLabel: "Open the run page",
            },
            {
              title: "Results",
              headline: "Reports stay in history",
              ready: false,
              href: `/clients/${clientId}/competitive/reports`,
              linkLabel: "Report history",
            },
          ]}
        />

        {/* Step 1 as one panel: the step's heading, its state and its two
            actions on the left, the three chosen competitors and what to do
            with them on the right. It was a card holding only a heading and
            a few short lines, with the buttons at the far right of 1,400px of
            glass, and the chosen three in a second card below it. */}
        <Section
          layout="split"
          eyebrow="Step 1"
          title={<><Crosshair className="h-4 w-4 text-[#b9e045]" aria-hidden /> The three competitors</>}
          description={stateLine(selectionState)}
          meta={
            <>
              {/* The reads are their own fact: a confirmed selection is not a
                  read one, and neither says anything about a report. */}
              {viewingDraftBesideRun ? (
                <p>
                  Reports use the confirmed selection. This draft's profiles are read once it is confirmed.
                </p>
              ) : publicSet && profilesState.headline && (
                <p>
                  <span className="font-medium text-white">Profiles:</span> {stateLine(profilesState)}
                </p>
              )}
              {notSaved && <p role="status">{notSaved}</p>}
              {client.competitor_seed_notes ? (
                <p>
                  <span className="font-medium text-white">Account team notes fed to the AI:</span> {client.competitor_seed_notes}
                </p>
              ) : null}
            </>
          }
          action={
            <>
              <Button size="sm" onClick={() => setConfirmIdentify(true)} disabled={identifying || detecting}>
                {identifying ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                {currentSet ? "Re-identify (new draft)" : "Identify competitors"}
              </Button>
            </>
          }
        >
          {detecting && detectProgress && (
            <p role="status" className="t-secondary flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Finding profiles automatically · {detectProgress.done}/{detectProgress.total}
            </p>
          )}
          <p className="t-subhead flex items-center gap-2">
            <Trophy className="h-3.5 w-3.5 text-[#b9e045]" aria-hidden /> Top 3 for deep analysis
          </p>
          {/* Three slots, always: an open slot says so, so the row never
              leaves a hole and the rule (three, ranked) is visible. */}
          <ol className="grid gap-inner md:grid-cols-3">
            {[0, 1, 2].map((slot) => {
              const c = selected[slot];
              if (!c) {
                return (
                  <li key={`open-${slot}`} className="rounded-[12px] border border-dashed border-white/10 p-inner flex items-center gap-2 min-w-0">
                    <Badge variant="outline" className="shrink-0">#{slot + 1}</Badge>
                    <span className="t-secondary">{isDraft ? "Open slot" : "Not selected"}</span>
                  </li>
                );
              }
              const platforms = (handlesByCompetitor.get(c.id) || []).filter((h) => h.is_active);
              return (
                <li key={c.id} className="glass-inner is-selected p-inner space-y-3 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge className="shrink-0">#{c.selected_rank}</Badge>
                    <span className="t-h4 min-w-0 break-words" title={c.name}>{displayCompanyName(c.name)}</span>
                  </div>
                  {platforms.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {platforms.map((h) => (
                        <PlatformBadge key={h.id} platform={h.platform} size="sm" />
                      ))}
                    </div>
                  ) : (
                    <p className="t-label">No profiles yet</p>
                  )}
                </li>
              );
            })}
          </ol>
          {selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {isDraft && (
                <Button
                  onClick={() => confirmSet.mutate()}
                  // Three ranked competitors are the whole rule (the lifecycle's own); their profiles are read once confirmed.
                  disabled={selected.length !== 3 || confirmSet.isPending}
                  why={selected.length !== 3 ? "Select exactly three competitors first." : null}
                >
                  <ShieldCheck />
                  Confirm top 3 {selected.length !== 3 ? `(${selected.length}/3 selected)` : ""}
                </Button>
              )}
              {!isDraft && (
                <>
                  <Button
                    onClick={() => navigate(`/clients/${clientId}/competitive/run`)}
                    disabled={currentSet?.id !== runnableSet?.id}
                    why={currentSet?.id !== runnableSet?.id ? "Another selection is the one to run. Open it from the history." : null}
                  >
                    <Play /> Run deep analysis
                  </Button>
                  {/* Offered for every non-draft status, not just
                      'confirmed'. A run moves the set to 'analyzing' and
                      then 'complete' or 'failed', and while it sat in one
                      of those the whole page was read-only with no way
                      back: every edit control is gated on draft and this
                      was the only door. Two clients were already stranded
                      that way. */}
                  <Button variant="outline" onClick={() => reopenSet.mutate()} disabled={reopenSet.isPending || currentSet?.status === "analyzing"} why={currentSet?.status === "analyzing" ? "The analysis is running. Reopen once it is done." : null}>
                    Reopen for edits
                  </Button>
                </>
              )}
              {currentSet?.status === "analyzing" && (
                <p className="t-secondary">A report is running on this selection.</p>
              )}
            </div>
          )}
        </Section>

        {needsPortalSession && (
          <Card role="status">
            <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="t-secondary">Profile lookups continue once you are signed in again from the Moburst portal.</p>
              <Button asChild variant="outline" size="sm">
                <a href={portalUrl()}>Open Moburst portal</a>
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Candidate list */}
        {currentSet && (competitors?.length ?? 0) > 0 ? (
          <Section
            title="Candidates"
            meta={isDraft ? "First three selected are analyzed, in order" : "Locked until reopened"}
            action={unverifiedCount > 0 ? (
              <Button variant="outline" size="sm" onClick={() => setShowUnverified(v => !v)}>{showUnverified ? "Hide unverified suggestions" : "Show unverified suggestions"}</Button>
            ) : undefined}
          >
            <StatGrid min={180}>
              <StatCard label="Proposed" value={competitors!.length} />
              <StatCard label={isDraft ? "Selected" : "Confirmed"} value={selected.length} sub="of 3" accent={!isDraft && selected.length > 0} />
              <StatCard label="Profiles read" value={profilesRead.read} sub={`of ${profilesRead.total}`} />
            </StatGrid>
            {unverifiedCount > 0 && (
              <p className="t-label">{countOf(unverifiedCount, "suggestion")} {unverifiedCount === 1 ? "is" : "are"} unverified and left out of the selection.</p>
            )}
            <div className="grid gap-inner md:grid-cols-2 2xl:grid-cols-3">
              {competitors!.filter(c => showUnverified || !isUnverified(c)).map((c) => {
                const profileCheck = profileChecks[c.id] || (c.profile_detection ? { state: c.profile_detection.status === "running" ? (liveProfileCheck(c) ? "searching" : "stalled") : c.profile_detection.status, detail: c.profile_detection.detail } : undefined);
                const compHandles = (handlesByCompetitor.get(c.id) || []).filter((h) => h.is_active);
                return (
                  <div
                    key={c.id}
                    className={cn("glass-inner p-inner flex min-w-0 flex-col", c.is_selected && "is-selected")}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        {c.website_url ? <Favicon url={c.website_url} className="mt-0.5 h-8 w-8 p-1" /> : <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-white/10 t-label !text-white" aria-hidden>{displayCompanyName(c.name).slice(0, 2).toUpperCase()}</span>}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="t-h4" title={c.name}>{displayCompanyName(c.name)}</span>
                            {c.source === "manual" && <Badge variant="outline">Added by hand</Badge>}
                            {isUnverified(c) ? <Badge variant="outline">Unverified suggestion</Badge> : typeof c.similarity_score === "number" && (
                              <Badge variant="secondary">{Math.round(c.similarity_score * 100)}% match</Badge>
                            )}
                          </div>
                          {c.website_url && (
                            <a
                              href={c.website_url}
                              target="_blank"
                              rel="noreferrer"
                              className="t-label hover:text-white underline-offset-2 hover:underline inline-flex items-center min-h-[24px]"
                            >
                              {c.website_url.replace(/^https?:\/\/(www\.)?/, "")}
                            </a>
                          )}
                        </div>
                      </div>
                      {isDraft && (
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant={c.is_selected ? "default" : "outline"}
                            onClick={() => toggleSelect.mutate(c)}
                            disabled={toggleSelect.isPending || (!c.is_selected && (selected.length >= 3 || (profileCheck?.state === "unverified" && !compHandles.some(isReviewReadyHandle))))}
                            why={!c.is_selected && selected.length >= 3 ? "Three are already selected. Unselect one first." : !c.is_selected && profileCheck?.state === "unverified" && !compHandles.some(isReviewReadyHandle) ? "Add a profile that can be read first." : null}
                          >
                            {c.is_selected ? `#${c.selected_rank}` : "Select"}
                          </Button>
                          {/* Outside the three, Remove is offered once the read history is known, and only for one never read: a read one has nothing to take out. */}
                          {(c.is_selected || (readIds && !readIds.includes(c.id))) && (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              className="text-[#b1b7c1] hover:text-destructive"
                              aria-label={`Remove ${displayCompanyName(c.name)}`}
                              onClick={() => setRemoving({ id: c.id, name: displayCompanyName(c.name), keep: keptOnRemove(c.id) })}
                            >
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                    {c.rationale && (
                      <p className="t-body mt-2 max-w-[66ch]">{c.rationale}</p>
                    )}
                    <div className="flex flex-wrap gap-2 mt-3">
                      {compHandles.map((h) => (
                        <div key={h.id} className="glass-inner flex min-w-0 max-w-full items-center gap-2 pl-2 pr-1 py-0.5">
                          <a href={h.profile_url || undefined} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2 py-1" title={`${prettyPlatformName(h.platform)}: ${profileName(h, c.name)}`}>
                            <PlatformBadge platform={h.platform} size="sm" />
                            <span className="min-w-0 flex flex-col">
                              <span className="break-words t-label !text-white">{profileName(h, c.name)}</span>
                              {readStatusOf(c.id, h.platform, h.handle) && <span className="t-label">{readStatusOf(c.id, h.platform, h.handle)}</span>}
                            </span>
                          </a>
                          {isDraft && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Remove the ${prettyPlatformName(h.platform)} profile ${profileName(h, c.name)}`}
                              title={`Remove ${profileName(h, c.name)}`}
                              onClick={() => setRemovingHandle(h)}
                              className="shrink-0 border-0 bg-transparent text-[#b1b7c1] hover:text-destructive"
                            >
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      ))}
                      {compHandles.length === 0 && (
                        <span className="t-label inline-flex items-center gap-1.5">
                          {profileCheck?.state === "searching" || handlesLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
                          {handlesFailed ? "Saved profiles not read yet" :
                            handlesLoading ? "Loading saved profiles…" :
                            profileCheck?.state === "session_required" ? "Waiting for portal sign-in" :
                            profileCheck?.state === "queued" ? "Profile search queued" :
                            profileCheck?.state === "searching" ? "Searching company pages…" :
                            ["stalled", "failed", "partial"].includes(profileCheck?.state || "") ? "Profiles are looked up again later" :
                            profileCheck?.state === "unverified" ? "Company is unverified" :
                            profileCheck?.state === "missing_website" ? "No website on file for this company" :
                            profileCheck?.state === "not_found" ? "No profiles found on checked pages" : "Profile lookup will start automatically"}
                        </span>
                      )}
                      {isDraft && (
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          onClick={() => setAddingHandleFor(addingHandleFor === c.id ? null : c.id)}
                          className="justify-start px-0 h-auto min-h-[24px] t-label"
                        >
                          <Plus /> Add profile
                        </Button>
                      )}
                    </div>
                    {addingHandleFor === c.id && isDraft && (
                      <div className="flex items-center gap-2 mt-3 flex-wrap">
                        <select
                          aria-label="Platform"
                          value={newHandlePlatform}
                          onChange={(e) => setNewHandlePlatform(e.target.value)}
                          className="input-glass rounded-xl h-9 px-3 t-label !text-white"
                        >
                          {["instagram", "facebook", "tiktok", "linkedin", "youtube", "x"].map((p) => (
                            <option key={p} value={p}>{prettyPlatformName(p)}</option>
                          ))}
                        </select>
                        <Input
                          aria-label="Handle"
                          value={newHandle}
                          onChange={(e) => setNewHandle(e.target.value)}
                          placeholder="handle, or paste the profile URL"
                          className="h-9 w-full sm:w-64"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addHandle.mutate({ competitorId: c.id });
                            }
                          }}
                        />
                        <Button size="sm" onClick={() => addHandle.mutate({ competitorId: c.id })} disabled={addHandle.isPending || !readTypedHandle(newHandle, newHandlePlatform)} why={!readTypedHandle(newHandle, newHandlePlatform) ? "Type the profile's @handle or link first." : null}>
                          Save profile
                        </Button>
                        {newHandle.trim() && !readTypedHandle(newHandle, newHandlePlatform) && (
                          <p className="t-secondary w-full">That address is a post or a page, not a profile.</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Section>
        ) : competitorsFailed ? (
          <LoadRetry context="competitors" error={competitorsError} onRetry={() => refetchCompetitors()} />
        ) : currentSet && competitorsLoading ? (
          // A set exists and its competitors are still arriving. Saying "no
          // competitor set yet" here told people to start over on a set that
          // was about to appear.
          <Loading label="Loading competitors" />
        ) : (
          !identifying && (
            <EmptyState
              icon={Crosshair}
              title="No competitors yet"
              description="They are chosen automatically from the client's website."
            />
          )
        )}

        {/* Manual add */}
        {(isDraft || !currentSet) && (
          <Section
            layout="split"
            eyebrow="Add"
            title="A competitor by hand"
            description="For a company the proposals missed. Its website is used to find its social profiles."
          >
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="manual-competitor-name">Name</Label>
                <Input id="manual-competitor-name" value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Competitor name" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="manual-competitor-url">Website (optional)</Label>
                <Input id="manual-competitor-url" value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} placeholder="https://…" />
              </div>
              <Button
                onClick={() => addManual.mutate()}
                disabled={!manualName.trim() || addManual.isPending}
                why={!manualName.trim() ? "Type the competitor's name first." : null}
              >
                {addManual.isPending ? <Loader2 className="animate-spin" /> : <Plus />}
                Add
              </Button>
            </div>
          </Section>
        )}
      <ConfirmDialog
        open={confirmIdentify}
        onOpenChange={setConfirmIdentify}
        title={currentSet ? "Propose a new set of competitors?" : "Propose competitors?"}
        description={
          <>
            <p>
              This asks the AI to propose 8 to 12 likely competitors for {client.name} from the client profile, checks each
              website, then searches those websites for social profiles. Each run uses AI and web lookups.
            </p>
            {currentSet && <p>The proposals go into a new draft. The confirmed selection, its profile reads and past reports stay as they are.</p>}
          </>
        }
        confirmLabel="Propose competitors"
        destructive={false}
        onConfirm={() => {
          setConfirmIdentify(false);
          void identify();
        }}
      />
      <ConfirmDialog
        open={!!removingHandle}
        onOpenChange={open => !open && setRemovingHandle(null)}
        title={removingHandle ? `Remove this ${prettyPlatformName(removingHandle.platform)} profile?` : "Remove this profile?"}
        description={<p>This profile will stop being used for this competitor. Automatic detection will not add it back.</p>}
        confirmLabel="Remove profile"
        onConfirm={() => { if (removingHandle) removeHandle.mutate(removingHandle.id); setRemovingHandle(null); }}
      />
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.name ?? "this competitor"}?`}
        description={removing?.keep
          ? <p>It is taken out of the three and stays in this set as a candidate you can select again. The profiles and posts already read for it are kept.</p>
          : <p>It is deleted from this set, with the social profiles found for it. Socialytics has not read it yet. Reports already run keep it.</p>}
        confirmLabel={removing?.keep ? "Take out of the three" : "Remove competitor"}
        onConfirm={() => {
          if (removing) removeCompetitor.mutate({ id: removing.id, keep: removing.keep });
          setRemoving(null);
        }}
      />
    </AppLayout>
  );
}
