/**
 * The design status bar: one bar, bottom right, on every signed-in page, for
 * the designs the signed-in person asked for on any client. Mounted once in
 * App, outside the pages, so changing page never takes it away (until
 * 31 Dec 2026 each client's calendar drew a card per post, and leaving the
 * calendar dropped them all).
 *
 * Closed up it is one line; opened, it lists each design. X hides it, while
 * designs are running too, until the person asks for another one. It sits
 * over an open post panel, and pressing it does not close the panel
 * (inDesignStatusBar, asked by the Sheet and the Dialog). While it is up,
 * pages and pop-ups end above it, so it covers no button (index.css).
 */

import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Loader2, Sparkles, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useSessionUserId } from "@/hooks/useSessionUserId";
import { REQUEST_COLUMNS } from "@/components/reports/calendar/DesignRequestsContext";
import { postDesignUrl } from "@/lib/calendarPostUrl";
import { onDesignAsked } from "@/lib/designAsked";
import { designStatusLine, designStatusRows, type DesignStatusRow } from "@/lib/designStatus";
import type { DesignRequest } from "@/lib/designRequests";
import { WEEK_RUN_COLUMNS, type WeekRun } from "@/lib/designWeek";
import { MY_DESIGNS_KEY } from "./shared";

const HIDDEN_KEY = "socialytics.design-status.hidden";
const OPEN_KEY = "socialytics.design-status.open";
const POLL_MS = 6000;
/** Far enough back to hold every design that can still be on the bar. */
const LOOK_BACK_MS = 6 * 60 * 60 * 1000;
/** Pages without the app around them: signing in, and the approval page a client opens from a link. */
const OUTSIDE = /^\/(auth|login|logout|portal|oauth|approve)(\/|$)/;

// Storage can be unavailable (a private window); the choice then lasts for the visit.
function stored<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback; } catch { return fallback; }
}
function store(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* kept for the visit */ }
}

async function fetchMine(userId: string): Promise<{ requests: DesignRequest[]; runs: WeekRun[] }> {
  const since = new Date(Date.now() - LOOK_BACK_MS).toISOString();
  const [requests, runs] = await Promise.all([
    supabase.from("design_requests").select(REQUEST_COLUMNS).eq("requested_by", userId)
      .or(`status.eq.preparing,updated_at.gte.${since}`).order("created_at", { ascending: false }).limit(200),
    supabase.from("design_week_runs").select(WEEK_RUN_COLUMNS).eq("requested_by", userId)
      .or(`status.eq.running,updated_at.gte.${since}`).order("created_at", { ascending: false }).limit(20),
  ]);
  if (requests.error) throw requests.error;
  if (runs.error) throw runs.error;
  return {
    requests: (requests.data ?? []) as unknown as DesignRequest[],
    runs: ((runs.data ?? []) as unknown as WeekRun[]).map((r) => ({ ...r, posts: Array.isArray(r.posts) ? r.posts : [] })),
  };
}

export function DesignStatusBar() {
  const { isMoburstStaff } = useAuth();
  const { pathname } = useLocation();
  const userId = useSessionUserId();
  const outside = OUTSIDE.test(pathname);
  const [hidden, setHidden] = useState<string[]>(() => stored<string[]>(HIDDEN_KEY, []));
  const [open, setOpen] = useState<boolean>(() => stored<boolean>(OPEN_KEY, false));

  const { data } = useQuery({
    queryKey: [...MY_DESIGNS_KEY, userId],
    enabled: !!userId && !outside,
    queryFn: () => fetchMine(userId!),
    refetchInterval: (query) => {
      const now = query.state.data;
      return now?.requests.some((r) => r.status === "preparing") || now?.runs.some((r) => r.status === "running") ? POLL_MS : false;
    },
    // Current the moment the person comes back to the browser tab.
    refetchIntervalInBackground: true,
  });
  const qc = useQueryClient();
  useEffect(() => onDesignAsked(() => void qc.invalidateQueries({ queryKey: MY_DESIGNS_KEY })), [qc]);
  const rows = data && !outside ? designStatusRows(data.requests, data.runs, Date.now()).filter((r) => !hidden.includes(r.id)) : [];

  // Staff work on many clients, so each design says whose it is; a client's own user has one.
  const clientIds = [...new Set(rows.map((r) => r.clientId))].sort();
  const { data: names } = useQuery({
    queryKey: ["design-status-clients", clientIds],
    enabled: isMoburstStaff && clientIds.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data: clients, error } = await supabase.from("clients").select("id, name").in("id", clientIds);
      if (error) throw error;
      return new Map((clients ?? []).map((c) => [c.id as string, c.name as string]));
    },
  });

  const hide = () => {
    const next = [...hidden, ...rows.map((r) => r.id)].slice(-200);
    setHidden(next);
    store(HIDDEN_KEY, next);
  };
  const toggle = () => { setOpen(!open); store(OPEN_KEY, !open); };

  // The live region is on the page before there is anything to say. An open panel hides the page from a screen
  // reader except what is live, so a design asked for from the panel is announced, and the bar can be reached.
  return <div data-design-status-host aria-live="polite">{rows.length > 0 && <Bar rows={rows} names={names} open={open} onToggle={toggle} onHide={hide} />}</div>;
}

function Bar({ rows, names, open, onToggle, onHide }: { rows: DesignStatusRow[]; names?: Map<string, string>; open: boolean; onToggle: () => void; onHide: () => void }) {
  const navigate = useNavigate();
  const line = designStatusLine(rows);

  return (
    <section
      data-design-status
      aria-label="Your designs"
      // The page under an open panel takes no presses; the bar still does.
      style={{ pointerEvents: "auto" }}
      className="glass-elevated fixed bottom-4 right-4 z-[60] w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-[16px] print:hidden"
    >
      <div className="flex items-center gap-1 p-2 pl-3">
        <button type="button" data-track="design-status.toggle" onClick={onToggle} aria-expanded={open} aria-controls="design-status-list"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[8px] py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <StateIcon running={line.running} ready={rows.some((r) => r.ready > 0)} />
          <span className="t-h4 min-w-0 flex-1">{line.title}</span>
          {open ? <ChevronDown className="h-4 w-4 shrink-0 text-[#b1b7c1]" aria-hidden /> : <ChevronUp className="h-4 w-4 shrink-0 text-[#b1b7c1]" aria-hidden />}
        </button>
        <Button data-track="design-status.hide" variant="ghost" size="icon-sm" className="shrink-0" aria-label="Hide until the next design" onClick={onHide}><X /></Button>
      </div>
      {open && (
        <ul id="design-status-list" className="max-h-[min(50vh,20rem)] space-y-1 overflow-y-auto border-t border-[rgba(255,255,255,0.06)] p-2">
          {rows.map((row) => (
            <Row key={row.id} row={row} client={names?.get(row.clientId)} onOpen={async () => navigate(await postDesignUrl(row.clientId, row.postKey))} />
          ))}
        </ul>
      )}
      {line.running && (
        <div className="h-1 w-full bg-[rgba(255,255,255,0.06)]">
          <div className="h-full bg-[#b9e045] transition-[width] duration-500 ease-out" style={{ width: `${line.percent}%` }} role="progressbar" aria-label="Designs in progress" aria-valuenow={line.percent} aria-valuemin={0} aria-valuemax={100} />
        </div>
      )}
    </section>
  );
}

function StateIcon({ running, ready }: { running: boolean; ready: boolean }) {
  const Icon = running ? Loader2 : ready ? CheckCircle2 : Sparkles;
  return <Icon className={`h-4 w-4 shrink-0 ${running ? "animate-spin text-[#b9e045]" : ready ? "text-success" : "text-[#b9e045]"}`} aria-hidden />;
}

function Row({ row, client, onOpen }: { row: DesignStatusRow; client?: string; onOpen: () => Promise<void> }) {
  return (
    <li className="flex items-center gap-3 rounded-[12px] px-2 py-2 hover:bg-[rgba(255,255,255,0.03)]">
      <StateIcon running={row.running} ready={row.ready > 0} />
      <div className="min-w-0 flex-1">
        <p className="t-body break-words">{row.title}</p>
        <p className="t-label break-words">{client ? `${client} · ${row.stage}` : row.stage}</p>
      </div>
      <Button data-track="design-status.open-post" variant="ghost" size="sm" className="shrink-0" aria-label={`Open ${row.title}`} onClick={onOpen}>
        Open <ArrowRight aria-hidden />
      </Button>
    </li>
  );
}
