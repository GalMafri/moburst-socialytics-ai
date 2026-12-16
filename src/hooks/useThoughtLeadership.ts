/**
 * Thought leadership reads and actions (spec 7 to 9, 29 Nov 2026). Rows are
 * read through the supabase client and row access decides what each person
 * sees. Every change goes through the thought-leadership function as an
 * action; long work answers 202 { queued } and the screens follow the row.
 *
 * A request that never reached the server is sent again quietly. A refusal is
 * answered with the function's own plain words in the standard toast (it is
 * a reply to the person's press, never a standing note); anything else gets
 * the app's one plain sentence for it.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import { describeInvokeError, safeToResend } from "@/lib/invokeError";
import { readAll } from "@/lib/readAll";
import { sendQuietly } from "@/lib/quietSend";
import { untilRead } from "@/lib/untilRead";
import { postsWithText, type TlOwnPost, type TlPerson, type TlPiece, type TlProof } from "@/lib/thoughtLeadership";

export type TlActionName =
  | "person.add" | "person.archive" | "person.update" | "person.link" | "person.linkable_users" | "person.read" | "person.delete"
  | "proof.add" | "proof.remove" | "proof.refresh" | "plan.extend"
  | "piece.draft" | "piece.edit" | "piece.new_copy" | "piece.new_image" | "piece.upload_image" | "piece.send" | "piece.approve" | "piece.mark_posted" | "piece.discard" | "piece.redate"
  | "client.switch" | "client.sweep"
  | "linkedin.status" | "linkedin.connect" | "linkedin.disconnect" | "piece.post_linkedin"
  | "company.find" | "company.add";

/** The action's answer, or the plain words for why it did not go through (data is null then). */
type Answer = { ok: boolean; data: Record<string, unknown> | null; message: string | null };
type InvokeError = { name?: string; message?: string; context?: { status?: number; clone?: () => { json: () => Promise<unknown> }; json?: () => Promise<unknown> } } | null;

const statusOf = (e: unknown) => (e as InvokeError)?.context?.status;

/** Sent again only when the request never reached the work: no answer at all, or a busy gateway. A refusal (429 included) stays a refusal. */
const neverReached = (e: unknown) => {
  const status = statusOf(e);
  return typeof status === "number" ? status === 503 : safeToResend(e);
};

async function serverWords(e: unknown): Promise<string | null> {
  const ctx = (e as InvokeError)?.context;
  try {
    const res = typeof ctx?.clone === "function" ? ctx.clone() : ctx;
    const body = typeof res?.json === "function" ? await res.json() as { error?: unknown } : null;
    return typeof body?.error === "string" && body.error.trim() ? body.error : null;
  } catch {
    return null;
  }
}

/** One action, sent quietly; a refusal comes back with the function's plain words. */
export async function callTl(action: TlActionName, fields: Record<string, unknown> = {}): Promise<Answer> {
  const reply = await sendQuietly(() => supabase.functions.invoke("thought-leadership", { body: { action, ...fields } }), { again: neverReached });
  if (!reply.error) return { ok: true, data: (reply.data ?? {}) as Record<string, unknown>, message: null };
  const status = statusOf(reply.error);
  const words = typeof status === "number" && status >= 400 && status < 500 && status !== 401 ? await serverWords(reply.error) : null;
  if (words) console.warn("[thought leadership] refused:", action, status);
  return { ok: false, data: null, message: words ??(await describeInvokeError(reply.error, reply.data as { error?: unknown } | null)) };
}

/**
 * Run an action from a press: a refusal is said in the toast, and every
 * thought leadership read is looked at again. A press that went through says
 * so when `done` is given (2 Dec 2026, "the buttons don't do anything": an
 * approval or a queued job changed nothing a person could see at once).
 */
/** Actions that only read or hand back an address: nothing changed, so nothing is read again for them. */
const READS_ONLY = new Set<TlActionName>(["person.linkable_users", "linkedin.status", "linkedin.connect", "company.find"]);

export function useTlAction() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (action: TlActionName, fields: Record<string, unknown> = {}, opts: { done?: string } = {}): Promise<Record<string, unknown> | null> => {
    setBusy(action);
    try {
      const answer = await callTl(action, fields);
      if (!answer.ok && answer.message) toast({ title: answer.message });
      if (answer.ok && opts.done) toast({ title: opts.done });
      // A change that went through keeps the control busy until the rows have been read again, so it never shows its
      // old value as free (QA 15 Dec 2026, TL5). A refusal changed nothing, and an action that only reads has
      // nothing to wait for: both are free at once.
      const read = qc.invalidateQueries({ queryKey: ["tl"] });
      if (answer.ok && !READS_ONLY.has(action)) await untilRead(read);
      return answer.data;
    } finally {
      setBusy(null);
    }
  };
  return { run, busy };
}

/** The signed-in person's own user id (the session's, which links and approvals use). */
export function useSessionUserId(): string | null {
  const q = useQuery({
    queryKey: ["tl", "session-user"],
    staleTime: Infinity,
    queryFn: async () => (await supabase.auth.getSession()).data.session?.user?.id ?? null,
  });
  return q.data ?? null;
}

/** Whether the section is offered, and whether that is still being read. Staff always; a client user when a client they can read has it on. */
export function useThoughtLeadershipVisibility(): { visible: boolean; loading: boolean; error: unknown; retry: () => void } {
  const { isMoburstStaff, isClient } = useAuth();
  const q = useQuery({
    queryKey: ["tl", "visible"],
    enabled: !!isClient && !isMoburstStaff,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id").eq("thought_leadership_enabled", true).is("archived_at", null).limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });
  if (isMoburstStaff) return { visible: true, loading: false, error: null, retry: () => undefined };
  if (!isClient) return { visible: false, loading: false, error: null, retry: () => undefined };
  return { visible: q.data === true, loading: q.isLoading, error: q.isError ? q.error : null, retry: () => void q.refetch() };
}

export function useThoughtLeadershipVisible(): boolean {
  return useThoughtLeadershipVisibility().visible;
}

/** A client's name and whether its tab is on. */
export function useTlClient(clientId: string | undefined) {
  return useQuery({
    queryKey: ["tl", "client", clientId],
    enabled: !!clientId,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id, name, thought_leadership_enabled, archived_at, tl_only").eq("id", clientId!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

/** A client's active people, by name. */
export function useTlPeople(clientId: string | undefined) {
  return useQuery({
    queryKey: ["tl", "people", clientId],
    enabled: !!clientId,
    refetchInterval: (q) => ((q.state.data as TlPerson[] | undefined)?.some((p) => p.status === "reading") ? 15_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_people").select("*").eq("client_id", clientId!).is("archived_at", null).order("full_name");
      if (error) throw error;
      return (data ?? []) as TlPerson[];
    },
  });
}

/** A person. Looked at again every 15 seconds while their posts are being read, or until `watchUntil` after a read was asked for. */
export function useTlPerson(personId: string | undefined, watchUntil = 0) {
  return useQuery({
    queryKey: ["tl", "person", personId],
    enabled: !!personId,
    refetchInterval: (q) => ((q.state.data as TlPerson | null | undefined)?.status === "reading" || Date.now() < watchUntil ? 10_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_people").select("*").eq("id", personId!).maybeSingle();
      if (error) throw error;
      return (data ?? null) as TlPerson | null;
    },
  });
}

/** The person's own post a piece builds on: its text, date and link. */
export function useTlOwnPost(postId: string | null | undefined) {
  return useQuery({
    queryKey: ["tl", "own-post", postId],
    enabled: !!postId,
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_person_posts").select("text, url, published_at").eq("id", postId!).maybeSingle();
      if (error) throw error;
      return (data ?? null) as TlOwnPost | null;
    },
  });
}

/** How many of a person's own posts have text: the count the plan job uses for a short posting history. */
export function useTlPostCount(personId: string | undefined) {
  return useQuery({
    queryKey: ["tl", "post-count", personId],
    enabled: !!personId,
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_person_posts").select("text").eq("person_id", personId!);
      if (error) throw error;
      return postsWithText((data ?? []) as Array<{ text: string | null }>);
    },
  });
}

const working = (p: TlPiece) => p.status === "drafting" || p.image_source === "pending";
/** A new plan queues a draft of each idea it writes (planJob.ts): an idea this recent may be taken any moment. */
const FRESH_IDEA_MS = 15 * 60_000;
const freshIdea = (p: TlPiece) => p.status === "idea" && !!p.created_at && Date.now() - new Date(p.created_at).getTime() < FRESH_IDEA_MS;

/** A person's pieces by date. Looked at again every 10 seconds while one is being written or its image made, while a new plan's ideas wait for their drafts, or until `watchUntil` after work was asked for. */
export function useTlPieces(personId: string | undefined, watchUntil = 0) {
  return useQuery({
    queryKey: ["tl", "pieces", personId],
    enabled: !!personId,
    refetchInterval: (q) => ((q.state.data as TlPiece[] | undefined)?.some((p) => working(p) || freshIdea(p)) || Date.now() < watchUntil ? 10_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_pieces").select("*").eq("person_id", personId!).order("planned_for");
      if (error) throw error;
      return (data ?? []) as TlPiece[];
    },
  });
}

/** How many pieces each of a client's people has planned this month. Looked at again every 10 seconds until `watchUntil`. */
export function useTlMonthCounts(clientId: string | undefined, monthStart: string, monthEnd: string, watchUntil = 0) {
  return useQuery({
    queryKey: ["tl", "month", clientId, monthStart],
    enabled: !!clientId,
    refetchInterval: () => (Date.now() < watchUntil ? 10_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_pieces").select("person_id, status").eq("client_id", clientId!).gte("planned_for", monthStart).lte("planned_for", monthEnd);
      if (error) throw error;
      const counts = new Map<string, number>();
      for (const r of (data ?? []) as Array<{ person_id: string; status: string }>) if (r.status !== "discarded") counts.set(r.person_id, (counts.get(r.person_id) ?? 0) + 1);
      return counts;
    },
  });
}

export interface TlClientOverview { people: number; month: number; waiting: number }

/**
 * Each client's figures for the section's first page: active people, and their
 * pieces planned this month (not put aside) and waiting for approval. Rows
 * follow row access, so a client user counts only their own company.
 */
export function useTlOverview(monthStart: string, monthEnd: string) {
  return useQuery({
    queryKey: ["tl", "overview", monthStart],
    queryFn: async () => {
      // Page by page: the database answers at most 1,000 rows to one request (QA 8 Dec 2026, A8-06).
      const [people, month, waiting] = await Promise.all([
        readAll((a, b) => supabase.from("tl_people").select("id, client_id").is("archived_at", null).order("id").range(a, b)),
        readAll((a, b) => supabase.from("tl_pieces").select("id, client_id, person_id, status").gte("planned_for", monthStart).lte("planned_for", monthEnd).order("id").range(a, b)),
        readAll((a, b) => supabase.from("tl_pieces").select("id, client_id, person_id").eq("status", "waiting_approval").order("id").range(a, b)),
      ]);
      const out = new Map<string, TlClientOverview>();
      const of = (id: string) => out.get(id) ?? (out.set(id, { people: 0, month: 0, waiting: 0 }), out.get(id)!);
      const active = new Set<string>();
      for (const r of people as Array<{ id: string; client_id: string }>) { active.add(r.id); of(r.client_id).people += 1; }
      // Only active people's pieces, as the client page lists them. QA 2 Dec 2026, T1-03: archived people's pieces were counted.
      for (const r of month as Array<{ client_id: string; person_id: string; status: string }>) if (r.status !== "discarded" && active.has(r.person_id)) of(r.client_id).month += 1;
      for (const r of waiting as Array<{ client_id: string; person_id: string }>) if (active.has(r.person_id)) of(r.client_id).waiting += 1;
      return out;
    },
  });
}

/** The client's proof library, without what was removed. Looked at again while a page is being read, or until `watchUntil` after the site was asked to be read again. */
export function useTlProof(clientId: string | undefined, watchUntil = 0) {
  // A page waiting while spend is off is not being read, so there is nothing to look for (QA 8 Dec 2026, A8-05).
  const { spend } = useClientSweep(clientId);
  return useQuery({
    queryKey: ["tl", "proof", clientId],
    enabled: !!clientId,
    refetchInterval: (q) => (((spend && (q.state.data as TlProof[] | undefined)?.some((p) => p.status === "pending")) || Date.now() < watchUntil) ? 15_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase.from("tl_proof").select("*").eq("client_id", clientId!).is("removed_at", null).order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as TlProof[];
    },
  });
}

/** Pieces waiting for the signed-in person's approval: those of the people linked to them, or of one of them. */
export function useTlWaiting(personId?: string): number {
  const uid = useSessionUserId();
  const q = useQuery({
    queryKey: ["tl", "waiting", uid, personId ?? null],
    enabled: !!uid,
    queryFn: async () => {
      let people = supabase.from("tl_people").select("id").eq("user_id", uid!).is("archived_at", null);
      if (personId) people = people.eq("id", personId);
      const mine = await people;
      if (mine.error) throw mine.error;
      const ids = ((mine.data ?? []) as Array<{ id: string }>).map((p) => p.id);
      if (!ids.length) return 0;
      const { data, error } = await supabase.from("tl_pieces").select("id").eq("status", "waiting_approval").in("person_id", ids);
      if (error) throw error;
      return (data ?? []).length;
    },
  });
  return q.data ?? 0;
}

/**
 * Puts a client's stuck work back in line once while its pages are open, and
 * says whether paid work can run there (spend). The sweep itself makes no paid
 * call; with spend and the tab on it may queue the proof read that waits.
 * Everything on a page shares the one sweep. Paid buttons are hidden, with no
 * note, until spend is known to be on.
 */
export function useClientSweep(clientId: string | undefined): { spend: boolean } {
  const q = useQuery({
    queryKey: ["tl-sweep", clientId],
    enabled: !!clientId,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    // A failed sweep is not an answer: spend stays unknown (the paid buttons stay hidden, quietly) and is asked again,
    // when another observer mounts and every 20 seconds meanwhile. QA 8 Dec 2026, A8-03.
    refetchInterval: (query) => (query.state.status === "error" ? 20_000 : false),
    queryFn: async () => {
      const a = await callTl("client.sweep", { client_id: clientId });
      if (!a.ok) {
        console.warn("[thought leadership] sweep not done:", a.message);
        throw new Error(a.message ?? "The sweep did not go through.");
      }
      return { spend: a.data?.spend === true };
    },
  });
  return { spend: q.data?.spend === true };
}

export const STUCK_MS = 5 * 60_000;

/**
 * Work asked for that the screen cannot see start yet: a job waits in line
 * for up to a minute before it takes its piece, person or site, and a second
 * press meanwhile queues nothing (one open job each). `ask()` after a press
 * that was taken holds the control as under way until `state` (what the rows
 * say) changes, or for 5 minutes, whichever comes first.
 */
export function useAsked(state: string, ms = STUCK_MS): { waiting: boolean; ask: () => void; since: number | null } {
  const [mark, setMark] = useState<{ state: string; until: number; at: number } | null>(null);
  useEffect(() => {
    if (!mark) return;
    const t = setTimeout(() => setMark(null), Math.max(0, mark.until - Date.now()));
    return () => clearTimeout(t);
  }, [mark]);
  // QA 6 Dec 2026, TLS-06: once the state has moved the press is answered. A status that comes back to the one stored
  // (ready, reading, ready) must not hold a finished read as under way again.
  useEffect(() => {
    if (mark && mark.state !== state) setMark(null);
  }, [mark, state]);
  const waiting = !!mark && mark.state === state && Date.now() < mark.until;
  return { waiting, since: waiting ? mark!.at : null, ask: () => setMark({ state, until: Date.now() + ms, at: Date.now() }) };
}

/**
 * Until when to keep looking for the plan a finished read queues
 * (learnJob.ts): 5 minutes after any of `people` leaves "reading". The plan
 * lands a minute or so after the person turns ready.
 */
export function useReadsLanding(people: TlPerson[] | undefined): number {
  const [until, setUntil] = useState(0);
  const reading = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!people) return;
    const now = new Set(people.filter((p) => p.status === "reading").map((p) => p.id));
    if (reading.current && [...reading.current].some((id) => !now.has(id))) setUntil(Date.now() + STUCK_MS);
    reading.current = now;
  }, [people]);
  return until;
}

/** Sweeps once more (no spend) when a piece has been writing or waiting for its image for 5 minutes while the page is open, so a dead job lets go. */
export function useStuckSweep(clientId: string | undefined, pieces: TlPiece[] | undefined) {
  const qc = useQueryClient();
  const since = useRef(new Map<string, number>());
  const done = useRef(false);
  useEffect(() => {
    if (!clientId || done.current) return;
    const now = Date.now();
    const busy = new Set((pieces ?? []).filter(working).map((p) => p.id));
    for (const id of [...since.current.keys()]) if (!busy.has(id)) since.current.delete(id);
    for (const id of busy) if (!since.current.has(id)) since.current.set(id, now);
    if (!since.current.size) return;
    const t = setTimeout(() => {
      done.current = true;
      void callTl("client.sweep", { client_id: clientId }).then(() => qc.invalidateQueries({ queryKey: ["tl"] }));
    }, Math.max(0, Math.min(...since.current.values()) + STUCK_MS - now));
    return () => clearTimeout(t);
  }, [clientId, pieces, qc]);
}

/** A person's LinkedIn connection as the server tells it (linkedin.status); never a token. */
export type TlLinkedIn =
  | { available: false }
  | { available: true; connected: boolean; expired: boolean; member_name: string | null; refused: string | null; holds: Record<string, "posting" | "unknown"> };

/**
 * Whether a person's LinkedIn is connected for posting. Reads as not
 * available (and the screens show nothing about LinkedIn) while the LinkedIn
 * app is not set up, and whenever the status cannot be read.
 */
export function useTlLinkedIn(personId: string | undefined): TlLinkedIn {
  const q = useQuery({
    queryKey: ["tl", "linkedin", personId],
    enabled: !!personId,
    retry: false,
    refetchInterval: (query) => {
      const d = query.state.data as TlLinkedIn | undefined;
      return d?.available && Object.values(d.holds ?? {}).includes("posting") ? 10_000 : false;
    },
    queryFn: async (): Promise<TlLinkedIn> => {
      const a = await callTl("linkedin.status", { person_id: personId });
      const d = a.data as Partial<Extract<TlLinkedIn, { available: true }>> | null;
      if (!a.ok || d?.available !== true) return { available: false };
      return { available: true, connected: d.connected === true, expired: d.expired === true, member_name: d.member_name ?? null, refused: d.refused ?? null, holds: d.holds ?? {} };
    },
  });
  return q.data ?? { available: false };
}

/** The public address of a piece's image in the generated-media bucket. */
export function tlImageUrl(path: string | null | undefined): string | null {
  return path ? supabase.storage.from("generated-media").getPublicUrl(path).data.publicUrl : null;
}
