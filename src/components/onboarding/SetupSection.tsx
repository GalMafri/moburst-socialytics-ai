import type { ReactNode } from "react";
import { InfoTip } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

/**
 * A band on the client setup page: an eyebrow and a title across the top,
 * with the form below it at full width. What the section is for sits in an
 * info icon beside the title (and is read out with it), so the page shows
 * its fields instead of a column of explanations.
 */
export function SetupSection({ id, eyebrow, title, description, meta, action, children, className }: {
  id?: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  /** What the section is for: shown in a tooltip beside the title. */
  description?: ReactNode;
  /** Short facts that belong with the heading: status badges, a count. */
  meta?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const name = typeof title === "string" ? title : typeof eyebrow === "string" ? eyebrow : "this section";
  return (
    <section id={id} className={cn("glass !overflow-visible scroll-mt-[156px]", className)}>
      <header className="px-card pt-card pb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[rgba(255,255,255,0.06)]">
        <div className="min-w-0 space-y-1">
          {eyebrow && <p className="t-subhead !text-[#b9e045]">{eyebrow}</p>}
          <h2 className="t-h3 flex items-center gap-2">
            {title}
            {description && <InfoTip text={description} label={`About ${name}`} />}
          </h2>
          {description && <div className="sr-only">{description}</div>}
          {meta && <div className="flex flex-wrap items-center gap-2 pt-1">{meta}</div>}
        </div>
        {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
      </header>
      <div className="p-card min-w-0 space-y-4">{children}</div>
    </section>
  );
}
