/**
 * The dates and networks a calendar export or an approval link is made of
 * (Export PDF, 2 Dec 2026; Send for approval, 17 Dec 2026). Both dialogs
 * choose the week on screen or their own dates and the networks the same way,
 * read the same designs, strategy and client, and build the same document
 * (src/lib/calendarExport.ts). Nothing is read until the dialog opens.
 */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readAll } from "@/lib/readAll";
import { addDays, type CalendarPostRow } from "@/lib/calendarPosts";
import { buildCalendarExport, exportPlatforms, notNowPlatformKeys, type ExportIteration } from "@/lib/calendarExport";

const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** The longest stretch one export or link holds. */
const MAX_DAYS = 92;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type LogoSurface = { logo_path?: string | null; background?: string | null };
export type ClientFaceRow = { name?: string | null; logo_url?: string | null; design_brand_settings?: LogoSurface | LogoSurface[] | null } | null;

/** The client's logo and the surface its designs put it on, as the app draws it (ClientLogo). */
export function logoOf(row: ClientFaceRow | undefined) {
  const raw = row?.design_brand_settings;
  const settings = (Array.isArray(raw) ? raw[0] : raw) ?? null;
  let stored: string | null = null;
  if (settings?.logo_path) {
    try {
      stored = supabase.storage.from("generated-media").getPublicUrl(settings.logo_path).data.publicUrl || null;
    } catch {
      stored = null;
    }
  }
  const background = settings?.background && COLOR.test(settings.background.trim()) ? settings.background.trim() : null;
  return { logoUrl: stored || row?.logo_url || null, logoBackground: background };
}

/** Why the dates cannot be used as they are, or null. */
export function datesProblem(from: string, to: string): string | null {
  if (!DATE.test(from) || !DATE.test(to)) return "Choose a start and an end date.";
  if (to < from) return "The end date comes before the start date.";
  if (addDays(from, MAX_DAYS - 1) < to) return "Choose up to three months at a time.";
  return null;
}

export function useExportSelection({ clientId, week, timeZone, posts, open, noNetworkLine }: {
  clientId: string;
  /** The Monday of the week on screen. */
  week: string;
  timeZone: string;
  /** The calendar's posts, as the page read them. */
  posts: CalendarPostRow[];
  /** The dialog is open: nothing is read before. */
  open: boolean;
  /** What the dialog says when every network is unticked. */
  noNetworkLine: string;
}) {
  const [mode, setMode] = useState<"week" | "dates">("week");
  const [dates, setDates] = useState({ from: week, to: addDays(week, 6) });
  /** Networks someone unticked; every other network with posts is in. */
  const [left, setLeft] = useState<Set<string>>(new Set());

  const from = mode === "week" ? week : dates.from;
  const to = mode === "week" ? addDays(week, 6) : dates.to;

  // Read again until it answers: an export never goes out on half the facts.
  const again = (q: { state: { status: string } }) => (q.state.status === "error" ? 5_000 : false);
  const iterations = useQuery({
    queryKey: ["calendar-export-iterations", clientId],
    enabled: open,
    refetchInterval: again,
    queryFn: async () => {
      // The designs and copy edits the board reads: rejected and archived rows have left it.
      // The database answers at most 1,000 rows to one request: page through them all.
      return readAll<ExportIteration>((a, b) => supabase
        .from("post_iterations")
        .select("id, calendar_post_key, platform, post_copy, hashtags, cta, version, media_urls, variant_angle, variant_group_id, is_selected, is_approved, created_at")
        .eq("client_id", clientId)
        .is("rejected_at", null)
        .is("archived_at", null)
        .order("created_at", { ascending: false })
        .order("id")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- readAll takes any paged query.
        .range(a, b) as any);
    },
  });
  const notNow = useQuery({
    queryKey: ["calendar-export-not-now", clientId],
    enabled: open,
    refetchInterval: again,
    queryFn: async () => {
      const [strategy, edits] = await Promise.all([
        supabase.from("content_strategies").select("platforms, sections").eq("client_id", clientId).maybeSingle(),
        supabase.from("content_strategy_edits").select("section_key, text, value").eq("client_id", clientId).eq("section_key", "not_now"),
      ]);
      if (strategy.error) throw strategy.error;
      if (edits.error) throw edits.error;
      return notNowPlatformKeys(strategy.data as { platforms?: unknown; sections?: Record<string, unknown> } | null, edits.data ?? []);
    },
  });
  const client = useQuery({
    queryKey: ["calendar-export-client", clientId],
    enabled: open,
    refetchInterval: again,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("name, logo_url, design_brand_settings(logo_path, background)").eq("id", clientId).maybeSingle();
      if (error) throw error;
      return data as ClientFaceRow;
    },
  });

  const ready = iterations.isSuccess && notNow.isSuccess && client.isSuccess;
  const skipped = useMemo(() => notNow.data ?? new Set<string>(), [notNow.data]);
  const problem = mode === "dates" ? datesProblem(from, to) : null;
  // The networks are offered once the Not now list is read, so a Not now network never shows for a moment.
  const networks = useMemo(() => (problem || !notNow.isSuccess ? [] : exportPlatforms(posts, from, to, skipped)), [posts, from, to, skipped, problem, notNow.isSuccess]);
  const chosen = networks.filter((n) => !left.has(n.key)).map((n) => n.key);
  const doc = useMemo(
    () => (problem ? null : buildCalendarExport({ rows: posts, iterations: iterations.data ?? [], from, to, platforms: chosen, notNow: skipped, timeZone })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chosen is derived from networks and left.
    [posts, iterations.data, from, to, networks, left, skipped, timeZone, problem],
  );
  const total = doc ? doc.counts.posts + doc.counts.stories : 0;
  const held = problem
    ?? (!ready ? "Reading the designs and the strategy." : null)
    ?? (networks.length === 0 ? "No posts in these dates yet." : null)
    ?? (chosen.length === 0 ? noNetworkLine : null)
    ?? (total === 0 ? "No posts in these dates yet." : null);

  const toggle = (key: string) => setLeft((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  /** Back to the week on screen with every network, as the dialog opens. */
  const reset = () => { setMode("week"); setDates({ from: week, to: addDays(week, 6) }); setLeft(new Set()); };

  return { mode, setMode, dates, setDates, left, toggle, reset, from, to, problem, networks, chosen, doc, held, client: client.data ?? null };
}

export type ExportSelection = ReturnType<typeof useExportSelection>;
