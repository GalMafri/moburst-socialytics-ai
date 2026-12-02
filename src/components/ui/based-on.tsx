import { cn } from "@/lib/utils";

/**
 * What a finding rests on. The report joins the basis of every fact it cites
 * with "; " (shownFields.basedOn), which made one grey line three lines long.
 * Several sources are listed one to a line under "Based on"; a single one
 * stays a sentence. Shared by SummaryPoints and InsightCard (first written for
 * the reports screens as src/components/reports/BasedOn.tsx).
 */
export function BasedOn({ text, className }: { text: string | null | undefined; className?: string }) {
  const parts = String(text ?? "")
    .split(/;\s+/)
    .map((p) => p.trim().replace(/\.$/, ""))
    .filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) return <p className={cn("t-label", className)}>Based on {parts[0]}.</p>;
  return (
    <div className={cn("space-y-1", className)}>
      <p className="t-label">Based on</p>
      <ul className="space-y-0.5 list-disc pl-5 marker:text-[#b9e045]">
        {parts.map((p, i) => (
          <li key={i} className="t-label break-words">{p}</li>
        ))}
      </ul>
    </div>
  );
}
