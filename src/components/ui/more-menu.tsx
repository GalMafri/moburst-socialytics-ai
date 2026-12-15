import type { ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The secondary actions of a screen or a card, behind one "More" button, so
 * the one primary action stands alone. Items are DropdownMenuItem; a
 * destructive one takes `className="text-destructive"`.
 */
export function MoreMenu({ label = "More actions", children, compact = false, disabled, className, track }: {
  /** The accessible name of the trigger. */
  label?: string;
  children: ReactNode;
  /** An icon-only trigger, for a card. */
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  /** The fixed telemetry name of the trigger, such as "person.more". */
  track?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={compact ? "ghost" : "outline"} size={compact ? "icon-sm" : "sm"} aria-label={label} disabled={disabled} className={className} data-track={track}>
          <MoreHorizontal aria-hidden />
          {!compact && "More"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn("min-w-[12rem]")}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
