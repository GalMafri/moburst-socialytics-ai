/**
 * Work that takes minutes, shown while it runs (2 Dec 2026: a draft takes 1 to
 * 3 minutes and an image about one, and the screen showed nothing in between,
 * so a press read as dead). A live clock, how long it usually takes, and a
 * bar that fills toward the usual time and waits near the end until the work
 * lands. Nothing here is a failure note: when the work takes longer the bar
 * simply stays near full.
 */

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** Minutes and seconds, as a clock reads: 0:42, 2:05. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** How far the bar fills after `elapsed` of a job that usually takes `typical`: toward 90%, never full. */
export function fillOf(elapsed: number, typical: number): number {
  if (typical <= 0) return 90;
  return Math.round(Math.min(90, (Math.max(0, elapsed) / typical) * 80));
}

function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

export function JobProgress({ label, usually, hint, typicalMs, since, className, compact = false }: {
  /** What is being done: "Writing the draft". */
  label: string;
  /** How long it usually takes, in words: "Usually 1 to 3 minutes". */
  usually: string;
  /** A second short sentence after it. */
  hint?: string;
  typicalMs: number;
  /** When the work was asked for or taken up (ms or ISO); now when unknown. */
  since?: number | string | null;
  className?: string;
  compact?: boolean;
}) {
  const [mounted] = useState(() => Date.now());
  const now = useNow();
  const start = typeof since === "number" ? since : since ? Date.parse(since) || mounted : mounted;
  const elapsed = Math.min(now - start, 60 * 60_000);
  const fill = fillOf(elapsed, typicalMs);
  return (
    <div role="status" aria-live="polite" className={cn("glass-inner space-y-3", compact ? "p-3" : "p-inner", className)} data-testid="job-progress">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="t-h4 inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />{label}</span>
        <span className="t-label tabular-nums" aria-label="Time so far">{clock(elapsed)}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[rgba(255,255,255,0.08)]" aria-hidden>
        <div className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear" style={{ width: `${fill}%` }} />
      </div>
      <p className="t-label">{usually}.{hint ? ` ${hint}` : ""}</p>
    </div>
  );
}
