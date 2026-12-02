/**
 * 02 Where we start: per platform, today's numbers (followers, posts a week
 * over the last 90 days, median engagement per post, and the rate the data
 * allows: per impression on connected accounts, per view on public TikTok and
 * YouTube; a number nobody has is left out), and the brand against the
 * competitors we chose, the brand in lime. How each platform is measured sits
 * behind a disclosure, which the PDF opens.
 */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Favicon } from "@/components/ui/favicon";
import { RankedBars } from "@/components/ui/bars";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PlatformBadge } from "@/lib/platform-config";
import { displayCompanyName } from "@/lib/companyName";
import { basisChip, COMPARABLE_MIN_POSTS, figure, percentOf, rateLabel, textLines, type PagePlatform } from "@/lib/strategyView";
import { metricWords, type Goal } from "../../../supabase/functions/_shared/strategy/sections";
import type { PlatformFigures } from "../../../supabase/functions/_shared/strategy/basis";
import { latestCompetitorSet, selectedCompetitors } from "../../../supabase/functions/_shared/strategy/competitorSet";
import { TextLines } from "./TextLines";
import { EditButton, EditedChip, useSectionEdit, type SectionProps } from "./StrategySection";

const nameKey = (name: string) => displayCompanyName(name).trim().toLowerCase();

/**
 * The websites of the client's chosen competitors, by display name, so their
 * bars carry the site's icon. Empty when the set cannot be read: the bars
 * then show the names alone.
 */
export function useCompetitorSites(clientId: string): Map<string, string> {
  const q = useQuery({
    queryKey: ["strategy-competitor-sites", clientId],
    enabled: !!clientId,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const sites = new Map<string, string>();
      try {
        const { data: set, error } = await latestCompetitorSet(supabase, clientId);
        if (error || !set) return sites;
        const { data } = await selectedCompetitors(supabase, (set as { id: string }).id, "name, website_url");
        for (const c of (data ?? []) as unknown as Array<{ name: string | null; website_url: string | null }>) {
          if (c.name && c.website_url) sites.set(nameKey(c.name), c.website_url);
        }
      } catch {
        // The bars show the names alone.
      }
      return sites;
    },
  });
  return q.data ?? new Map();
}

/** A bar's name, with the company's icon or the client's logo before it when there is one. */
function BarName({ name, icon }: { name: string; icon?: { site?: string; logo?: string | null } }) {
  return (
    <>
      {icon?.logo ? <img src={icon.logo} alt="" className="h-5 w-5 shrink-0 rounded-[8px] object-contain bg-white/10" /> : icon?.site ? <Favicon url={icon.site} /> : null}
      <span title={name} className="min-w-0">{name}</span>
    </>
  );
}
import { EditSheet } from "./EditSheet";

/** A platform's figures; a strategy written on 2 Nov has only its 90-day baseline. */
export function figuresOf(p: PagePlatform): (PlatformFigures & { known: boolean }) | null {
  if (p.figures) return { ...p.figures, known: true };
  if (!p.baseline) return null;
  return {
    platform: p.platform, basis: "measured", posts: p.baseline.posts, posts_per_week: p.baseline.posts_per_week, median_engagement: p.baseline.median_engagement,
    rate: p.baseline.engagement_rate, rate_kind: p.baseline.engagement_rate === null ? null : "impression", followers: null, known: false,
  };
}

function Comparison({ client, p, f, sites, logo }: { client: string; p: PagePlatform; f: PlatformFigures; sites?: Map<string, string>; logo?: string | null }) {
  // A competitor read on a handful of posts says nothing about its pace, so it has no bar.
  const comps = (p.competitors ?? []).filter((c) => (c.posts ?? 0) >= COMPARABLE_MIN_POSTS);
  if (!comps.length || f.basis === "none") return null;
  const bars = (title: string, mine: number | null, theirs: (c: (typeof comps)[number]) => number | null, legend: boolean) => {
    const rows = [
      ...(mine === null ? [] : [{ key: "brand", label: <BarName name={client} icon={{ logo }} />, name: client, value: mine, emphasized: true }]),
      ...comps.flatMap((c) => { const v = theirs(c); const name = displayCompanyName(c.company); return v === null ? [] : [{ key: c.company, label: <BarName name={name} icon={{ site: sites?.get(nameKey(c.company)) }} />, name, value: v }]; }),
    ];
    if (rows.length < 2) return null;
    return (
      <div className="space-y-3 min-w-0">
        <p className="t-subhead">{title}</p>
        <RankedBars rows={rows} emphasis legend={legend ? { subject: client, others: "Competitors" } : undefined} />
      </div>
    );
  };
  const engagement = bars("Engagement per post", f.basis === "thin" ? null : f.median_engagement, (c) => c.median_engagement, true);
  const posts = bars("Posts a week", f.posts_per_week, (c) => c.posts_per_week, !engagement);
  return (
    // One measure above the other, the legend once under both: side by side, the bars were too short to compare.
    <div className="space-y-5" data-testid={`strategy-compare-${p.key}`}>
      {posts}
      {engagement}
    </div>
  );
}

export function PlatformStart({ client, p, sites, logo }: { client: string; p: PagePlatform; sites?: Map<string, string>; logo?: string | null }) {
  const f = figuresOf(p);
  if (!f) return null;
  return (
    <article className="glass p-card space-y-4 min-w-0 break-inside-avoid" data-testid={`strategy-start-${p.key}`}>
      <div className="flex flex-wrap items-center gap-2">
        <PlatformBadge platform={p.platform} />
        {f.known && <Badge variant="outline">{basisChip(f.basis)}</Badge>}
      </div>
      {/* Short labels with the measure under the figure, so a tile never cuts its own name off at phone width. A figure nobody has gets no tile. */}
      <StatGrid min={120}>
        {f.followers !== null && Number.isFinite(f.followers) && <StatCard size="compact" label="Followers" value={figure(f.followers)} />}
        <StatCard size="compact" label="Posts" value={f.posts === 0 ? "No posts yet" : figure(f.posts_per_week)} sub="a week, last 90 days" />
        {(f.basis === "thin" || f.median_engagement !== null) && <StatCard size="compact" label="Engagement" value={f.basis === "thin" ? "Not enough posts yet" : figure(f.median_engagement)} sub="median per post" />}
        {f.rate_kind && f.rate !== null && <StatCard size="compact" label="Rate" value={percentOf(f.rate)} sub={rateLabel(f.rate_kind)} />}
      </StatGrid>
      <Comparison client={client} p={p} f={f} sites={sites} logo={logo} />
    </article>
  );
}

const MEASURED_BY: Record<string, string> = { measured: "Impressions, reach and engagement from connected accounts", public: "Public posts and their engagement", thin: "A few public posts, so only posts a week and followers", none: "No public posts yet, so posts a week" };

/** How each platform is measured, from the goals and the data basis, and a 2 Nov measures section or a person's version of it. */
export function Measures({ platforms, goals, ...props }: SectionProps & { platforms: PagePlatform[]; goals: Goal[] }) {
  const e = useSectionEdit(props);
  const text = typeof e.shown === "string" ? e.shown.trim() : "";
  const rows = platforms.filter((p) => p.state !== "not_now").map((p) => ({ p, f: figuresOf(p), goals: goals.filter((g) => g.platform === p.platform) }));
  return (
    <details className="glass p-card group" data-testid="strategy-measures">
      <summary className="t-h4 cursor-pointer select-none">How each platform is measured</summary>
      <div className="mt-4 space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Platform</TableHead>
              <TableHead>Data</TableHead>
              <TableHead>What the goals measure</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ p, f, goals: g }) => (
              <TableRow key={p.key}>
                <TableCell><PlatformBadge platform={p.platform} size="sm" /></TableCell>
                <TableCell className="t-body">{f?.known ? MEASURED_BY[f.basis] : "From the client's posts"}</TableCell>
                <TableCell className="t-body">{g.length ? g.map((x) => `${metricWords(x.metric)}, ${x.direction}`).join("; ") : "Posts a week"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {text && (
          <div className="glass-inner p-inner space-y-2">
            <div className="flex items-start justify-between gap-3">
              <p className="t-subhead pt-1.5">The team's measures</p>
              <div className="flex items-center gap-2"><EditedChip e={e} /><EditButton e={e} label="the measures" /></div>
            </div>
            <TextLines lines={textLines(text)} />
          </div>
        )}
      </div>
      <EditSheet e={e} title="Measures" />
    </details>
  );
}
