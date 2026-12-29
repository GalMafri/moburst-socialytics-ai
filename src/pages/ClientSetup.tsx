// A client's setup page: a view of what the client lifecycle produced, with
// edit controls (self-serve design, section 1, 19 Oct 2026). The server reads
// the website (brand, logo, location, timezone, language), drafts the brief
// and derives pillars and keywords, matches the Sprout accounts, picks the
// competitors, connects tracking and works out the design settings, all on
// its own. This page shows where each value came from and lets a person
// change any of it. A save sends only the fields the person changed
// (src/lib/clientSetupForm.ts), and Socialytics never overwrites those.
// Nothing here starts paid work on opening, and nothing tells anyone to set
// something up.

import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoadRetry } from "@/components/ui/load-error";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CheckCircle2, Loader2, Play, Plus, RefreshCw, Save, X, CalendarClock, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SetupSection } from "@/components/onboarding/SetupSection";
import { InfoTip, StatusPill } from "@/components/ui/hint";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loading } from "@/components/ui/loading";
import { PlatformIcon } from "@/lib/platform-config";
import { ParkedAccounts } from "@/components/onboarding/ParkedAccounts";
import { parkedAccounts, type ParkedAccount } from "@/lib/parkedAccounts";
import { useStrategyOnlyClients } from "@/lib/strategyOnly";
import { clientOriginLine, countryNames, declinedBrandLine, formatDate, languageNames, locationOrigin, onboardingFacts, platformName, scheduleAwaitsTracking, scheduleLines, timeZoneName, type OnboardingStep } from "@/lib/display";
import { changedColumns, EMPTY_FORM, formFromClient, keywordPhrases, existingClient, rebaseForm, setByOf, websiteProblem, type SetupForm } from "@/lib/clientSetupForm";
import { invokeResendable, sendQuietly, writeResendable } from "@/lib/quietSend";
import { untilRead } from "@/lib/untilRead";
import { useLifecycleStep } from "@/hooks/useLifecycleStep";
import { type ResolvedRhythmLine, type RhythmSourcesSummary } from "@/lib/postingRhythm";
import { newestReadyReport } from "../../supabase/functions/_shared/competitive/reportEvidence";
import { PostingRhythmField } from "@/components/onboarding/PostingRhythmField";
import { StrategyDocUpload } from "@/components/onboarding/StrategyDocUpload";
import { BrandBookUpload } from "@/components/onboarding/BrandBookUpload";
import { DesignReferencesUpload } from "@/components/onboarding/DesignReferencesUpload";
import { AutomaticBrandReferences } from "@/components/onboarding/AutomaticBrandReferences";
import { PostsLookback } from "@/components/onboarding/PostsLookback";
import { SharePostsSwitch } from "@/components/onboarding/SharePostsSwitch";
import { LogoFileField } from "@/components/onboarding/LogoFileField";
import { DesignSynthesisCard } from "@/components/onboarding/DesignSynthesisCard";
import { DesignSettingsCard } from "@/components/onboarding/DesignSettingsCard";
import { LearnedDesignPreferences } from "@/components/onboarding/LearnedDesignPreferences";
import { TrendsWeTrack } from "@/components/clients/TrendsWeTrack";
import { ClientOrigin } from "@/components/clients/ClientOrigin";
import { ClientNotes } from "@/components/onboarding/ClientNotes";
import { ClaudeProject } from "@/components/onboarding/ClaudeProject";
import { PublicProfiles } from "@/components/clients/PublicProfiles";
import { CompetitorEditor } from "@/components/clients/CompetitorEditor";
import { ThoughtLeadershipSwitch } from "@/components/thought-leadership/ThoughtLeadershipSwitch";

const PLATFORMS = ["Instagram", "TikTok", "Facebook", "LinkedIn", "Twitter/X", "YouTube"];

const GEOS = [
  { value: "US", label: "United States" },
  { value: "UK", label: "United Kingdom" },
  { value: "EU", label: "Europe" },
  { value: "LATAM", label: "Latin America" },
  { value: "APAC", label: "Asia-Pacific" },
  { value: "MENA", label: "Middle East & North Africa" },
  { value: "IL", label: "Israel" },
  { value: "DE", label: "Germany" },
  { value: "FR", label: "France" },
  { value: "BR", label: "Brazil" },
  { value: "JP", label: "Japan" },
  { value: "KR", label: "South Korea" },
  { value: "Global", label: "Global (all regions)" },
];

const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "es", label: "Spanish (Español)" },
  { value: "fr", label: "French (Français)" },
  { value: "de", label: "German (Deutsch)" },
  { value: "pt", label: "Portuguese (Português)" },
  { value: "ja", label: "Japanese (日本語)" },
  { value: "ko", label: "Korean (한국어)" },
  { value: "ar", label: "Arabic (العربية)" },
  { value: "zh", label: "Chinese (中文)" },
  { value: "he", label: "Hebrew (עברית)" },
  { value: "it", label: "Italian (Italiano)" },
  { value: "ru", label: "Russian (Русский)" },
  { value: "hi", label: "Hindi (हिन्दी)" },
  { value: "th", label: "Thai (ไทย)" },
];

const TIME_ZONES = [
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Paris",
  "Europe/Berlin", "Asia/Jerusalem", "Asia/Tokyo", "Asia/Seoul", "Asia/Shanghai", "America/Sao_Paulo", "Asia/Dubai",
  "Australia/Sydney", "Pacific/Auckland", "UTC",
];

const BRAND_VOICE_PRESETS = [
  "Professional / Corporate",
  "Conversational / Friendly",
  "Bold / Punchy",
  "Authoritative / Expert",
  "Playful / Casual",
];

/** How a learned writing preference's type reads to people (brand_voice_learnings.pattern_type). */
const PATTERN_LABELS: Record<string, string> = {
  tone: "Tone", length: "Length", emoji_usage: "Emoji", cta_style: "Calls to action", hashtag_preference: "Hashtags",
  vocabulary: "Wording", structure: "Structure", topics: "Topics", format: "Format", other: "Other",
};

const PILLAR_SOURCES: Record<string, string> = {
  strategy_doc: "the strategy document",
  social_posts: "the client's own posts",
  brief: "the brief",
  site: "the website",
  linkedin_page: "the client's LinkedIn page",
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
interface SproutProfile { id: string | number; name?: string; native_name?: string; network_type?: string; network_display?: string; native_link?: string; missing?: boolean; declined?: { brand?: string; declined_at?: string } | null; held_by?: { client_id: string; client_name: string } | null }

/** Where a value came from, in an info icon beside its label; nothing when nobody set it yet. `about` names the icon ("About the time zone"). */
function Origin({ about, children }: { about: string; children: React.ReactNode }) {
  if (!children) return null;
  return <InfoTip text={children} label={`About ${about}`} />;
}

/** A field's label with its badges and info icon on the same line. */
function FieldHead({ htmlFor, label, children }: { htmlFor?: string; label: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

/** A quiet "Refresh" for one lifecycle step, with a plain line while it runs. */
function StepRefresh({ step, working }: { step: ReturnType<typeof useLifecycleStep>; working: string }) {
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <Button type="button" variant="outline" size="sm" onClick={() => void step.refresh()} disabled={step.running} className="shrink-0">
        {step.running ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-1" />}
        Refresh
      </Button>
      {step.running && <span role="status" className="t-secondary">{working}</span>}
      {step.notStarted && !step.running && <NotYet>Not started yet.</NotYet>}
    </div>
  );
}

export default function ClientSetup() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const setupTab = searchParams.get("tab") || "info";
  const navigate = useNavigate();
  const { canManageClients, isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const isNew = id === "new";
  const clientId = !isNew ? id : undefined;

  const [form, setForm] = useState<SetupForm>(EMPTY_FORM);
  /** The form's values as the database had them when they were loaded: what a save is compared with. */
  const loaded = useRef<SetupForm | null>(null);
  const [selectedProfiles, setSelectedProfiles] = useState<SproutProfile[] | null>(null);
  const [newKeyword, setNewKeyword] = useState("");
  const [newPillarName, setNewPillarName] = useState("");
  const [savedVersion, setSavedVersion] = useState(0);
  // What is not saved yet after a Save that did not get through: everything,
  // or only the Sprout accounts when the client's details were written first
  // (QA 22 Nov 2026: a partial save was told as nothing saved).
  const [notSaved, setNotSaved] = useState<"all" | "accounts" | null>(null);
  // QA 2 Dec 2026, F1-10: the database's reason when it refused an account another client uses (it names that client).
  const [accountsRefused, setAccountsRefused] = useState<string | null>(null);
  // QA 2 Dec 2026, F1-02: a new client the database refused because its brand
  // is already a client (clients_one_per_brand). The refusal would only come
  // again, so Save stays off for that name and website, and the page says
  // which client it is instead of "not saved yet".
  const [refused, setRefused] = useState<{ name: string; website_url: string; message: string } | null>(null);
  // A new client's id, made once for the life of the form: a second Save
  // after a reply that never came sends the same insert, never a second client
  // (QA 22 Nov 2026).
  const newClientId = useRef<string | null>(null);
  const [notRelearned, setNotRelearned] = useState(false);
  const [voiceRemoving, setVoiceRemoving] = useState<string | null>(null);
  // QA 2 Dec 2026, F1-11: the page a button would open while edits are not saved yet, held until the person says to leave.
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [voiceNotRemoved, setVoiceNotRemoved] = useState<string | null>(null);
  const relearnOwed = useRef(false);

  const { data: client, refetch: refetchClient, isLoading: clientLoading, isError: clientFailed, error: clientError } = useQuery({
    queryKey: ["client", id],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      return data as Row | null;
    },
    enabled: !!clientId,
  });

  // The other active clients, so a brand already set up is not made a second time (Parure and Parure La Plee, Nov 2026).
  // QA 2 Dec 2026, F1-01: demo clients are left out, as the database rule leaves them out (admins can read them).
  const { data: otherClients } = useQuery({
    queryKey: ["clients-for-duplicates"],
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id, name, website_url").is("archived_at", null).is("demo_job_id", null);
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as Array<{ id: string; name: string | null; website_url: string | null }>;
    },
    staleTime: 60_000,
  });

  // The lifecycle steps this page offers to run again. When one finishes, the page reads what it wrote.
  const brandStep = useLifecycleStep(clientId, "brand_read", { onDone: () => void refetchClient() });
  const briefStep = useLifecycleStep(clientId, "brief_pillars", { onDone: () => void refetchClient() });

  const { data: assignedProfiles } = useQuery({
    queryKey: ["sprout-profiles", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("sprout_profiles").select("*").eq("client_id", clientId!).neq("is_active", false);
      if (error) throw error;
      return data as Row[];
    },
    enabled: !!clientId,
  });

  // Accounts Socialytics set aside because the client held two on one network: shown as "Not used", with why, and a way to add one back.
  const { data: parkedProfiles } = useQuery({
    queryKey: ["sprout-profiles", clientId, "not-used"],
    queryFn: async () => {
      const { data, error } = await supabase.from("sprout_profiles").select("*").eq("client_id", clientId!).eq("is_active", false);
      if (error) throw error;
      return parkedAccounts(data);
    },
    enabled: !!clientId,
  });

  const { data: voiceLearnings } = useQuery({
    queryKey: ["brand-voice-learnings", id],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.from("brand_voice_learnings" as never) as any)
        .select("*").eq("client_id", id).eq("status", "active")
        .order("times_confirmed", { ascending: false }).order("last_confirmed_at", { ascending: false });
      if (error) throw error;
      return (data || []) as Row[];
    },
    enabled: !!clientId,
  });

  // What Socialytics read from the client's website search and social profiles: the facts this page states (display.ts onboardingFacts).
  const { data: onboardingSteps } = useQuery({
    queryKey: ["onboarding-steps", clientId],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.from as any)("client_lifecycle_steps").select("step, status, done_at, result")
        .eq("client_id", clientId).in("step", ["website", "social_read", "brief_pillars", "competitors", "tracking"]);
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as OnboardingStep[];
    },
    enabled: !!clientId,
  });

  // The rhythm the latest week's plan worked out, per platform, and where it came from.
  const { data: planRhythm } = useQuery({
    queryKey: ["plan-rhythm", id],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase.from("calendar_plans" as never) as any)
        .select("rhythm").eq("client_id", id).eq("status", "ready").not("rhythm", "is", null)
        .order("ready_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
      const rhythm = data?.rhythm as { learned?: ResolvedRhythmLine[]; sources?: RhythmSourcesSummary } | null | undefined;
      return rhythm?.learned ? { resolved: rhythm.learned, sources: rhythm.sources ?? null } : null;
    },
    enabled: !!clientId,
  });

  // The client row as loaded. A row that changes under an open form (the
  // lifecycle wrote something) updates every field the person has not
  // touched, and keeps every field they changed.
  useEffect(() => {
    if (!client) return;
    const next = formFromClient(client);
    const before = loaded.current;
    setForm((f) => (before ? rebaseForm(f, before, next) : next));
    loaded.current = next;
  }, [client]);

  // The Sprout accounts as assigned in the database, the baseline for a save.
  const assignedIds = new Set((assignedProfiles ?? []).map((p) => String(p.sprout_profile_id)));
  const profilesChanged = selectedProfiles !== null && (selectedProfiles.length !== assignedIds.size || selectedProfiles.some((p) => !assignedIds.has(String(p.id))));
  const fieldsChanged = Object.keys(isNew ? changedColumns(EMPTY_FORM, form) : loaded.current ? changedColumns(loaded.current, form) : {}).length > 0;
  const dirty = fieldsChanged || profilesChanged;
  // The competitor editor and the design settings keep their own Save; edits there are unsaved too.
  const [competitorsDirty, setCompetitorsDirty] = useState(false);
  const [designsDirty, setDesignsDirty] = useState(false);
  const unsavedElsewhere = competitorsDirty || designsDirty;
  const anyUnsaved = dirty || unsavedElsewhere;
  // Closing or reloading the tab drops the same edits.
  useEffect(() => {
    if (!anyUnsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [anyUnsaved]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      setNotSaved(null);
      setAccountsRefused(null);
      setRefused(null);
      // QA 22 Nov 2026: what this save sends, read once. The form can change
      // while the save is on its way; those later edits are not part of it
      // and must stay in the form, unsaved, after it lands.
      const sent = form;
      const sentProfiles = selectedProfiles;
      const changes = isNew ? changedColumns(EMPTY_FORM, sent) : changedColumns(loaded.current ?? sent, sent);
      let savedId = id!;
      if (isNew) {
        // clients.created_by references auth.users(id): the Supabase session's id.
        const { data: { user: supabaseUser } } = await supabase.auth.getUser();
        // The id is made once for this form, so sending the insert again can never make a second client.
        savedId = newClientId.current ??= crypto.randomUUID();
        const { error } = await sendQuietly(() => supabase.from("clients").insert({ id: savedId, ...changes, created_by: supabaseUser?.id ?? null } as never), { again: writeResendable });
        // The client's own id taken: an earlier try of this same insert landed.
        const landed = (error as { code?: string; message?: string } | null)?.code === "23505" && /clients_pkey/.test(String((error as { message?: string }).message));
        // The brand is already a client: the one-per-brand rule refused it.
        if (error && !landed && (error as { code?: string }).code === "23505") {
          throw Object.assign(new Error(String((error as { message?: string }).message ?? "")), { part: "duplicate", sent });
        }
        if (error && !landed) throw error;
      } else if (Object.keys(changes).length) {
        const { error } = await sendQuietly(() => supabase.from("clients").update(changes as never).eq("id", savedId), { again: writeResendable });
        if (error) throw error;
      }
      // The client's details are saved from here on, whatever happens to the accounts.
      if (!isNew) {
        loaded.current = sent;
        void queryClient.invalidateQueries({ queryKey: ["client", id] });
      }

      // Sprout accounts: only what the person added or removed. A removal is
      // recorded (sprout_profile_removals) so the matcher never adds it back.
      if (!isNew && sentProfiles && profilesChanged) {
        const chosen = new Set(sentProfiles.map((p) => String(p.id)));
        const added = sentProfiles.filter((p) => !assignedIds.has(String(p.id))).map((p) => ({
          client_id: savedId, sprout_profile_id: Number(p.id), profile_name: p.name, native_name: p.native_name,
          network_type: p.network_type, native_link: p.native_link, is_active: true,
        }));
        const removed = [...assignedIds].filter((pid) => !chosen.has(pid)).map(Number).filter(Number.isFinite);
        if (added.length) {
          const { error } = await sendQuietly(() => supabase.from("sprout_profiles").upsert(added as never, { onConflict: "client_id,sprout_profile_id" }), { again: writeResendable });
          if (error) throw Object.assign(new Error("The Sprout accounts are not saved yet."), { part: "accounts", cause: error });
        }
        if (removed.length) {
          const { error } = await sendQuietly(() => supabase.from("sprout_profiles").delete().eq("client_id", savedId).in("sprout_profile_id", removed), { again: writeResendable });
          if (error) throw Object.assign(new Error("The Sprout accounts are not saved yet."), { part: "accounts", cause: error });
        }
      }

      // References and the brand book are what the design language is learned
      // from: a person changing them asks the lifecycle to learn it again.
      if (!isNew && ("design_references" in changes || "brand_book_file_path" in changes || relearnOwed.current)) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error } = await sendQuietly(() => (supabase.rpc as any)("lifecycle_request", { p_client: savedId, p_step: "design_refs" }), { again: writeResendable });
        // QA 22 Nov 2026: the answer was dropped, so a request that never got
        // through still read "Saved" and the style stayed learned from the old
        // references. The references are saved; the line under the title says
        // the style is not set to be learned again yet, and the next save asks.
        if (error) console.warn("[client setup] design style not asked to be learned again yet", error);
        relearnOwed.current = !!error;
        return { id: savedId, sent, sentProfiles, relearnAsked: !error };
      }
      return { id: savedId, sent, sentProfiles, relearnAsked: true };
    },
    onSuccess: (data) => {
      // The form as it was sent is what the database now holds; edits made
      // while the save was on its way stay in the form as unsaved changes.
      loaded.current = data.sent;
      setSelectedProfiles((now) => (now === data.sentProfiles ? null : now));
      setNotRelearned(!data.relearnAsked);
      setSavedVersion((v) => v + 1);
      void queryClient.invalidateQueries({ queryKey: ["clients"] });
      // QA 2 Dec 2026, F1-02: the duplicate check knows the client just saved, so the same brand typed again is caught.
      void queryClient.invalidateQueries({ queryKey: ["clients-for-duplicates"] });
      void queryClient.invalidateQueries({ queryKey: ["client", isNew ? data.id : id] });
      void queryClient.invalidateQueries({ queryKey: ["sprout-profiles"] });
      // An account added or removed can open or close the client's analytics, reports and sending to Sprout (src/lib/strategyOnly.ts).
      void queryClient.invalidateQueries({ queryKey: ["strategy-only-clients"] });
      toast.success("Saved");
      if (isNew) navigate(`/clients/${data.id}/setup`, { replace: true });
    },
    // The person's changes stay in the form.
    onError: (err) => {
      const e = err as { part?: string; message?: string; sent?: SetupForm };
      if (e?.part === "duplicate" && e.sent) {
        setRefused({ name: e.sent.name, website_url: e.sent.website_url, message: String(e.message ?? "") });
        // The list may not have had that client yet: read it again so the page names it, with its link.
        void queryClient.invalidateQueries({ queryKey: ["clients-for-duplicates"] });
        return;
      }
      console.warn("[client setup] not saved yet", err);
      setNotSaved(e?.part === "accounts" ? "accounts" : "all");
      // One Sprout account belongs to one client: a refusal says which client uses the account, in the database's words.
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      setAccountsRefused(e?.part === "accounts" && cause?.code === "23505" && cause.message ? cause.message : null);
    },
  });

  // QA 2 Dec 2026, F1-08: removing a learned writing preference is busy while
  // it is resent quietly, and one that did not get through says it is not
  // removed yet, as the design preferences beside it do.
  const removeVoiceLearning = async (learningId: string) => {
    setVoiceRemoving(learningId);
    setVoiceNotRemoved(null);
    const { error } = await sendQuietly(() => supabase.from("brand_voice_learnings").delete().eq("id", learningId), { again: writeResendable });
    setVoiceRemoving(null);
    if (error) {
      console.warn("[client setup] writing preference not removed yet", error);
      setVoiceNotRemoved(learningId);
    }
    // The list shows what the database has.
    void queryClient.invalidateQueries({ queryKey: ["brand-voice-learnings", id] });
  };

  // This page's buttons that open another page ask first when edits are not saved yet: leaving drops them.
  const leave = (path: string) => (anyUnsaved ? setLeaveTo(path) : navigate(path));

  const set = <K extends keyof SetupForm>(key: K, value: SetupForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const toggleIn = (key: "primary_platforms" | "geo" | "language", value: string) =>
    setForm((f) => ({ ...f, [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value] }));

  const addKeyword = () => {
    const phrases = keywordPhrases(newKeyword, form.social_keywords);
    if (phrases.length) set("social_keywords", [...form.social_keywords, ...phrases]);
    setNewKeyword("");
  };

  const addPillar = () => {
    const name = newPillarName.trim();
    if (name && !form.content_pillars.some((p) => p.name === name)) set("content_pillars", [...form.content_pillars, { name, description: "" }]);
    setNewPillarName("");
  };

  if (!canManageClients) return <Navigate to="/" replace />;

  const fs = client?.field_sources;
  const by = (field: string) => setByOf(fs, field);
  // QA 22 Nov 2026: a client whose row did not load showed as a blank form
  // whose Save never turned on (nothing loaded to compare with). Until the
  // row is read the page says so, and a read that did not answer offers to
  // try again. A row already read stays on screen when a later read does not
  // answer: the form, and what the person typed, are kept.
  if (clientId && !client && (clientFailed || clientLoading)) {
    return (
      <AppLayout title="Client setup">
        {clientFailed
          ? <LoadRetry context="client setup" error={clientError} onRetry={() => void refetchClient()} />
          : <Loading label="Loading the client" />}
      </AppLayout>
    );
  }

  const location = (client?.location ?? null) as { source?: string | null; via?: string | null; locality?: string | null } | null;
  const facts = onboardingFacts(client, onboardingSteps);
  const siteProblem = websiteProblem(form.website_url);
  const sameClient = existingClient(form, otherClients ?? [], clientId, isNew ? null : loaded.current);
  const refusedNow = refused && refused.name === form.name && refused.website_url === form.website_url ? refused : null;
  const brandReadOn = formatDate(brandStep.row?.done_at);
  const pillarsOn = formatDate(client?.pillars_derived_at);
  const zones = form.timezone && !TIME_ZONES.includes(form.timezone) ? [form.timezone, ...TIME_ZONES] : TIME_ZONES;
  const geoOptions = [...GEOS, ...form.geo.filter((g) => !GEOS.some((o) => o.value === g)).map((g) => ({ value: g, label: countryNames(g) }))];
  const languageOptions = [...LANGUAGES, ...form.language.filter((l) => !LANGUAGES.some((o) => o.value === l)).map((l) => ({ value: l, label: languageNames(l) }))];

  return (
    <AppLayout
      title={isNew ? "New client" : `${form.name || "Client"} setup`}
      description={isNew
        ? "A name and a website are all you need."
        : "Details, profiles, brand, competitors and schedules."}
      meta={notSaved || refusedNow || notRelearned || clientOriginLine(client?.origin) ? (
        <>
          {/* A client the weekly Sprout onboarding added says so under its name. */}
          <ClientOrigin origin={client?.origin} />
          {notSaved === "all" && <p role="status" className="t-label">Your changes are kept here and are not saved yet.</p>}
          {refusedNow && (
            <p role="status" className="t-label">
              {sameClient
                ? <>Not saved. {sameClient.name} is already a client.{" "}<Link to={`/clients/${sameClient.id}/setup`} className="underline underline-offset-2">Open {sameClient.name}</Link></>
                : <>Not saved. {refusedNow.message || "This brand is already a client."}</>}
            </p>
          )}
          {notSaved === "accounts" && <p role="status" className="t-label">The client details are saved.{accountsRefused ? ` ${accountsRefused}` : ""} The Sprout account changes are kept here and are not saved yet.</p>}
          {notRelearned && !notSaved && <p role="status" className="t-label">Saved. The design style is not set to be learned again from the new references yet.</p>}
        </>
      ) : undefined}
      actions={
        <>
          {!isNew && (
            <Button onClick={() => leave(`/clients/${id}/analyze`)}>
              <Play /> Run monthly report
            </Button>
          )}
          <Button variant="outline" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || !form.name.trim() || !!siteProblem || !!sameClient || !!refusedNow || (!isNew && !dirty)}
            why={!form.name.trim() ? "Add the client's name first." : siteProblem ? "Fix the website address first." : sameClient ? "A client with this name or website already exists." : refusedNow ? "This name and website were just refused. Change one of them first." : (!isNew && !dirty) ? (unsavedElsewhere ? "The competitors and design settings have their own Save." : "Nothing has changed yet.") : null}>
            {saveMutation.isPending ? <Loader2 className="animate-spin" /> : <Save />}
            Save
          </Button>
        </>
      }
    >

        <AutomaticBrandReferences
          clientId={clientId && client ? clientId : undefined}
          savedVersion={savedVersion}
          // A style learned again: the design language card reads it from the client row.
          onReady={() => void refetchClient()}
        />
        {clientId && client && <PostsLookback clientId={clientId} months={client.posts_lookback_months} onSaved={() => void refetchClient()} />}
        {/* A Satellite site's weeks are planned from its articles, one post for each platform. */}
        {clientId && client && !client.satellite_site_id && <SharePostsSwitch clientId={clientId} on={client.share_meta_posts === true} onSaved={() => void refetchClient()} />}
        <Tabs defaultValue={setupTab}>
          {/* On mobile (<sm), tabs scroll horizontally to keep labels readable. */}
          <TabsList className={`w-full overflow-x-auto sm:grid ${isNew ? "sm:grid-cols-6" : "sm:grid-cols-7"} flex sm:flex-none gap-1 sm:gap-0 justify-start`}>
            <TabsTrigger value="info" className="flex-shrink-0">Client info</TabsTrigger>
            <TabsTrigger value="sprout" className="flex-shrink-0">Sprout Social</TabsTrigger>
            <TabsTrigger value="strategy" className="flex-shrink-0">Strategy sources</TabsTrigger>
            <TabsTrigger value="competitors" className="flex-shrink-0">Competitors</TabsTrigger>
            <TabsTrigger value="brief" className="flex-shrink-0">Brief</TabsTrigger>
            <TabsTrigger value="schedule" className="flex-shrink-0">Schedule</TabsTrigger>
            {!isNew && <TabsTrigger value="designs" className="flex-shrink-0">Designs</TabsTrigger>}
          </TabsList>

          <TabsContent value="info" className="space-y-section mt-section">
            <SetupSection eyebrow="Client" title="Basic information">
                <div className="space-y-2">
                  <Label htmlFor="client-name">Client name *</Label>
                  <Input id="client-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g., Acme Corp" />
                </div>
                <div className="space-y-2">
                  <FieldHead htmlFor="client-website" label="Website URL">
                    {clientId && brandReadOn && (
                      <StatusPill tone="success" icon={<CheckCircle2 aria-hidden />}>Read {brandReadOn}</StatusPill>
                    )}
                    <Origin about="the website">
                      {clientId && brandReadOn
                        ? `The brand, logo, location, time zone and language are read from the website, last on ${brandReadOn}, and again whenever it changes.`
                        : "The brand, logo, location, time zone and language are read from the website."}
                    </Origin>
                    {facts.website && <Origin about="the website check">{facts.website}</Origin>}
                  </FieldHead>
                  <div className="flex gap-2 items-start flex-wrap sm:flex-nowrap">
                    <Input
                      id="client-website"
                      value={form.website_url}
                      onChange={(e) => set("website_url", e.target.value)}
                      placeholder="https://example.com"
                      aria-invalid={siteProblem ? true : undefined}
                      aria-describedby={siteProblem ? "client-website-problem" : undefined}
                      className={siteProblem ? "border-destructive ring-1 ring-destructive/60" : undefined}
                    />
                    {clientId && <StepRefresh step={brandStep} working="Reading the website" />}
                  </div>
                  {siteProblem && <p id="client-website-problem" className="t-label text-destructive">{siteProblem}</p>}
                  {!siteProblem && sameClient && (
                    <p className="t-label">
                      {sameClient.name} is already a client with this {sameClient.by}.{" "}
                      <Link to={`/clients/${sameClient.id}/setup`} className="underline underline-offset-2">Open {sameClient.name}</Link>
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <FieldHead htmlFor="client-timezone" label="Client time zone">
                    <Origin about="the time zone">
                      {by("timezone") === "person"
                        ? "Set by your team. Socialytics keeps it as it is."
                        : facts.timezone
                          ? facts.timezone
                          : by("timezone") === "lifecycle" && locationOrigin(location)
                            ? `Worked out from ${locationOrigin(location)}. You can change it here.`
                            : "Used for posting times on the calendar."}
                    </Origin>
                  </FieldHead>
                  <Select value={form.timezone || undefined} onValueChange={(value) => set("timezone", value)}>
                    <SelectTrigger id="client-timezone" className="w-full">
                      <SelectValue placeholder="Worked out from the website, profiles and posts" />
                    </SelectTrigger>
                    <SelectContent>
                      {zones.map((z) => <SelectItem key={z} value={z}>{timeZoneName(z)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

            </SetupSection>
                {form.brand_identity && (
                  <SetupSection
                    eyebrow="Brand"
                    title="Brand identity"
                    description={
                      by("brand_identity") === "person"
                        ? "Set by your team. Socialytics keeps it as it is."
                        : by("brand_identity") === "lifecycle"
                          ? `Read from the website${brandReadOn ? ` on ${brandReadOn}` : ""}. You can change any of it here.`
                          : "The colors, type and style the posts are written and designed in."
                    }
                  >
                    <div className="grid gap-3 sm:grid-cols-3">
                      {([["primary_color", "Primary color"], ["secondary_color", "Secondary color"], ["accent_color", "Accent color"]] as const).map(([key, label]) => (
                        <div key={key} className="space-y-1">
                          <Label className="t-label">{label}</Label>
                          <div className="flex items-center gap-2">
                            <div className="h-10 w-10 rounded-[8px] border border-white/10 shrink-0" style={{ backgroundColor: form.brand_identity?.[key] || "hsl(var(--muted))" }} />
                            <Input aria-label={label} value={form.brand_identity?.[key] || ""} onChange={(e) => set("brand_identity", { ...form.brand_identity, [key]: e.target.value })} placeholder="#000000" className="font-mono" />
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {([["font_family", "Font family", "Inter, sans-serif"], ["visual_style", "Visual style", "Modern, clean, minimalist"], ["tone_of_voice", "Tone of voice", "Warm, approachable, health-conscious"], ["background_style", "Background style", "Soft gradients, lifestyle photography"]] as const).map(([key, label, placeholder]) => (
                        <div key={key} className="space-y-1">
                          <Label htmlFor={`brand-${key}`} className="t-label">{label}</Label>
                          <Input id={`brand-${key}`} value={form.brand_identity?.[key] || ""} onChange={(e) => set("brand_identity", { ...form.brand_identity, [key]: e.target.value })} placeholder={placeholder} />
                        </div>
                      ))}
                    </div>
                    {([["design_elements", "Design elements", "Rounded shapes, lifestyle photography, organic textures"], ["logo_description", "Logo description", "Rounded wordmark in green with leaf icon"]] as const).map(([key, label, placeholder]) => (
                      <div key={key} className="space-y-1">
                        <Label htmlFor={`brand-${key}`} className="t-label">{label}</Label>
                        <Input id={`brand-${key}`} value={form.brand_identity?.[key] || ""} onChange={(e) => set("brand_identity", { ...form.brand_identity, [key]: e.target.value })} placeholder={placeholder} />
                      </div>
                    ))}
                  </SetupSection>
                )}

            <SetupSection eyebrow="Audience" title="Platforms, regions and languages">
                <div className="space-y-2">
                  <FieldHead label="Primary platforms">
                    <Origin about="the platforms">
                      {by("primary_platforms") === "person"
                        ? "Set by your team. These platforms get content recommendations and calendar posts."
                        : by("primary_platforms") === "lifecycle"
                          ? "Taken from the client's Sprout accounts. These platforms get content recommendations and calendar posts."
                          : "These platforms get content recommendations and calendar posts."}
                    </Origin>
                  </FieldHead>
                  <div className="flex flex-wrap gap-2">
                    {PLATFORMS.map((p) => {
                      const active = form.primary_platforms.includes(p);
                      return (
                        <button key={p} type="button" onClick={() => toggleIn("primary_platforms", p)} aria-pressed={active}
                          className="inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                          <Badge variant={active ? "default" : "outline"} className="cursor-pointer t-body py-1.5 px-3">{p}</Badge>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-2">
                  <FieldHead label="Geographic focus">
                    <Origin about="the regions">{by("geo") === "lifecycle" ? `${facts.regions || "Read from the website."} You can change it here.` : ""}</Origin>
                  </FieldHead>
                  <div className="flex flex-wrap gap-2">
                    {geoOptions.map((g) => {
                      const active = form.geo.includes(g.value);
                      return (
                        <button key={g.value} type="button" onClick={() => toggleIn("geo", g.value)} aria-pressed={active}
                          className="inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                          <Badge variant={active ? "default" : "outline"} className="cursor-pointer t-body py-1.5 px-3">{g.label}</Badge>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="space-y-2">
                  <FieldHead label="Content languages">
                    <Origin about="the languages">{`${by("language") === "lifecycle" ? `${facts.languages || "Read from the website."} ` : ""}Copy is written in these languages, and trends include posts in any of them.`}</Origin>
                  </FieldHead>
                  <div className="flex flex-wrap gap-2">
                    {languageOptions.map((l) => {
                      const active = form.language.includes(l.value);
                      return (
                        <button key={l.value} type="button" onClick={() => toggleIn("language", l.value)} aria-pressed={active}
                          className="inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                          <Badge variant={active ? "default" : "outline"} className="cursor-pointer t-body py-1.5 px-3">{l.label}</Badge>
                        </button>
                      );
                    })}
                  </div>
                </div>
            </SetupSection>
          </TabsContent>

          <TabsContent value="sprout" className="space-y-section mt-section">
            <SetupSection
              eyebrow="Accounts"
              title="Sprout Social profiles"
              description="Matched daily from Sprout's brand names and the client's website. A profile you remove stays removed."
            >
                {clientId ? (
                  <SproutProfileSelector
                    clientId={clientId}
                    assigned={assignedProfiles ?? null}
                    parked={parkedProfiles ?? []}
                    selected={selectedProfiles}
                    onChange={setSelectedProfiles}
                  />
                ) : (
                  <p className="t-label">Matched after the client is created.</p>
                )}
            </SetupSection>
            {clientId && (
              <SetupSection
                eyebrow="Accounts"
                title="Public profiles"
                description="Read for the strategy and competitor reports. A profile you remove stays removed."
              >
                <PublicProfiles clientId={clientId} />
              </SetupSection>
            )}
          </TabsContent>

          <TabsContent value="strategy" className="space-y-section mt-section">
            <SetupSection
              eyebrow="Strategy"
              title="Strategy sources"
              description="The content strategy is written from these."
              action={clientId ? (
                <Button variant="outline" size="sm" onClick={() => leave(`/clients/${id}/strategy`)}>
                  Open the content strategy
                </Button>
              ) : undefined}
            >
                <StrategyDocUpload
                  clientId={clientId}
                  clientName={form.name}
                  filePath={form.strategy_doc_file_path}
                  onFilePathChange={(path) => set("strategy_doc_file_path", path)}
                />
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <Label>Content pillars</Label>
                      <Origin about="the pillars">
                        {by("content_pillars") === "person"
                          ? "Set by your team. Socialytics keeps them as they are."
                          : facts.brief.startsWith("Written once")
                            ? facts.brief
                          : by("content_pillars") === "lifecycle"
                            ? `Read from ${PILLAR_SOURCES[String(client?.pillars_source ?? "")] ?? "the brief and the website"}${pillarsOn ? ` on ${pillarsOn}` : ""}, and again when the brief or strategy document changes. You can change any of them here.`
                            : "Read from the strategy document, the brief and the website."}
                      </Origin>
                    </div>
                    {clientId && <StepRefresh step={briefStep} working="Reading the brief and the website" />}
                  </div>
                  <div className="space-y-3">
                    {form.content_pillars.map((pillar, index) => (
                      <div key={index} className="glass-inner p-inner space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <span className="t-h4 min-w-0 break-words pt-1">{pillar.name}</span>
                          <Button variant="ghost" size="icon-sm" className="shrink-0" onClick={() => set("content_pillars", form.content_pillars.filter((_, i) => i !== index))} aria-label={`Remove pillar ${pillar.name}`}>
                            <X />
                          </Button>
                        </div>
                        <Textarea
                          aria-label={`Description of ${pillar.name}`}
                          value={pillar.description}
                          onChange={(e) => set("content_pillars", form.content_pillars.map((p, i) => (i === index ? { ...p, description: e.target.value } : p)))}
                          placeholder={`What "${pillar.name}" content looks like: topics, tone, examples...`}
                          rows={2}
                          className="t-body"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Input aria-label="Content pillar to add" value={newPillarName} onChange={(e) => setNewPillarName(e.target.value)} placeholder="Add a content pillar" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addPillar())} />
                    <Button variant="outline" size="icon" onClick={addPillar} aria-label="Add content pillar" disabled={!newPillarName.trim() || form.content_pillars.some((p) => p.name === newPillarName.trim())} why={!newPillarName.trim() ? "Type a pillar name first." : form.content_pillars.some((p) => p.name === newPillarName.trim()) ? "That pillar is already in the list." : null}>
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <FieldHead label="Social keywords">
                    <Origin about="the keywords">{`Phrases for the brand's space, used for competitor matching and reports.${by("social_keywords") === "lifecycle" ? " Read with the pillars; you can change any of them here." : ""}`}</Origin>
                  </FieldHead>
                  <div className="flex flex-wrap gap-2 mb-2">
                    {form.social_keywords.map((k) => (
                      <Badge key={k} variant="outline" className="gap-1.5 pr-1 t-body py-1 max-w-full text-left [overflow-wrap:anywhere]">
                        <span className="min-w-0">{k}</span>
                        <button type="button" aria-label={`Remove keyword ${k}`} onClick={() => set("social_keywords", form.social_keywords.filter((x) => x !== k))}
                          className="shrink-0 rounded-full p-0.5 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Input aria-label="Keyword phrase to add" value={newKeyword} onChange={(e) => setNewKeyword(e.target.value)} placeholder="Add keyword phrases (press Enter)" onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addKeyword())} />
                    <Button variant="outline" size="icon" onClick={addKeyword} aria-label="Add keyword phrase" disabled={keywordPhrases(newKeyword, form.social_keywords).length === 0} why={!newKeyword.trim() ? "Type a keyword phrase first." : keywordPhrases(newKeyword, form.social_keywords).length === 0 ? "Those phrases are already in the list." : null}>
                      <Plus aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <PostingRhythmField
                  platforms={form.primary_platforms}
                  value={form.posting_rhythm}
                  resolved={planRhythm?.resolved ?? null}
                  sources={planRhythm?.sources ?? null}
                  onChange={(posting_rhythm) => set("posting_rhythm", posting_rhythm)}
                />
            </SetupSection>

            {clientId && <TrendsWeTrack clientId={clientId} />}
          </TabsContent>

          <TabsContent value="competitors" className="space-y-section mt-section">
            <SetupSection
              eyebrow="Competitors"
              title="Competitive context"
              description="The three closest competitors are chosen automatically. Your notes weigh heavily."
              action={clientId ? (
                <Button variant="outline" size="sm" onClick={() => leave(`/clients/${id}/competitive`)}>
                  Open competitors
                </Button>
              ) : undefined}
            >
                {/* The chosen three, changed in place by staff (src/lib/competitorEdit.ts). */}
                {clientId && (
                  <CompetitorEditor
                    clientId={clientId}
                    clientName={form.name}
                    canEdit={canManageClients}
                    onDirtyChange={setCompetitorsDirty}
                    info={facts.competitors.tracking ? <Origin about="the competitors">{facts.competitors.tracking}</Origin> : undefined}
                  />
                )}
                <div className="space-y-2">
                  <Label htmlFor="competitor-notes">Competitor notes</Label>
                  <Textarea id="competitor-notes" rows={5}
                    placeholder={'e.g. "Direct: Brand A, Brand B (same price point). Aspirational: Brand C, do not include. Regional player: Brand D."'}
                    value={form.competitor_seed_notes}
                    onChange={(e) => set("competitor_seed_notes", e.target.value)}
                  />
                </div>
            </SetupSection>
          </TabsContent>

          <TabsContent value="brief" className="space-y-section mt-section">
            <SetupSection eyebrow="Brief" title="Client brief">
                <div className="space-y-2">
                  <Label>Brand voice preset</Label>
                  <div className="flex flex-wrap gap-2">
                    {BRAND_VOICE_PRESETS.map((preset) => (
                      <button key={preset} type="button" aria-pressed={form.brand_voice_preset === preset} onClick={() => set("brand_voice_preset", form.brand_voice_preset === preset ? "" : preset)}
                        className="inline-flex items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                        <Badge variant={form.brand_voice_preset === preset ? "default" : "outline"} className="cursor-pointer">{preset}</Badge>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="brand-notes">Brand notes</Label>
                  <Textarea id="brand-notes" value={form.brand_notes} onChange={(e) => set("brand_notes", e.target.value)} placeholder="Brand voice, positioning, key messaging..." rows={3} />
                </div>
                <LogoFileField clientId={clientId} clientName={form.name} logoUrl={form.logo_url} onChange={(url) => set("logo_url", url)} />
                {(facts.logo || by("logo_url") === "lifecycle") && (
                  <div className="flex items-center gap-2 t-label">Logo source <Origin about="the logo">{facts.logo || "The logo on file was taken from the client's website."}</Origin></div>
                )}
                <details className="space-y-3"><summary className="cursor-pointer t-secondary">Brand documents and references</summary>
                  <BrandBookUpload
                    clientId={clientId}
                    clientName={form.name}
                    brandBookUrl={form.brand_book_url}
                    brandBookFilePath={form.brand_book_file_path}
                    onBrandBookUrlChange={(url) => set("brand_book_url", url)}
                    onBrandBookFilePathChange={(path) => set("brand_book_file_path", path)}
                    onBrandIdentityExtracted={(identity) => setForm((f) => ({ ...f, brand_identity: { ...f.brand_identity, ...identity } }))}
                  />
                  <DesignReferencesUpload
                    clientId={clientId}
                    clientName={form.name}
                    designReferences={form.design_references}
                    onDesignReferencesChange={(refs) => set("design_references", refs)}
                  />
                  <DesignSynthesisCard existingSynthesis={client?.design_style_synthesis ?? null} />
                </details>
                <div className="space-y-2">
                  <FieldHead htmlFor="brief-text" label="Brief text">
                    <Origin about="the brief">
                      {by("brief_text") === "lifecycle"
                        ? `${facts.brief || `Written by Socialytics from ${client?.strategy_doc_file_path ? "the strategy document" : "the website"}.`} You can rewrite it; Socialytics never replaces your version.`
                        : by("brief_text") === "person" ? "" : facts.brief}
                    </Origin>
                  </FieldHead>
                  <Textarea id="brief-text" value={form.brief_text} onChange={(e) => set("brief_text", e.target.value)} rows={10}
                    placeholder={`Brand voice: Professional yet approachable\nTarget audience: B2B SaaS decision-makers\nCampaign objectives: Increase brand awareness and thought leadership\nContent restrictions: No competitor mentions\nCompetitive positioning: Market leader in AI-powered analytics`}
                  />
                </div>
            </SetupSection>

            {/* What the client told the team: every post follows it, before the learned preferences. */}
            {clientId && <ClientNotes clientId={clientId} clientName={form.name} brandNotes={client?.brand_notes ?? null} timeZone={client?.timezone ?? null} />}

            {voiceLearnings && voiceLearnings.length > 0 && (
              <SetupSection
                eyebrow="Voice"
                title="Learned writing preferences"
                description="Learned from copy edits and notes. Every post follows these first."
              >
                  <div className="space-y-3">
                    {voiceLearnings.map((learning) => (
                      <div key={learning.id} className="glass-inner flex items-start justify-between gap-3 p-inner">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <Badge variant="secondary">{PATTERN_LABELS[learning.pattern_type] ?? "Other"}</Badge>
                            <span className="t-secondary">
                              {learning.times_confirmed > 1 ? `Confirmed ${learning.times_confirmed} times` : "Seen once"}
                              {" · "}
                              {learning.source === "revise_note" ? "From a revise note" : learning.source === "rewrite_note" ? "From a rewrite note" : "From a copy edit"}
                            </span>
                          </div>
                          <p className="t-body">{learning.pattern_description}</p>
                          {voiceNotRemoved === learning.id && <NotYet>{NOT_YET.remove}</NotYet>}
                        </div>
                        <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label="Remove brand voice learning"
                          disabled={voiceRemoving === learning.id} onClick={() => void removeVoiceLearning(learning.id)}>
                          {voiceRemoving === learning.id ? <Loader2 className="animate-spin" aria-hidden /> : <X />}
                        </Button>
                      </div>
                    ))}
                  </div>
              </SetupSection>
            )}

            {/* The client's Claude project: the context message and the project instruction, staff only. */}
            {clientId && <ClaudeProject clientId={clientId} clientName={form.name} />}

            {/* The client's Thought leadership tab, admins only (changed through the function, never a table write). */}
            {clientId && isAdmin && client && <ThoughtLeadershipSwitch clientId={clientId} on={!!(client as { thought_leadership_enabled?: boolean }).thought_leadership_enabled} />}
          </TabsContent>

          {clientId && (
            <TabsContent value="designs" className="space-y-section mt-section">
              <DesignSettingsCard clientId={clientId} onDirtyChange={setDesignsDirty} />
              <LearnedDesignPreferences clientId={clientId} />
            </TabsContent>
          )}

          <TabsContent value="schedule" className="space-y-section mt-section">
            {clientId ? (
              <ReportScheduleManager clientId={clientId} timeZone={client?.timezone || undefined} />
            ) : (
              <EmptyState
                icon={CalendarClock}
                title="Scheduled once the client is created"
                description="Both reports run on the 7th of each month."
              />
            )}
          </TabsContent>
        </Tabs>
        <ConfirmDialog
          open={!!leaveTo}
          onOpenChange={(open) => { if (!open) setLeaveTo(null); }}
          title="Leave without saving?"
          description="Your changes on this page are not saved yet. Leaving drops them."
          confirmLabel="Leave"
          onConfirm={() => {
            const path = leaveTo;
            setLeaveTo(null);
            if (path) navigate(path);
          }}
        />
    </AppLayout>
  );
}

/** Next 7th of the month at 07:15 UTC, which is when the daily scheduler fires. */
function nextSeventh(): string {
  const now = new Date();
  let next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 7, 7, 15, 0));
  if (next <= now) next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 7, 7, 15, 0));
  return next.toISOString();
}

export function ReportScheduleManager({ clientId, timeZone }: { clientId: string; timeZone?: string }) {
  const queryClient = useQueryClient();
  const KINDS = [
    { kind: "social", noun: "monthly" as const, label: "Monthly social report", description: "Sprout performance and trends for last month. Feeds the weekly plans." },
    { kind: "competitive", noun: "competitive" as const, label: "Monthly competitive analysis", description: "The client and its tracked competitors for last month. Runs first." },
  ] as const;

  // A strategy-only client (no active account in Sprout) gets no social report: no run date is promised for it until an account is
  // connected. The competitive analysis runs from the public profiles, so it keeps its dates.
  const strategyOnly = useStrategyOnlyClients();
  const closed = strategyOnly.has(clientId);

  const { data, isLoading } = useQuery({
    queryKey: ["report-schedules", clientId],
    queryFn: async () => {
      const [schedules, social, competitive] = await Promise.all([
        supabase.from("report_schedules").select("*").eq("client_id", clientId),
        supabase.from("reports").select("date_range_start, date_range_end, created_at").eq("client_id", clientId).eq("status", "completed").order("created_at", { ascending: false }).limit(1).maybeSingle(),
        supabase.from("competitive_reports").select("date_range_start, date_range_end, created_at, report_data").eq("client_id", clientId).eq("status", "complete").order("created_at", { ascending: false }).limit(6),
      ]);
      if (schedules.error) throw schedules.error;
      // The latest analysis that passed its checks: a held one is not the last report anyone got.
      const ready = newestReadyReport(competitive.data || []);
      return { schedules: (schedules.data || []) as Row[], latest: { social: social.data ?? null, competitive: ready } as Record<string, Row | null> };
    },
  });

  const toggle = useMutation({
    mutationFn: async ({ kind, active }: { kind: string; active: boolean }) => {
      const existing = (data?.schedules || []).find((s) => (s.report_kind || "social") === kind);
      const payload = {
        client_id: clientId, report_kind: kind, frequency: "monthly", run_day_of_month: 7, range_mode: "previous_month",
        is_active: active, next_run_at: active ? nextSeventh() : null,
      };
      const { error } = existing
        ? await sendQuietly(() => supabase.from("report_schedules").update(payload).eq("id", existing.id), { again: writeResendable })
        : await sendQuietly(() => supabase.from("report_schedules").upsert(payload, { onConflict: "client_id,report_kind" }), { again: writeResendable });
      if (error) throw error;
    },
    // The switch shows what the schedule is in the database.
    // Returned, so the switch stays busy until the schedules have been read again (QA 15 Dec 2026, TL5).
    onSettled: () => untilRead(queryClient.invalidateQueries({ queryKey: ["report-schedules", clientId] })),
  });

  if (isLoading || strategyOnly.isLoading) return <Loading label="Loading schedules" />;

  return (
    <SetupSection
      eyebrow="Schedule"
      title={<><CalendarClock className="h-4 w-4 text-[#b9e045]" aria-hidden /> Monthly schedules</>}
      description="Both run on the 7th and cover the previous month."
    >
        {KINDS.map(({ kind, noun, label, description }) => {
          const row = (data?.schedules || []).find((s) => (s.report_kind || "social") === kind);
          const active = !!row?.is_active;
          const latest = data?.latest[kind];
          const lines = closed && kind === "social" ? ["Starts once the client's social accounts are connected in Sprout."] : scheduleLines({
            kind: noun, active, nextRunAt: row?.next_run_at,
            latest: latest ? { start: latest.date_range_start, end: latest.date_range_end, ranAt: latest.created_at } : null,
            timeZone,
            // No date is promised while the confirmed competitors are not tracked.
            awaitsTracking: scheduleAwaitsTracking(row?.last_result),
          });
          return (
            <div key={kind} className="flex items-start gap-4 glass-inner p-inner">
              <Switch className="mt-0.5" checked={active} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate({ kind, active: v })} aria-label={`${label} on or off`} />
              <div className="space-y-1 min-w-0">
                <p className="t-h4 flex items-center gap-2">{label} <InfoTip text={description} label={`About the ${label.toLowerCase()}`} /></p>
                {lines.map((line) => <p key={line} className="t-label">{line}</p>)}
                {/* QA 6 Dec 2026 (button audit): a refused switch snapped back and said nothing. */}
                {toggle.isError && toggle.variables?.kind === kind && <NotYet>Not saved yet. The schedule is as it was.</NotYet>}
              </div>
            </div>
          );
        })}
    </SetupSection>
  );
}

/**
 * The client's Sprout accounts. The lifecycle assigns them (the accounts
 * step); this shows them and lets a person add or remove any. Sprout's list
 * of every profile on the agency account is read quietly, and asked for again
 * a minute later when it does not come back; the assigned accounts show
 * either way.
 */
function SproutProfileSelector({ clientId, assigned, parked, selected, onChange }: {
  /** This client: an account another client holds is shown as used by it and not offered. */
  clientId: string;
  assigned: Row[] | null;
  /** The client's accounts that are not used (src/lib/parkedAccounts.ts). */
  parked: ParkedAccount[];
  /** The person's selection, or null while it equals what is assigned. */
  selected: SproutProfile[] | null;
  onChange: (profiles: SproutProfile[] | null) => void;
}) {
  const [allProfiles, setAllProfiles] = useState<SproutProfile[] | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

  /** The last press of Refresh on the list of Sprout accounts did not get an answer (QA 6 Dec 2026: it said nothing). */
  const [notRefreshed, setNotRefreshed] = useState(false);
  const fetchProfiles = useCallback(async (gone: () => boolean = () => false) => {
    const { data, error } = await sendQuietly(() => supabase.functions.invoke("sprout-profiles", { body: {} }), { again: (e) => !gone() && invokeResendable(e, { idempotent: true }) });
    if (gone()) return true;
    if (!error && Array.isArray(data?.profiles)) setAllProfiles(data.profiles);
    return !error;
  }, []);
  useEffect(() => {
    // QA 22 Nov 2026: an ask still out when the person left set its next
    // minute's timer after this cleanup ran, so the list was asked for every
    // minute with no page open. Nothing is scheduled once the page is gone.
    let left = false;
    let timer: number | undefined;
    const load = async () => { if (!(await fetchProfiles(() => left)) && !left) timer = window.setTimeout(load, 60_000); };
    void load();
    return () => { left = true; window.clearTimeout(timer); };
  }, [fetchProfiles]);

  // What is assigned, as Sprout lists it when it does; an assigned profile Sprout no longer lists is kept.
  const fromAssigned: SproutProfile[] = (assigned ?? []).map((a) => {
    const listed = (allProfiles ?? []).find((p) => String(p.id) === String(a.sprout_profile_id));
    return listed ?? { id: a.sprout_profile_id, name: a.profile_name, native_name: a.native_name, network_type: a.network_type, native_link: a.native_link, missing: allProfiles !== null };
  });
  const current = selected ?? fromAssigned;
  const isSelected = (p: SproutProfile) => current.some((s) => String(s.id) === String(p.id));
  // QA 2 Dec 2026, F1-10: one Sprout account belongs to one client. An account another client holds
  // (sprout-profiles' held_by) is shown as used by that client and is not offered; the database refuses it too.
  const usedBy = (p: SproutProfile) => (p.held_by && String(p.held_by.client_id) !== String(clientId) ? p.held_by.client_name : null);
  const offered = (p: SproutProfile) => isSelected(p) || !usedBy(p);
  const toggleProfile = (p: SproutProfile) => {
    if (!offered(p)) return;
    onChange(isSelected(p) ? current.filter((s) => String(s.id) !== String(p.id)) : [...current, p]);
  };
  // An account that is not used, until a person adds it back: then it is one of the selected accounts, saved with the page.
  const notUsed = parked.filter((a) => !current.some((s) => String(s.id) === String(a.sprout_profile_id)));
  const addBack = (a: ParkedAccount) => {
    const listed = (allProfiles ?? []).find((p) => String(p.id) === String(a.sprout_profile_id));
    onChange([...current, listed ?? ({ id: a.sprout_profile_id, name: a.profile_name, native_name: a.native_name, network_type: a.network_type, native_link: a.native_link } as SproutProfile)]);
  };

  const filtered = (allProfiles ?? [])
    .filter((p) => !searchTerm || (p.name || "").toLowerCase().includes(searchTerm.toLowerCase()) || (p.native_name || "").toLowerCase().includes(searchTerm.toLowerCase()))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  return (
    <div className="space-y-4">
      {current.length > 0 ? (
        <div className="glass-inner p-inner space-y-2">
          <p className="t-subhead">Connected</p>
          <ul className="space-y-1.5">
            {current.map((profile) => (
              <li key={String(profile.id)} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <PlatformIcon platform={profile.network_type || profile.network_display} className="h-4 w-4 shrink-0" />
                <span className="t-body min-w-0 break-words">{profile.name}</span>
                {profile.native_name && <span className="t-label min-w-0 break-all">@{profile.native_name}</span>}
                {profile.missing && <span className="t-label shrink-0">No longer listed in Sprout</span>}
                {profile.native_link && (
                  <a href={profile.native_link} target="_blank" rel="noopener noreferrer" className="t-label text-primary ml-auto shrink-0">Open</a>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <EmptyState compact icon={Users} title="No accounts matched yet" description="Accounts added to Moburst's Sprout account are picked up within a day." />
      )}

      <ParkedAccounts accounts={notUsed} onAddBack={addBack} />

      {allProfiles === null ? (
        <Loading label="Loading Sprout Social profiles" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input className="min-w-0 flex-1" placeholder="Search by name…" aria-label="Search Sprout profiles" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
            {/* QA 6 Dec 2026 (button audit): the list comes from Sprout and can take a while; returning the promise turns the button busy at once. */}
            <Button variant="outline" onClick={async () => { setNotRefreshed(false); if (!(await fetchProfiles())) setNotRefreshed(true); }}>
              <RefreshCw /> Refresh
            </Button>
            {notRefreshed && <NotYet>{NOT_YET.refresh}</NotYet>}
          </div>
          <p className="t-label">{current.length} of {allProfiles.length} profiles in Sprout are assigned to this client.</p>
          <div className="max-h-96 overflow-y-auto space-y-1.5 pr-1">
            {filtered.map((profile) => {
              const on = isSelected(profile);
              const holder = usedBy(profile);
              return (
                <div key={String(profile.id)}
                  className={`glass-inner flex items-center gap-3 px-3 py-2.5 ${offered(profile) ? "cursor-pointer" : ""} ${on ? "is-selected" : ""}`}
                  onClick={() => toggleProfile(profile)}>
                  <Checkbox checked={on} disabled={!offered(profile)} onCheckedChange={() => toggleProfile(profile)} aria-label={`Assign ${profile.name}`} />
                  <div className="flex-1 min-w-0">
                    <span className="font-medium t-body">{profile.name}</span>
                    {profile.native_name && <span className="t-label ml-1.5">@{profile.native_name}</span>}
                    {/* A brand a person chose not to add as a client (sprout_brand_declines); a person may still assign it here. */}
                    {profile.declined && <span className="t-label block">{declinedBrandLine(profile.declined)}</span>}
                    {holder && <span className="t-label block">Used by {holder}</span>}
                  </div>
                  <Badge variant={on ? "default" : "secondary"} className="shrink-0 gap-1">
                    <PlatformIcon platform={profile.network_type || profile.network_display} className="h-3 w-3" /> {platformName(profile.network_type || profile.network_display)}
                  </Badge>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
