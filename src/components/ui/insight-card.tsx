import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { splitSentences } from "@/lib/prose";
import { BasedOn } from "@/components/ui/based-on";

/**
 * One AI insight as a scannable card: the first sentence as the headline, the rest
 * as body, and the numbers mentioned pulled out as chips. Nothing is dropped; the
 * full text stays on the card. Used for key insights, takeaways, opportunities.
 */
export function splitHeadline(text: string): { headline: string; body: string } {
  const t = String(text || "").trim();
  // 1. A short lead-in before a colon ("Channel mix remains the clearest gap: …").
  const colon = t.indexOf(": ");
  if (colon > 8 && colon < 90) return { headline: t.slice(0, colon), body: t.slice(colon + 2).trim() };
  // 2. A first sentence of reasonable length.
  const m = t.match(/^(.{20,110}?[.!?])\s+(?=[A-Z0-9"“])/);
  if (m) return { headline: m[1], body: t.slice(m[0].length).trim() };
  if (t.length <= 110) return { headline: t, body: "" };
  // 3. A long sentence: break at the first clause boundary between 40 and 110 characters.
  const clause = t.slice(40, 110).search(/[,;:]\s|\s(?:but|while|which|so|because|and)\s/);
  if (clause >= 0) {
    const cut = 40 + clause;
    const sep = t[cut] === " " ? cut : cut + 1;
    return { headline: t.slice(0, cut).replace(/[,;:]$/, ""), body: t.slice(sep).trim().replace(/^[,;:]\s*/, "") };
  }
  // 4. Otherwise cut at the last word boundary before 100 characters.
  const space = t.lastIndexOf(" ", 100);
  return space > 40 ? { headline: t.slice(0, space), body: t.slice(space + 1) } : { headline: t, body: "" };
}

const METRIC = /(?:[-+−]?\d[\d,.]*\s?%|\$\d[\d,.]*[KMB]?|\b\d[\d,.]*[KMB]\b|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?x\b)/g;

export function extractMetrics(text: string, max = 3): string[] {
  const out: string[] = [];
  // The 1,000 of a rate ("3.6 per 1,000 followers") is its unit, never a figure of its own.
  for (const m of String(text || "").replace(/\bper 1,000\b/gi, "per thousand").matchAll(METRIC)) {
    const v = m[0].replace(/\s+/g, "");
    if (!out.includes(v)) out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

export function InsightCard({
  text,
  index,
  icon,
  label,
  accent = false,
  className,
  footer,
  basedOn,
}: {
  text: string;
  index?: number;
  icon?: ReactNode;
  label?: string;
  accent?: boolean;
  className?: string;
  footer?: ReactNode;
  /** The numbers the insight rests on, in words (report insights, supabase/functions/_shared/reports/shownFields.ts). */
  basedOn?: string;
}) {
  const { headline, body } = splitHeadline(text);
  const bodyPoints = body ? splitSentences(body) : [];
  // The figures the insight turns on, as chips under the headline. The card
  // promised these from the day it was written and never drew them, so an
  // insight arrived as a paragraph with its numbers buried in the third line.
  const metrics = extractMetrics(text);
  return (
    <article className={cn("glass-inner p-4 flex flex-col gap-3 min-w-0", accent && "border-[rgba(185,224,69,0.35)]", className)}>
      <div className="flex items-start gap-3">
        {index != null && (
          <span className="flex-shrink-0 h-7 w-7 rounded-full bg-primary text-primary-foreground t-badge flex items-center justify-center mt-0.5">{index}</span>
        )}
        {icon && index == null && <span className="flex-shrink-0 mt-0.5 text-primary">{icon}</span>}
        <div className="min-w-0 space-y-1.5">
          {label && <p className="t-subhead">{label}</p>}
          <h3 className="t-h3 leading-snug">{headline}</h3>
          {metrics.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {metrics.map((m) => (
                <span key={m} className="t-label !text-white tabular-nums rounded-full px-2.5 py-0.5 bg-[rgba(255,255,255,0.06)]">
                  {m}
                </span>
              ))}
            </div>
          )}
          {/* The rest of the insight as points, one sentence each, rather than
              one paragraph (UI pass, 2 Dec 2026: the longest walls of text on
              both reports were these card bodies). One sentence stays a line. */}
          {bodyPoints.length > 1 ? (
            <ul className="space-y-1.5">
              {bodyPoints.map((point, i) => (
                <li key={i} className="t-body flex gap-3 max-w-[66ch]">
                  <span aria-hidden className="text-[#b9e045]">•</span>
                  <span className="min-w-0">{point}</span>
                </li>
              ))}
            </ul>
          ) : (
            body && <p className="t-body max-w-[66ch]">{body}</p>
          )}
          <BasedOn text={basedOn} />
        </div>
      </div>
      {footer && <div className="flex items-center justify-end gap-3 mt-auto">{footer}</div>}
    </article>
  );
}

/** A responsive grid of InsightCards. */
export function InsightGrid({ items, numbered = true, label, icon, className, basedOn }: { items: string[]; numbered?: boolean; label?: string; icon?: ReactNode; className?: string; basedOn?: Array<string | undefined> }) {
  if (!items?.length) return null;
  // Three columns is right for one-line insights and wrong for paragraphs: a
  // 330-character insight in a 369px column is seven lines. Long ones get two.
  const longest = items.reduce((n, t) => Math.max(n, String(t || "").length), 0);
  return (
    <div className={cn("grid gap-3 md:grid-cols-2", longest <= 240 && "xl:grid-cols-3", className)}>
      {items.map((t, i) => (
        <InsightCard key={i} text={t} index={numbered ? i + 1 : undefined} icon={icon} label={label} basedOn={basedOn?.[i]} />
      ))}
    </div>
  );
}
