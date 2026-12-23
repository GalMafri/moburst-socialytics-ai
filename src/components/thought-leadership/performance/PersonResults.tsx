/**
 * One person's results: the period's figures, every post against their usual, the posts written here beside the rest,
 * what works and what to avoid, with the posts behind it and what the next posts do with it, and the posts themselves.
 */

import { useState } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompareBars } from "@/components/ui/bars";
import { EmptyState } from "@/components/ui/empty-state";
import { Section } from "@/components/ui/section";
import { Segment, SegmentedGroup } from "@/components/ui/segmented";
import { DELTA_MIN_BASE, StatCard, StatGrid } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { PostRows } from "@/components/thought-leadership/performance/PostRows";
import { ResultsChart } from "@/components/thought-leadership/performance/ResultsChart";
import { compactNumber } from "@/lib/display";
import {
  bestOf, COUNT_LABEL, droppedOf, findingsOf, followed, inPeriod, nextPieces, postsBehind, resultLine, typical,
  type CountKey, type Finding, type ResultsRange,
} from "@/lib/tlPerformance";
import type { TlPersonPost, TlPiece } from "@/lib/thoughtLeadership";

const KEYS: CountKey[] = ["reactions", "comments", "reposts"];
const SHOWN = 10;
const BEHIND = 5;
const total = (p: TlPersonPost) => (p.reactions ?? 0) + (p.comments ?? 0) + (p.reposts ?? 0);
/** The change from the period before; a small base reads "from 3 to 5", which needs no more words. */
const since = (from: number, to: number) => ({ percent: null, from, to, ...(from >= DELTA_MIN_BASE ? { label: "vs. before" } : {}) });

function FindingRow({ finding, posts, upcoming }: { finding: Finding; posts: TlPersonPost[]; upcoming: TlPiece[] }) {
  const [open, setOpen] = useState(false);
  const { read } = finding;
  const behind = read ? postsBehind(read, posts) : [];
  const next = read ? followed(read, upcoming) : null;
  const Icon = read && !read.better ? TrendingDown : TrendingUp;
  return (
    <li className="glass-inner space-y-3 p-inner">
      <div className="flex flex-wrap items-center gap-3">
        <Icon className={`h-4 w-4 shrink-0 ${read && !read.better ? "text-destructive" : "text-success"}`} aria-hidden />
        <div className="min-w-0 flex-1 basis-60 space-y-0.5">
          <p className="t-h4 break-words">{finding.text}</p>
          {next && <p className="t-label">{`${next.n} of the ${next.of === 1 ? "1 next post" : `${next.of} next posts`} ${read!.better ? (next.n === 1 ? "does this" : "do this") : (next.n === 1 ? "avoids it" : "avoid it")}`}</p>}
        </div>
        {finding.isNew && <StatusBadge tone="accent">New</StatusBadge>}
        {behind.length > 0 && (
          <Button data-track="performance.finding" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide the posts" : behind.length === 1 ? "See the post" : `See the ${behind.length} posts`}
          </Button>
        )}
      </div>
      {open && (
        <>
          <PostRows posts={behind.slice(0, BEHIND)} label={`Posts behind: ${finding.text}`} />
          {behind.length > BEHIND && <p className="t-label">{`The latest ${BEHIND} of ${behind.length}.`}</p>}
        </>
      )}
    </li>
  );
}

export function PersonResults({ name, status, performance, posts, pieces, range }: { name: string; status: string; performance: unknown; posts: TlPersonPost[]; pieces: TlPiece[]; range: ResultsRange }) {
  const [metric, setMetric] = useState<CountKey>("reactions");
  const [order, setOrder] = useState<"latest" | "best">("latest");
  const [all, setAll] = useState(false);
  const period = inPeriod(posts, range);
  const ours = period.now.filter((p) => p.piece_id), others = period.now.filter((p) => !p.piece_id);
  const findings = findingsOf(performance);
  const avoid = findings.filter((f) => f.read && !f.read.better);
  const better = findings.filter((f) => !avoid.includes(f));
  const works = [...better, ...bestOf(performance)];
  const line = resultLine({ status, performance });
  const dropped = droppedOf(performance);
  const upcoming = nextPieces(pieces, new Date().toISOString().slice(0, 10));
  const compared = KEYS.flatMap((key) => {
    const mine = typical(ours, key), rest = typical(others, key);
    return mine === null || rest === null ? [] : [{ key, label: COUNT_LABEL[key], current: mine, previous: rest }];
  });
  const listed = [...period.now].sort((a, b) => (order === "best" ? total(b) - total(a) : 0) || String(b.published_at).localeCompare(String(a.published_at)));

  return (
    <div className="space-y-section">
      <StatGrid min={180}>
        <StatCard label="Posts" value={period.now.length} delta={range === "all" ? undefined : since(period.before.length, period.now.length)} />
        {KEYS.map((key) => {
          const now = typical(period.now, key), before = typical(period.before, key);
          return (
            <StatCard key={key} label={`Typical ${COUNT_LABEL[key].toLowerCase()}`} value={now === null ? "Too few" : compactNumber(now)}
              delta={now === null || before === null ? undefined : since(before, now)} />
          );
        })}
      </StatGrid>

      <Section title="Results over time" description="Each dot is a post. The line is their usual."
        action={(
          <SegmentedGroup>
            {KEYS.map((key) => <Segment key={key} active={metric === key} onClick={() => setMetric(key)}>{COUNT_LABEL[key]}</Segment>)}
          </SegmentedGroup>
        )}>
        {period.now.length ? <ResultsChart posts={period.now} metric={metric} /> : <EmptyState compact framed={false} title="No posts in this period" />}
      </Section>

      <Section title="What works" description={better.length ? `The next plan and drafts for ${name} follow this.` : undefined}>
        {works.length ? (
          <ul className="space-y-2" aria-label="What works">
            {works.map((f) => <FindingRow key={f.text} finding={f} posts={posts} upcoming={upcoming} />)}
          </ul>
        ) : (
          <EmptyState compact framed={false} title={line} description={status !== "ready" ? "This shows once their posts are read." : line === "Too few posts yet" ? "This shows once 15 posts are at least a week old." : avoid.length ? "Nothing does clearly better than the rest." : "Their formats, lengths and topics do about as well as each other."} />
        )}
        {dropped.length > 0 && (
          <div className="space-y-1">
            <p className="t-subhead">No longer true</p>
            {dropped.map((t) => <p key={t} className="t-label break-words">{t}</p>)}
          </div>
        )}
      </Section>

      {avoid.length > 0 && (
        <Section title="What to avoid" description={`The next plan and drafts for ${name} are told to avoid this.`}>
          <ul className="space-y-2" aria-label="What to avoid">
            {avoid.map((f) => <FindingRow key={f.text} finding={f} posts={posts} upcoming={upcoming} />)}
          </ul>
        </Section>
      )}

      <Section title="Written in Socialytics and their other posts" meta={`${ours.length} of ${period.now.length} ${period.now.length === 1 ? "post" : "posts"}`}>
        {compared.length ? (
          <CompareBars items={compared} currentLabel="Written in Socialytics, typical post" previousLabel="Other posts, typical post" />
        ) : (
          <EmptyState compact framed={false} title={ours.length ? "Too few posts to compare yet" : "None written in Socialytics in this period"} description={ours.length ? "It takes three of each, at least a week old." : "A post written here is recognized once it is on LinkedIn."} />
        )}
      </Section>

      {listed.length > 0 && (
        <Section title="Posts" meta={`${listed.length}`}
          action={(
            <SegmentedGroup>
              <Segment active={order === "latest"} onClick={() => setOrder("latest")}>Latest</Segment>
              <Segment active={order === "best"} onClick={() => setOrder("best")}>Best</Segment>
            </SegmentedGroup>
          )}>
          <PostRows posts={all ? listed : listed.slice(0, SHOWN)} label="Posts" />
          {listed.length > SHOWN && (
            <Button data-track="performance.all-posts" size="sm" variant="outline" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${listed.length} posts`}</Button>
          )}
        </Section>
      )}
    </div>
  );
}
