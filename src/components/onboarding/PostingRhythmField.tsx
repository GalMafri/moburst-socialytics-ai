/**
 * How many posts a week each platform gets on the calendar. The weekly plan
 * works this out on its own for every client: the platforms its content
 * strategy plans, from the client's own posts (the strategy's pace for a new
 * platform), else its competitors', else the companies the app tracks. The field shows
 * what the latest plan followed and where it came from; a number here
 * overrides it for that platform (0 leaves the platform out). Lital, 19 Oct
 * 2026.
 */

import { Input } from "@/components/ui/input";
import { InfoTip } from "@/components/ui/hint";
import { Label } from "@/components/ui/label";
import { rateWords, sourceWords, type ResolvedRhythmLine, type RhythmSourcesSummary } from "@/lib/postingRhythm";
import { platformName } from "../../../supabase/functions/_shared/calendar/evidence";

export function PostingRhythmField({ platforms, value, resolved, sources, onChange }: {
  platforms: string[];
  /** Platform to posts per week, as typed ("" follows the plan's own rhythm). */
  value: Record<string, string>;
  /** What the latest plan resolved per platform; null before the client's first plan. */
  resolved: ResolvedRhythmLine[] | null;
  /** Where the latest plan's platforms came from. */
  sources?: RhythmSourcesSummary | null;
  onChange: (next: Record<string, string>) => void;
}) {
  // QA 2 Dec 2026, F1-05: one row per platform as the planner names it
  // (_shared/calendar/evidence.ts platformName). The client's "Twitter/X" and
  // the plan's "X" were two rows, one saying X was not in the plan. A row
  // shows the client's own name for the platform when it has one.
  const rows = new Map<string, string>();
  for (const n of [...platforms, ...(resolved ?? []).map((l) => l.platform), ...Object.keys(value)]) {
    const key = platformName(n);
    if (key && !rows.has(key)) rows.set(key, n);
  }
  const byPlatform = new Map((resolved ?? []).map((l) => [platformName(l.platform), l]));
  const unrated = new Set((sources?.unrated ?? []).map((p) => platformName(p)));
  // The number typed for a platform, under whichever name it was saved.
  const typedKey = (key: string) => Object.keys(value).find((k) => platformName(k) === key);
  const outside = (platform: string) => (unrated.has(platformName(platform))
    ? "Not in the plan: there are no posting numbers for it yet"
    : sources?.platforms === "strategy" ? "Not in the plan: the content strategy leaves it out for now"
    : sources?.platforms === "published_90d" ? "Not in the plan: no posts here in the last 90 days" : "Not in the plan");
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Label>Posts per week</Label>
        <InfoTip label="About posts per week" text="Each week follows the content strategy and how often the client posts. Enter a number to change it, or 0 to leave a platform out." />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {[...rows].map(([key, platform]) => {
          const line = byPlatform.get(key);
          const saved = typedKey(key);
          return (
            <div key={key} className="glass-inner flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="t-body">{platform}</p>
                {line ? (
                  <>
                    <p className="t-secondary">{rateWords(line.average)}</p>
                    {sourceWords(line.source) && <p className="t-secondary">{sourceWords(line.source)}</p>}
                  </>
                ) : (
                  <p className="t-secondary">{resolved ? outside(platform) : "Worked out when its first week is planned"}</p>
                )}
              </div>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={7}
                className="w-20 text-right"
                aria-label={`${platform} posts per week`}
                placeholder={line && line.average >= 1 ? String(Math.min(7, Math.round(line.average))) : ""}
                value={saved ? value[saved] ?? "" : ""}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9]/g, "").slice(0, 1);
                  const next = { ...value };
                  if (saved) delete next[saved];
                  if (raw !== "") next[saved ?? platform] = String(Math.min(7, Number(raw)));
                  onChange(next);
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
