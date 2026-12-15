// The chosen competitors on Client setup, editable by Moburst staff in place
// (src/lib/competitorEdit.ts). Three cards in rank order, each with its
// profiles per read platform as small chips; replace, remove, reorder, add
// and correct a handle right there, then Save. While a report runs on the
// set every control is off. A draft, or no set at all, offers the automatic
// pick or adding by hand.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckCircle2, Clock, Loader2, MinusCircle, Plus, Replace, Sparkles, Trash2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loading } from "@/components/ui/loading";
import { LoadRetry } from "@/components/ui/load-error";
import { StatusPill } from "@/components/ui/hint";
import { Favicon, SiteHost } from "@/components/ui/favicon";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";
import { PlatformIcon, prettyPlatformName } from "@/lib/platform-config";
import { displayCompanyName } from "@/lib/companyName";
import { useReadProfiles } from "@/hooks/useReadProfiles";
import { sendQuietly, invokeResendable } from "@/lib/quietSend";
import { cn } from "@/lib/utils";
import {
  addSlot, candidatesFor, chosenAfterSave, clearHandle, detectHandles, editTarget, MAX_CHOSEN, moveSlot, newSlot, profileStates, readTypedHandle,
  removeSlot, replaceSlot, saveCompetitorEdits, saveHandle, slotsDiffer, slotsFrom,
  type EditRow, type HandleLike, type ProfileState, type Slot,
} from "@/lib/competitorEdit";

type SetRow = { id: string; status: string; created_at: string; confirmed_at: string | null; confirmed_by: string | null };

const STATE_LOOK: Record<ProfileState, { word: string; tone: "success" | "neutral"; icon: ReactNode; dim?: boolean }> = {
  read: { word: "Read", tone: "success", icon: <CheckCircle2 aria-hidden /> },
  waiting: { word: "Waiting", tone: "neutral", icon: <Clock aria-hidden /> },
  not_found: { word: "Not found", tone: "neutral", icon: <MinusCircle aria-hidden />, dim: true },
};
const STATE_LABEL: Record<ProfileState, string> = { read: "read", waiting: "waiting for its first read", not_found: "not found" };

export function CompetitorEditor({ clientId, clientName, canEdit, info, onDirtyChange }: {
  clientId: string;
  clientName?: string;
  /** Moburst staff (admin, moburst_user). Anyone else sees nothing here. */
  canEdit: boolean;
  /** An info icon beside the heading. */
  info?: ReactNode;
  /** Told when the editor holds a change not saved yet (its own Save), and false when it goes away. */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [panel, setPanel] = useState<{ kind: "replace"; index: number } | { kind: "add" } | null>(null);
  const [typedName, setTypedName] = useState("");
  const [typedSite, setTypedSite] = useState("");
  const [editingHandle, setEditingHandle] = useState<{ competitorId: string; platform: string } | null>(null);
  const [handleText, setHandleText] = useState("");
  const [askPick, setAskPick] = useState(false);
  const [autoPickFor, setAutoPickFor] = useState<string | null>(null);

  const setsQuery = useQuery({
    queryKey: ["setup-chosen-competitors", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("competitor_sets").select("id, status, created_at, confirmed_at, confirmed_by").eq("client_id", clientId);
      if (error) throw error;
      return (data || []) as SetRow[];
    },
    enabled: canEdit,
  });
  const target = useMemo(() => editTarget(setsQuery.data ?? []), [setsQuery.data]);
  const setId = target.set?.id ?? null;
  const readonly = target.mode === "readonly";

  const rowsQuery = useQuery({
    queryKey: ["setup-competitors", setId],
    queryFn: async () => {
      const { data, error } = await supabase.from("competitors")
        .select("id, name, website_url, similarity_score, is_selected, selected_rank, source, profile_detection").eq("set_id", setId!);
      if (error) throw error;
      return (data || []) as EditRow[];
    },
    enabled: canEdit && !!setId,
  });
  const rows = useMemo(() => rowsQuery.data ?? [], [rowsQuery.data]);
  const ids = rows.map((r) => r.id).sort();

  const handlesQuery = useQuery({
    queryKey: ["setup-competitor-handles", setId, ids.join(",")],
    queryFn: async () => {
      const { data, error } = await supabase.from("competitor_handles")
        .select("id, competitor_id, platform, handle, profile_url, is_active, source, detection_confidence").in("competitor_id", ids).neq("is_active", false);
      if (error) throw error;
      return (data || []) as HandleLike[];
    },
    enabled: canEdit && ids.length > 0,
  });
  const reads = useReadProfiles([clientId], canEdit && target.mode !== "pick");

  // The proposals of an automatic pick just made: the three closest with a website, ready to save.
  useEffect(() => {
    if (!autoPickFor || autoPickFor !== setId || !rows.length) return;
    const top = [...rows].filter((r) => r.website_url).sort((a, b) => (b.similarity_score ?? -1) - (a.similarity_score ?? -1)).slice(0, MAX_CHOSEN);
    setSlots(top.map((r) => ({ kind: "existing", id: r.id })));
    setAutoPickFor(null);
  }, [autoPickFor, setId, rows]);

  const shown = slots ?? slotsFrom(rows);
  const changed = slots !== null && slotsDiffer(rows, slots);
  useEffect(() => {
    onDirtyChange?.(changed);
    return () => onDirtyChange?.(false);
  }, [changed, onDirtyChange]);
  const byId = new Map(rows.map((r) => [r.id, r]));

  const refresh = () => {
    for (const key of [["setup-chosen-competitors", clientId], ["setup-competitors"], ["setup-competitor-handles"], ["read-profiles"], ["competitor-set", clientId], ["competitors"], ["competitor-handles"]]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };
  const userId = async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user?.id) throw new Error("no session");
    return data.user.id;
  };

  const save = useMutation({
    mutationFn: async () => {
      const chosen = shown;
      const out = await saveCompetitorEdits(supabase, { set: target.set, clientId, userId: await userId(), now: new Date(), rows, slots: chosen });
      if (!out.saved) return out;
      // A person's three on a draft are confirmed as theirs (confirm-competitor-set sets confirmed_by).
      if (target.mode === "pick" && chosen.length === MAX_CHOSEN && out.setId) {
        const { error, data } = await sendQuietly(() => supabase.functions.invoke("confirm-competitor-set", { body: { set_id: out.setId } }), { again: (e) => invokeResendable(e, { idempotent: true }) });
        if (error || (data as { error?: unknown } | null)?.error) console.warn("[client setup] competitors not confirmed yet", error);
      }
      // Profiles for the companies new to the three, and for chosen ones never looked up.
      const unlooked = chosen.flatMap((s) => (s.kind === "existing" && byId.get(s.id)?.website_url && !byId.get(s.id)?.profile_detection ? [s.id] : []));
      const toDetect = [...new Set([...out.newIds, ...unlooked])];
      if (toDetect.length) void detectHandles((name, opts) => supabase.functions.invoke(name, opts), toDetect).then(refresh);
      return out;
    },
    onSuccess: (out) => {
      if (out.saved) {
        setSlots(null);
        setPanel(null);
      }
    },
    // The person's change stays on screen, and Save stays on.
    onError: (e) => console.warn("[client setup] competitors not saved yet", e),
    onSettled: refresh,
  });

  const handleSave = useMutation({
    mutationFn: async ({ competitorId, platform, remove }: { competitorId: string; platform: string; remove?: string }) => {
      if (!target.set) return false;
      const base = { set: target.set, userId: await userId(), now: new Date() };
      return remove
        ? clearHandle(supabase, { ...base, handleId: remove })
        : saveHandle(supabase, { ...base, clientId, competitorId, platform, raw: handleText });
    },
    onSuccess: (ok) => { if (ok) setEditingHandle(null); },
    onError: (e) => console.warn("[client setup] profile not saved yet", e),
    onSettled: refresh,
  });

  const identify = useMutation({
    mutationFn: async () => {
      const { data, error } = await sendQuietly(() => supabase.functions.invoke("identify-competitors", { body: { client_id: clientId } }));
      if (error || (data as { error?: unknown } | null)?.error) throw error ?? new Error("no proposal");
      return (data as { set_id?: string } | null)?.set_id ?? null;
    },
    onSuccess: (newSetId) => { setSlots(null); setAutoPickFor(newSetId); },
    onError: (e) => console.warn("[client setup] no new proposal yet", e),
    onSettled: refresh,
  });

  if (!canEdit) return null;
  if (setsQuery.isError) return <LoadRetry context="chosen competitors" error={setsQuery.error} label="Loading the competitors chosen" onRetry={() => void setsQuery.refetch()} />;
  if (setsQuery.isLoading || (setId && rowsQuery.isLoading)) return <Loading label="Loading competitors" />;
  if (rowsQuery.isError) return <LoadRetry context="competitors" error={rowsQuery.error} label="Loading competitors" onRetry={() => void rowsQuery.refetch()} />;

  const busy = readonly || save.isPending || identify.isPending;
  // A report running on the set holds every control; the person is told why (QA 15 Dec 2026, S4).
  const lockedWhy = readonly ? "A competitive analysis is running on these competitors. They can be changed once it finishes." : null;
  const nameOf = (s: Slot) => (s.kind === "existing" ? displayCompanyName(byId.get(s.id)?.name ?? "") : s.name);
  const siteOf = (s: Slot) => (s.kind === "existing" ? byId.get(s.id)?.website_url ?? null : s.website_url);
  const change = (next: Slot[]) => { setSlots(next); setPanel(null); setTypedName(""); setTypedSite(""); };
  const choose = (slot: Slot) => {
    if (!panel) return;
    change(panel.kind === "replace" ? replaceSlot(shown, panel.index, slot, rows) : addSlot(shown, slot, rows));
  };
  const candidates = candidatesFor(rows, shown);
  const typed = newSlot(typedName, typedSite);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Label>Competitors chosen</Label>
          {info}
        </div>
        {target.mode === "pick" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAskPick(true)} disabled={busy} why={lockedWhy}>
            {identify.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            Pick automatically
          </Button>
        )}
        {target.mode === "pick" && identify.isError && !identify.isPending && <NotYet>{NOT_YET.pick}</NotYet>}
      </div>

      <ol className="grid gap-inner sm:grid-cols-2 xl:grid-cols-3" aria-label="Chosen competitors">
        {Array.from({ length: MAX_CHOSEN }, (_, index) => {
          const slot = shown[index];
          if (!slot) {
            const first = index === shown.length;
            return (
              <li key={`open-${index}`} className="rounded-[12px] border border-dashed border-white/10 p-inner flex items-center gap-3 min-h-[96px]">
                <Badge variant="outline" className="shrink-0">#{index + 1}</Badge>
                {first && (
                  <Button type="button" variant="ghost" size="sm" disabled={busy} why={lockedWhy} onClick={() => setPanel({ kind: "add" })}>
                    <Plus /> Add
                  </Button>
                )}
              </li>
            );
          }
          const name = nameOf(slot);
          const site = siteOf(slot);
          const states = slot.kind === "existing" ? profileStates(slot.id, handlesQuery.data ?? [], reads.data ?? []) : [];
          const editing = slot.kind === "existing" && editingHandle?.competitorId === slot.id ? editingHandle : null;
          const editingState = editing ? states.find((s) => s.platform === editing.platform) : undefined;
          return (
            <li key={slot.kind === "existing" ? slot.id : `new-${slot.name}`} className={cn("glass-inner p-inner space-y-3 min-w-0", panel?.kind === "replace" && panel.index === index && "is-selected")}>
              <div className="flex items-start gap-3 min-w-0">
                <Badge className="shrink-0">#{index + 1}</Badge>
                {site
                  ? <Favicon url={site} className="h-8 w-8 p-1" />
                  : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-white/10 t-label !text-white" aria-hidden>{name.slice(0, 2).toUpperCase()}</span>}
                <div className="min-w-0 flex-1">
                  <p className="t-h4 break-words" title={name}>{name}</p>
                  {site && (
                    <a href={site} target="_blank" rel="noreferrer" className="t-label hover:text-white hover:underline underline-offset-2 block break-all">
                      <SiteHost url={site} className="whitespace-normal break-all" />
                    </a>
                  )}
                </div>
              </div>

              {states.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label={`${name} profiles`}>
                  {states.map((s) => {
                    const look = STATE_LOOK[s.state];
                    const label = `${name} on ${prettyPlatformName(s.platform)}: ${s.handle ? `@${String(s.handle.handle).replace(/^@/, "")}, ` : ""}${STATE_LABEL[s.state]}`;
                    return (
                      <li key={s.platform}>
                        <button
                          type="button"
                          aria-label={label}
                          title={label}
                          disabled={busy || handleSave.isPending}
                          aria-pressed={editing?.platform === s.platform}
                          onClick={() => {
                            if (slot.kind !== "existing") return;
                            const open = editing?.platform === s.platform;
                            setEditingHandle(open ? null : { competitorId: slot.id, platform: s.platform });
                            setHandleText(s.handle?.handle ? String(s.handle.handle).replace(/^@/, "") : "");
                          }}
                          className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default"
                        >
                          <StatusPill tone={look.tone} icon={look.icon} className={cn(look.dim && "opacity-60")}>
                            <PlatformIcon platform={s.platform} className="h-3.5 w-3.5" />
                            {look.word}
                          </StatusPill>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {editing && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={`${prettyPlatformName(editing.platform)} handle for ${name}`}
                    value={handleText}
                    onChange={(e) => setHandleText(e.target.value)}
                    placeholder="handle or profile link"
                    className="h-9 min-w-[12rem] flex-1"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); handleSave.mutate(editing); }
                      if (e.key === "Escape") setEditingHandle(null);
                    }}
                  />
                  <Button type="button" size="sm" disabled={busy || handleSave.isPending || !readTypedHandle(handleText, editing.platform)} why={lockedWhy ?? (!readTypedHandle(handleText, editing.platform) ? "Type the profile's @handle or link first." : null)} onClick={() => handleSave.mutate(editing)}>
                    Save
                  </Button>
                  {editingState?.handle && (
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove the ${prettyPlatformName(editing.platform)} profile`} disabled={busy || handleSave.isPending} why={lockedWhy}
                      onClick={() => handleSave.mutate({ ...editing, remove: editingState.handle!.id })}>
                      <Trash2 />
                    </Button>
                  )}
                  {/* QA 6 Dec 2026 (button audit): a refused save said nothing. */}
                  {!handleSave.isPending && (handleSave.isError || handleSave.data === false) && <NotYet className="basis-full">Not saved yet. What you typed is kept here.</NotYet>}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1">
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${name} up`} disabled={busy || index === 0} why={lockedWhy ?? (index === 0 ? "Already first." : null)} onClick={() => change(moveSlot(shown, index, -1))}><ArrowUp /></Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${name} down`} disabled={busy || index === shown.length - 1} why={lockedWhy ?? (index === shown.length - 1 ? "Already last." : null)} onClick={() => change(moveSlot(shown, index, 1))}><ArrowDown /></Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Replace ${name}`} disabled={busy} why={lockedWhy} onClick={() => setPanel({ kind: "replace", index })}><Replace /> Replace</Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${name}`} className="hover:text-destructive" disabled={busy} why={lockedWhy} onClick={() => change(removeSlot(shown, index))}><Trash2 /></Button>
              </div>
            </li>
          );
        })}
      </ol>

      {panel && !readonly && (
        <div className="glass-inner p-inner space-y-3" role="group" aria-label={panel.kind === "replace" ? `Replace ${nameOf(shown[panel.index])}` : "Add a competitor"}>
          <div className="flex items-center justify-between gap-2">
            <p className="t-h4">{panel.kind === "replace" ? `Replace ${nameOf(shown[panel.index])}` : "Add a competitor"}</p>
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Close" onClick={() => setPanel(null)}><X /></Button>
          </div>
          {candidates.length > 0 && (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {candidates.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => choose({ kind: "existing", id: c.id })}
                    className="glass-inner w-full p-2 flex items-center gap-2 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    {c.website_url ? <Favicon url={c.website_url} /> : <span className="h-5 w-5 shrink-0 rounded-[8px] bg-white/10" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="block t-body break-words">{displayCompanyName(c.name)}</span>
                      {c.website_url && <SiteHost url={c.website_url} className="block t-label whitespace-normal break-all" />}
                    </span>
                    {typeof c.similarity_score === "number" && <StatusPill className="shrink-0">{Math.round(c.similarity_score * 100)}%</StatusPill>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end"
            onSubmit={(e) => { e.preventDefault(); if (typed) choose(typed); }}
          >
            <div className="space-y-1">
              <Label htmlFor="competitor-typed-name">Name</Label>
              <Input id="competitor-typed-name" value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder="Company name" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="competitor-typed-site">Website</Label>
              <Input id="competitor-typed-site" value={typedSite} onChange={(e) => setTypedSite(e.target.value)} placeholder="example.com" />
            </div>
            <Button type="submit" variant="outline" disabled={!typed} why={!typed ? "Type the competitor's website first." : null}>Use</Button>
          </form>
        </div>
      )}

      {changed && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => save.mutate()} disabled={busy || chosenAfterSave(rows, shown) !== MAX_CHOSEN} why={lockedWhy ?? (chosenAfterSave(rows, shown) !== MAX_CHOSEN ? `Keep ${MAX_CHOSEN} competitors in the set to save.` : null)}>
            {save.isPending && <Loader2 className="animate-spin" />}
            Save competitors
          </Button>
          <Button type="button" variant="ghost" onClick={() => { setSlots(null); setPanel(null); }} disabled={save.isPending}>Cancel</Button>
          {!save.isPending && (save.isError || save.data?.saved === false) && <NotYet>Not saved yet. Your choices are kept here.</NotYet>}
        </div>
      )}

      <ConfirmDialog
        open={askPick}
        onOpenChange={setAskPick}
        title="Pick competitors automatically?"
        description={<p>Proposes likely competitors for {clientName || "this client"} from its website and profile. Uses AI and web lookups.</p>}
        confirmLabel="Pick automatically"
        destructive={false}
        onConfirm={() => { setAskPick(false); identify.mutate(); }}
      />
    </div>
  );
}
