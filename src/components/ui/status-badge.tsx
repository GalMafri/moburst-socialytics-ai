import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * A state as a coloured pill: one colour per kind of state, from the tokens,
 * so "waiting" reads amber and "done" reads green on every screen.
 */
export type StatusTone = "neutral" | "info" | "warning" | "success" | "accent" | "destructive";

const TONE: Record<StatusTone, string> = {
  neutral: "bg-[rgba(255,255,255,0.08)] text-white/80 border-[rgba(255,255,255,0.12)]",
  info: "bg-info/15 text-info border-info/30",
  warning: "bg-warning/15 text-warning border-warning/30",
  success: "bg-success/15 text-success border-success/30",
  accent: "bg-primary/15 text-primary border-primary/30",
  destructive: "bg-destructive/15 text-destructive border-destructive/30",
};

export function StatusBadge({ tone, children, title, className }: { tone: StatusTone; children: ReactNode; title?: string; className?: string }) {
  return (
    <Badge variant="outline" title={title} className={cn("gap-1.5 max-w-full shrink-0 text-left break-words", TONE[tone], className)}>
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      {children}
    </Badge>
  );
}
