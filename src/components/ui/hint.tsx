/**
 * A short tooltip on anything (Hint), and an info icon that holds a detail
 * the screen does not need to say out loud (InfoTip). Each carries its own
 * provider, so a component that uses one renders anywhere, tests included.
 */

import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function Hint({ text, children, side = "top" }: { text: ReactNode; children: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} className="max-w-[280px] text-[13px] leading-[18px]">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * An info icon with its detail in a tooltip. label names the button for screen readers.
 * Hover and focus show the detail, as for any tooltip; a press also shows it and a second
 * press hides it, so a tap on a screen with no hover answers too (QA 6 Dec 2026: an info
 * icon that did nothing when pressed).
 */
export function InfoTip({ text, label = "More info", className }: { text: ReactNode; label?: string; className?: string }) {
  const [near, setNear] = useState(false);
  const [pinned, setPinned] = useState(false);
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip open={near || pinned} onOpenChange={setNear}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={label}
            onClick={() => setPinned((p) => !p)}
            onBlur={() => setPinned(false)}
            className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", className)}
          >
            <Info className="h-3.5 w-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" onEscapeKeyDown={() => setPinned(false)} className="max-w-[280px] text-[13px] leading-[18px]">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A small status pill: tone sets its colour. */
export function StatusPill({ tone = "neutral", icon, children, className, title }: {
  tone?: "neutral" | "success" | "warning" | "accent";
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  const tones = {
    neutral: "bg-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.08)] text-[#d1d5db]",
    success: "bg-success/10 border-success/20 text-success",
    warning: "bg-warning/10 border-warning/25 text-warning",
    accent: "bg-[rgba(185,224,69,0.10)] border-[rgba(185,224,69,0.25)] text-[#b9e045]",
  } as const;
  return (
    <span title={title} className={cn("inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 t-badge text-left break-words [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0", tones[tone], className)}>
      {icon}
      {children}
    </span>
  );
}
