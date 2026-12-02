/**
 * Why a post is on the calendar, with the evidence behind it: the real post
 * it builds on, its date and its numbers, and a link to it. A post planned
 * from a weekly trend says "Inspired by" the theme, with the example post's
 * words and a link to it. Weeks planned from the latest results say so; thin
 * evidence says "early signal". The reason is worded here from what the plan
 * stored (reasonText.ts), so a change to the wording reaches every post;
 * reasons that don't carry their parts show the words they were saved with.
 */

import { ChevronRight, ExternalLink } from "lucide-react";
import { evidenceSentence, reasonWords, type PostEvidence, type PostReason as Reason } from "@/lib/calendarPosts";
import { StatCard } from "@/components/ui/stat-card";
import { PostVisual, usePostPreviews } from "@/components/competitive/PostVisual";
import { compactNumber } from "@/lib/display";

const shortDate = (iso?: string) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");
const times = (m?: number) => (m === undefined ? "" : `${Number.isInteger(m) ? m : m.toFixed(1)}x`);

/** A dated moment: the sentence names it and its date; the row adds the client's own post on it last year and the competitors who posted about it. */
function momentLine(e: PostEvidence): string {
  const lastYear = e.platform && e.multiple !== undefined
    ? `Last year: ${[e.platform, e.format && e.format !== "unknown" ? e.format : ""].filter(Boolean).join(" ")} · ${times(e.multiple)} your usual ${e.metric}${e.sample ? ` (median of ${e.sample} posts)` : ""}`
    : "";
  return [lastYear, e.companies ? `${e.companies} competitor${e.companies === 1 ? "" : "s"} posted about it` : ""].filter(Boolean).join(" · ");
}

function evidenceLine(e: PostEvidence): string {
  const where = [e.company, e.platform, e.format && e.format !== "unknown" ? e.format : ""].filter(Boolean).join(" · ");
  const parts = [where, shortDate(e.date)];
  if (e.multiple !== undefined) parts.push(`${times(e.multiple)} ${e.kind === "own" ? "your" : "their"} usual ${e.metric}${e.sample ? ` (median of ${e.sample} posts)` : ""}`);
  if (e.companies) parts.push(`${e.companies} companies`);
  return parts.filter(Boolean).join(" · ");
}

/** A web address, or null: a stored link is a stranger's post, and only a web address is ever made a link. */
const webLink = (link?: string | null) => (link && /^https?:\/\//i.test(link) ? link : null);

/** The figures the first piece of evidence rests on, as small tiles: how it did against the usual, when, and how many. */
export function reasonTiles(e: PostEvidence | undefined): Array<{ label: string; value: string }> {
  if (!e) return [];
  const tiles: Array<{ label: string; value: string }> = [];
  if (e.multiple !== undefined) tiles.push({ label: e.kind === "moment" ? `Last year, ${e.metric ?? "vs usual"}` : e.metric ?? "vs usual", value: times(e.multiple) });
  else if (e.value !== undefined && e.metric) tiles.push({ label: e.metric, value: compactNumber(e.value) });
  if (e.date) tiles.push({ label: e.kind === "moment" ? "Date" : "Posted", value: shortDate(e.date) });
  if (e.companies) tiles.push({ label: "Competitors", value: String(e.companies) });
  else if (e.sample) tiles.push({ label: "Posts compared", value: String(e.sample) });
  return tiles.slice(0, 3);
}

/** The post the reason builds on, as a thumbnail that opens it. */
function SourcePost({ evidence }: { evidence: PostEvidence }) {
  const url = webLink(evidence.link);
  const { previews } = usePostPreviews([url]);
  if (!url) return null;
  return (
    <div className="w-24 shrink-0">
      <PostVisual url={url} preview={previews[url] ?? null} platform={evidence.platform ?? null} mediaType={evidence.format ?? null} compact fit="cover" frame="aspect-[4/5]" />
    </div>
  );
}

export function PostReason({ reasons }: { reasons: Reason[] | null | undefined }) {
  const reason = reasons?.[0];
  const words = reasonWords(reason);
  if (!words) return null;
  const evidence = reason?.evidence ?? [];
  const first = evidence[0];
  const tiles = reasonTiles(first);
  // A moment's link is the page that gives its date, not a post, so it has no thumbnail.
  const source = first && first.kind !== "moment" && webLink(first.link) ? first : null;
  return (
    <section className="glass-inner p-inner space-y-3" aria-label="Why this post">
      <p className="t-h4">Why this post</p>
      <div className="flex gap-3">
        {source && <SourcePost evidence={source} />}
        <div className="min-w-0 flex-1 space-y-3">
          <p className="t-body text-foreground">{words}</p>
          {tiles.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" data-testid="reason-tiles">
              {tiles.map((t) => <StatCard key={t.label} size="compact" label={t.label} value={t.value} />)}
            </div>
          )}
        </div>
      </div>
      {evidence.length > 0 && (
        <details className="group">
          <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer inline-flex items-center gap-1.5 t-label hover:!text-white transition-colors">
            <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden />
            Details
          </summary>
        <ul className="space-y-1.5 mt-2">
          {evidence.map((e, i) => {
            // The sentence above words only the first piece of evidence. If that is a theme's example post it already names who posted
            // what and when, so its row shows only the post and its link; a later one names its theme, author, platform and date here.
            const line = e.theme ? (i === 0 ? "" : evidenceSentence(e)) : evidenceLine(e);
            // A stored link is a stranger's post; only a web address is ever made a link.
            const link = webLink(e.link);
            // A moment's link is the page that gives its date, not a post.
            if (e.kind === "moment") {
              const moment = momentLine(e);
              return (
                <li key={e.id} className="t-secondary">
                  {moment && <span>{moment}</span>}
                  {link && (
                    <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-white">
                      See the date <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  )}
                </li>
              );
            }
            return (
              <li key={e.id} className="t-secondary">
                {line && <span>{line}</span>}
                {/* The post's own words in full: the panel is where they are read. */}
                {e.text && <span className="block max-w-[66ch] text-foreground">"{e.text}"</span>}
                {link && (
                  <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-white">
                    View the post <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        </details>
      )}
    </section>
  );
}
