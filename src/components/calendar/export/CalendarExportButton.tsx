/**
 * Export PDF on a client's calendar (social team, 2 Dec 2026): staff choose
 * the week on screen or their own dates, and the networks, and get a PDF of
 * the posts with their designs and full copy to send to the client for
 * approval (src/lib/calendarExport.ts). It reads only what the calendar
 * already reads, and only once it is opened. A press that cannot work is
 * held with its reason; nothing here reports a failure.
 */

import { useMemo, useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readAll } from "@/lib/readAll";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Segment, SegmentedGroup } from "@/components/ui/segmented";
import { addDays, todayIn, type CalendarPostRow } from "@/lib/calendarPosts";
import {
  PopupBlockedError,
  buildCalendarExport,
  calendarExportHtml,
  exportCountLabel,
  exportPlatforms,
  notNowPlatformKeys,
  printCalendarExport,
  rangeLabel,
  type ExportIteration,
} from "@/lib/calendarExport";

const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** The longest stretch one PDF holds. */
const MAX_DAYS = 92;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type LogoSurface = { logo_path?: string | null; background?: string | null };

/** The client's logo and the surface its designs put it on, as the app draws it (ClientLogo). */
function logoOf(row: { logo_url?: string | null; design_brand_settings?: LogoSurface | LogoSurface[] | null } | null | undefined) {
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

/** Why the dates cannot be exported as they are, or null. */
function datesProblem(from: string, to: string): string | null {
  if (!DATE.test(from) || !DATE.test(to)) return "Choose a start and an end date.";
  if (to < from) return "The end date comes before the start date.";
  if (addDays(from, MAX_DAYS - 1) < to) return "Choose up to three months at a time.";
  return null;
}

export function CalendarExportButton({ clientId, clientName, week, timeZone, posts }: {
  clientId: string;
  clientName: string;
  /** The Monday of the week on screen. */
  week: string;
  timeZone: string;
  /** The calendar's posts, as the page read them. */
  posts: CalendarPostRow[];
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"week" | "dates">("week");
  const [dates, setDates] = useState({ from: week, to: addDays(week, 6) });
  /** Networks someone unticked; every other network with posts is in. */
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [blocked, setBlocked] = useState(false);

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
      return data as { name?: string | null; logo_url?: string | null; design_brand_settings?: LogoSurface | LogoSurface[] | null } | null;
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
    ?? (chosen.length === 0 ? "Check at least one network to export." : null)
    ?? (total === 0 ? "No posts in these dates yet." : null);

  const exportNow = () => {
    if (held || !doc) return;
    const html = calendarExportHtml(doc, {
      client: { name: client.data?.name || clientName, ...logoOf(client.data) },
      from,
      to,
      origin: window.location.origin,
      preparedOn: todayIn(timeZone),
      timeZone,
    });
    try {
      printCalendarExport(html);
      setBlocked(false);
      setOpen(false);
      toast.success("Your PDF is ready to save from the print dialog.");
    } catch (err) {
      // The browser kept the print window closed; the dialog says how to let it open.
      console.warn("[calendar export] not opened", err);
      if (err instanceof PopupBlockedError) setBlocked(true);
    }
  };

  const toggle = (key: string) => setLeft((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) { setMode("week"); setDates({ from: week, to: addDays(week, 6) }); setLeft(new Set()); setBlocked(false); }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><FileDown className="h-3.5 w-3.5 mr-1.5" />Export PDF</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="t-h3">Export for client approval</DialogTitle>
          <DialogDescription>A PDF of the posts with their designs and full copy, ready to send to the client.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <SegmentedGroup label="Dates">
              <Segment active={mode === "week"} onClick={() => setMode("week")}>Week on screen</Segment>
              <Segment active={mode === "dates"} onClick={() => setMode("dates")}>Choose dates</Segment>
            </SegmentedGroup>
            {mode === "dates" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="export-from">From</Label>
                  <Input id="export-from" type="date" value={dates.from} onChange={(e) => setDates((d) => ({ ...d, from: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="export-to">To</Label>
                  <Input id="export-to" type="date" value={dates.to} onChange={(e) => setDates((d) => ({ ...d, to: e.target.value }))} />
                </div>
              </div>
            )}
            {!problem && <p className="t-secondary">{rangeLabel(from, to)}</p>}
          </div>

          {networks.length > 0 && (
            <div className="space-y-2">
              <p className="t-subhead">Networks</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {networks.map((n) => (
                  <div key={n.key} className="flex items-center gap-2">
                    <Checkbox id={`export-network-${n.key}`} checked={!left.has(n.key)} onCheckedChange={() => toggle(n.key)} />
                    <Label htmlFor={`export-network-${n.key}`}>{n.name}</Label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!held && doc && <p className="t-body">{exportCountLabel(doc.counts)}</p>}
          <Button className="w-full" onClick={exportNow} disabled={!!held} why={held ? "Choose dates with posts and at least one network first." : null}>
            <FileDown className="h-4 w-4 mr-2" />Export
          </Button>
          {held
            ? <p className="t-secondary">{held}</p>
            : <p className="t-secondary">The PDF opens in a new window. In its print dialog, pick Save as PDF.</p>}
          {blocked && <p role="status" className="t-secondary">Allow pop-ups for this site, then export again.</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
