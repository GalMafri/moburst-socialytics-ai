/**
 * The calendar's PDF for client approval (social team, 2 Dec 2026). The team
 * used to copy each post's copy and design into a sheet by hand to send to
 * the client; until clients approve inside Socialytics, staff export the week
 * on screen, or any dates, and the networks they choose.
 *
 * Read only: the calendar's own posts (calendar_posts), the designs and copy
 * edits the board reads (post_iterations), and the strategy's Not now list.
 * A post on a network the strategy has as Not now is never exported, the same
 * rule the weekly plan follows (supabase/functions/_shared/strategy/platforms.ts).
 *
 * One layout, chosen for approval: a cover with the client's name and logo,
 * then the posts day by day, one card each, the design beside the copy. The
 * copy is never cut: a card longer than a page flows onto the next. A Story
 * sits inside the card of the post it was made from. Each card ends with a
 * place for the client's approval or changes.
 *
 * The PDF comes from the same print window the reports use
 * (src/lib/exportPdf.ts): a page of its own is written into a new window and
 * the browser's print dialog saves it as a PDF. No library, no paid call.
 */

import { pagesOf } from "../../supabase/functions/_shared/calendar/bothPages";
import { PopupBlockedError } from "./exportPdf";
import { addDays, boardPost, mondayOf, shortDate, storiesAfterTheirPosts, weekLabel, type CalendarPostRow } from "./calendarPosts";
import { canChooseOrientation, orientationOf, type Orientation } from "./carouselOrientation";
import { applyCopyRevisions, iterationMatchesPost, type CopyRevision } from "./calendarRevision";
import { mediaInUse, type Iteration } from "./postMediaTiles";
import { byPostingTime, postingTimeText } from "./calendarDate";
import { countOf, platformKey, platformName } from "./display";
import { formatLabel, isStoryPost, isTextOnlyFormat } from "./platform";
import { postCopyOf } from "./postCopy";
import { teamNotNow, withTeamNotNow } from "../../supabase/functions/_shared/strategy/platforms";

export { PopupBlockedError };

/** A design row or a copy edit, as post_iterations holds both. */
export type ExportIteration = Iteration & CopyRevision & { is_approved?: boolean | null };

export interface ExportMedia { url: string; kind: "image" | "video" }

export interface ExportPost {
  key: string;
  date: string;
  /** "9:00 AM EST", or "" when the post has no time. */
  time: string;
  platform: string;
  platformKey: string;
  /** The other platform of a post for both Facebook and Instagram; absent for every other post. */
  alsoOn?: string;
  format: string;
  isStory: boolean;
  textOnly: boolean;
  copy: string;
  hashtags: string[];
  cta: string;
  media: ExportMedia[];
  /** A LinkedIn carousel's chosen shape; null when none was chosen. */
  orientation: Orientation | null;
  /** The Stories made from this post, in the export. */
  stories: ExportPost[];
}

export interface ExportDay { date: string; label: string; posts: ExportPost[] }

export interface CalendarExport {
  days: ExportDay[];
  counts: { posts: number; stories: number };
  /** The networks the export holds, by name. */
  platforms: string[];
}

const VIDEO = /\.(mp4|mov|m4v|webm)(\?|#|$)/i;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Tuesday, Dec 8" */
export function dayLabel(date: string): string {
  return `${DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()]}, ${shortDate(date)}`;
}

/** "Dec 7 to 13, 2026" for a week; "Dec 1 to 20, 2026", "Nov 20 to Dec 4, 2026" or "Dec 28, 2026 to Jan 10, 2027" for other dates. */
export function rangeLabel(from: string, to: string): string {
  if (mondayOf(from) === from && addDays(from, 6) === to) return weekLabel(from);
  if (from === to) return `${shortDate(from)}, ${from.slice(0, 4)}`;
  const [fy, fm] = from.split("-");
  const [ty, tm] = to.split("-");
  if (fy !== ty) return `${shortDate(from)}, ${fy} to ${shortDate(to)}, ${ty}`;
  const end = fm === tm ? String(Number(to.slice(8, 10))) : shortDate(to);
  return `${shortDate(from)} to ${end}, ${ty}`;
}

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** The PDF's name, which the print dialog offers when it is saved: "pay-the-pyper-content-2026-12-07-to-2026-12-13". */
export function exportFileName(client: string, from: string, to: string): string {
  return `${slug(client) || "client"}-content-${from}-to-${to}`;
}

/**
 * The networks the strategy has as Not now, by the calendar's network keys
 * (display.ts platformKey): the stored platforms with the team's own Not now
 * list applied, as the strategy page and the weekly plan read them. No
 * strategy, no Not now.
 */
export function notNowPlatformKeys(
  strategy: { platforms?: unknown; sections?: Record<string, unknown> | null } | null | undefined,
  edits: ReadonlyArray<{ section_key: string; text?: string | null; value?: unknown }> | null | undefined,
): Set<string> {
  if (!strategy) return new Set();
  const rows = withTeamNotNow<{ platform?: unknown; state?: unknown }>(strategy.platforms, teamNotNow(edits ?? [], strategy.sections ?? {}));
  return new Set(rows.filter((r) => r.state === "not_now").map((r) => platformKey(String(r.platform ?? ""))).filter(Boolean));
}

const inRange = (row: Pick<CalendarPostRow, "post_date">, from: string, to: string) => row.post_date >= from && row.post_date <= to;

/** The networks a person can choose for these dates: those with posts, Not now left out, in the order they first appear. */
export function exportPlatforms(rows: CalendarPostRow[], from: string, to: string, notNow: ReadonlySet<string>): Array<{ key: string; name: string }> {
  const seen = new Map<string, string>();
  for (const r of rows) {
    if (!inRange(r, from, to)) continue;
    // A post for both Facebook and Instagram is on each of them.
    for (const page of pagesOf(r)) {
      const key = platformKey(page);
      if (key && !notNow.has(key) && !seen.has(key)) seen.set(key, platformName(page));
    }
  }
  return [...seen.entries()].map(([key, name]) => ({ key, name }));
}

const hashtag = (h: string) => {
  const t = String(h ?? "").trim();
  return !t ? "" : t.startsWith("#") ? t : `#${t}`;
};

function exportPost(row: CalendarPostRow, iterations: ExportIteration[], timeZone: string | null | undefined): ExportPost {
  // The copy, hashtags and CTA as the team last edited them, as the board shows them.
  const post = applyCopyRevisions(boardPost(row), iterations);
  const designs = iterations.filter((it) => (it.media_urls ?? []).length > 0 && iterationMatchesPost(it, post));
  const hashtags = (Array.isArray(post.hashtags) ? post.hashtags : []).map(hashtag).filter(Boolean);
  return {
    key: row.post_key,
    date: row.post_date,
    time: postingTimeText(row.posting_time, timeZone, row.post_date),
    platform: platformName(row.platform),
    platformKey: platformKey(row.platform),
    ...(pagesOf(row).length > 1 ? { alsoOn: platformName(pagesOf(row)[1]) } : {}),
    format: formatLabel(row.format, row.platform) || String(row.format ?? ""),
    isStory: isStoryPost(row),
    textOnly: isTextOnlyFormat(row.format),
    copy: postCopyOf(post),
    hashtags: [...new Set(hashtags)],
    cta: String(post.CTA ?? post.cta ?? "").trim(),
    media: mediaInUse(designs).map((url) => ({ url, kind: VIDEO.test(url) ? "video" : "image" })),
    orientation: canChooseOrientation(row) ? orientationOf(post) : null,
    stories: [],
  };
}

/**
 * What the PDF holds: the posts dated from `from` to `to` (both included), on
 * the networks chosen (`platforms`, by key; null for all), never on a Not now
 * network, day by day in posting order. A Story whose post is in the export
 * goes inside that post; any other Story stands on its own.
 */
export function buildCalendarExport(input: {
  rows: CalendarPostRow[];
  iterations: ExportIteration[];
  from: string;
  to: string;
  platforms: string[] | null;
  notNow: ReadonlySet<string>;
  timeZone?: string | null;
}): CalendarExport {
  const chosen = input.platforms ? new Set(input.platforms) : null;
  const kept = input.rows.filter((r) => {
    return inRange(r, input.from, input.to) && pagesOf(r).map((p) => platformKey(p)).some((key) => !input.notNow.has(key) && (!chosen || chosen.has(key)));
  });
  const byKey = new Map(kept.map((r) => [r.post_key, exportPost(r, input.iterations, input.timeZone)]));
  const nested = new Set<string>();
  for (const r of kept) {
    const parent = r.story_of && r.story_of !== r.post_key ? byKey.get(r.story_of) : undefined;
    if (parent && byKey.get(r.post_key)?.isStory) {
      parent.stories.push(byKey.get(r.post_key)!);
      nested.add(r.post_key);
    }
  }
  const dates = [...new Set(kept.map((r) => r.post_date))].sort();
  const days = dates.map((date) => {
    const rows = kept
      .filter((r) => r.post_date === date)
      .sort((a, b) => byPostingTime(a.posting_time, b.posting_time) || a.created_at.localeCompare(b.created_at));
    const posts = storiesAfterTheirPosts(rows).filter((r) => !nested.has(r.post_key)).map((r) => byKey.get(r.post_key)!);
    return { date, label: dayLabel(date), posts };
  });
  for (const p of byKey.values()) p.stories.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const all = [...byKey.values()];
  const stories = all.filter((p) => p.isStory).length;
  return {
    days,
    counts: { posts: all.length - stories, stories },
    platforms: [...new Set(all.flatMap((p) => (p.alsoOn ? [p.platform, p.alsoOn] : [p.platform])))],
  };
}

/** "3 posts and 1 Story", in the calendar's words. */
export function exportCountLabel(counts: { posts: number; stories: number }): string {
  const words = [counts.posts ? countOf(counts.posts, "post") : "", counts.stories ? countOf(counts.stories, "Story", "Stories") : ""].filter(Boolean);
  return words.length ? words.join(" and ") : "No posts";
}

// ── The PDF page ───────────────────────────────────────────────────────────

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export interface ExportClient { name: string; logoUrl?: string | null; logoBackground?: string | null }

function mediaHtml(p: ExportPost, story: boolean): string {
  const [first, ...rest] = p.media;
  if (!first) {
    const note = p.textOnly ? "Text only, no design" : "Design to follow";
    return `<div class="media media-empty${story ? " media-story" : ""}"><span>${note}</span></div>`;
  }
  const main = first.kind === "video"
    ? `<div class="frame"><video src="${esc(first.url)}#t=0.5" muted playsinline preload="auto"></video><span class="tag">Video</span></div>`
    : `<div class="frame"><img src="${esc(first.url)}" alt="" /></div>`;
  const more = rest.length
    ? `<div class="slides${p.orientation === "horizontal" ? " slides-wide" : p.orientation === "vertical" ? " slides-tall" : ""}">${rest.map((m) => m.kind === "video"
      ? `<a href="${esc(m.url)}" class="slide slide-video">Video</a>`
      : `<a href="${esc(m.url)}" class="slide"><img src="${esc(m.url)}" alt="" /></a>`).join("")}</div>`
    : "";
  const links = p.media.map((m, i) => `<a href="${esc(m.url)}">${m.kind === "video" ? "Watch the video" : p.media.length > 1 ? `Open slide ${i + 1}` : "Open the design"}</a>`).join("");
  return `<div class="media${story ? " media-story" : ""}">${main}${more}<div class="links">${links}</div></div>`;
}

function detailsHtml(p: ExportPost): string {
  const chips = [p.alsoOn ? `${p.platform} and ${p.alsoOn}` : p.platform, p.format].filter(Boolean).map((c, i) => `<span class="chip${i === 0 ? " chip-platform" : ""}">${esc(c)}</span>`).join("");
  const when = [dayLabel(p.date), p.time].filter(Boolean).join(" at ");
  const copy = p.copy.trim() ? `<div class="copy">${esc(p.copy)}</div>` : `<div class="copy copy-empty">No copy yet.</div>`;
  const tags = p.hashtags.length ? `<div class="field"><span class="label">Hashtags</span><span class="value tags">${esc(p.hashtags.join(" "))}</span></div>` : "";
  const cta = p.cta ? `<div class="field"><span class="label">Call to action</span><span class="value">${esc(p.cta)}</span></div>` : "";
  return `<div class="meta"><span class="when">${esc(when)}</span><span class="chips">${chips}</span></div>${copy}${tags}${cta}`;
}

function storyHtml(s: ExportPost): string {
  return `<div class="story" data-keep>
    ${mediaHtml(s, true)}
    <div class="details"><p class="story-title">Story made from this post</p>${detailsHtml(s)}</div>
  </div>`;
}

const APPROVAL = `<div class="approval">
  <span class="box"></span><span>Approved</span>
  <span class="box"></span><span>Changes:</span>
  <span class="line"></span>
</div>`;

/** The post on the client's approval page, where approving and commenting reach the app. */
export const approvalPostUrl = (link: string, postKey: string) => `${link}#post-${encodeURIComponent(postKey)}`;

function postHtml(p: ExportPost, approvalLink: string | null): string {
  const approval = approvalLink
    ? `<div class="approval"><a href="${esc(approvalPostUrl(approvalLink, p.key))}">Approve, ask for changes or comment on this post</a></div>`
    : APPROVAL;
  return `<article class="post">
    <div class="row">${mediaHtml(p, p.isStory)}<div class="details">${detailsHtml(p)}</div></div>
    ${p.stories.map(storyHtml).join("")}
    ${approval}
  </article>`;
}

/** The PDF's page: a cover, then the days with their posts. Everything shown is escaped. */
export function calendarExportHtml(doc: CalendarExport, opts: {
  client: ExportClient;
  from: string;
  to: string;
  /** The app's address, for the Socialytics logo in a window that has none of its own. */
  origin: string;
  /** Today in the client's zone, as YYYY-MM-DD. */
  preparedOn: string;
  timeZone?: string | null;
  /** The client's approval page for these posts; each post links to itself there. */
  approvalLink?: string | null;
}): string {
  const { client } = opts;
  const approvalLink = opts.approvalLink || null;
  const range = rangeLabel(opts.from, opts.to);
  const surface = client.logoBackground && COLOR.test(client.logoBackground.trim()) ? client.logoBackground.trim() : null;
  const logo = client.logoUrl
    ? `<div class="client-logo"${surface ? ` style="background:${surface}"` : ""}><img src="${esc(client.logoUrl)}" alt="" /></div>`
    : `<div class="client-logo client-initials">${esc(client.name.slice(0, 2).toUpperCase())}</div>`;
  const networks = doc.platforms.length ? ` on ${esc(doc.platforms.join(", ").replace(/, ([^,]*)$/, " and $1"))}` : "";
  const cover = `<section class="cover">
    <img class="brand" src="${esc(opts.origin)}/images/logo-dark.png" alt="Socialytics by Moburst" />
    <div class="cover-main">
      ${logo}
      <p class="eyebrow">Content for approval</p>
      <h1>${esc(client.name)}</h1>
      <p class="range">${esc(range)}</p>
      <p class="summary">${esc(exportCountLabel(doc.counts))}${networks}</p>
    </div>
    <div class="cover-note">
      <p class="label">How to review</p>
      ${approvalLink
    ? `<p>Each post shows its date, time, network, design and full copy. Its link opens it on your approval page, where you approve it, ask for changes or comment, and your Moburst team sees your answer right away.</p><p><a href="${esc(approvalLink)}">Open the approval page</a></p>`
    : `<p>Each post shows its date, time, network, design and full copy. Check Approved, or write the changes you would like, and send this back to your Moburst team.</p>`}
      <p class="prepared">Prepared ${esc(shortDate(opts.preparedOn))}, ${esc(opts.preparedOn.slice(0, 4))}</p>
    </div>
  </section>`;
  const days = doc.days.map((d) => `<section class="day">
    <h2 data-keep-next>${esc(d.label)}<span>${esc(exportCountLabel({ posts: d.posts.filter((p) => !p.isStory).length, stories: d.posts.reduce((n, p) => n + (p.isStory ? 1 : 0) + p.stories.length, 0) }))}</span></h2>
    ${d.posts.map((p) => postHtml(p, approvalLink)).join("")}
  </section>`).join("");
  const title = exportFileName(client.name, opts.from, opts.to);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<style>
@font-face { font-family: "Geist"; src: url("https://cdn.jsdelivr.net/npm/geist@1.3.1/dist/fonts/geist-sans/Geist-Variable.woff2") format("woff2"); font-weight: 100 900; font-style: normal; }
/* No page margin: the browser leaves a margin white. The page box carries its own, on every sheet. */
@page { size: A4; margin: 0; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; padding: 0; background: #0b0c10; color: #ffffff; }
body { font-family: "Geist", "Inter", ui-sans-serif, system-ui, sans-serif; font-size: 10.5pt; line-height: 1.5; letter-spacing: -0.1px; -webkit-font-smoothing: antialiased; }
a { color: #b9e045; text-decoration: none; overflow-wrap: anywhere; }
.page { background: #0b0c10; padding: 14mm 12mm; -webkit-box-decoration-break: clone; box-decoration-break: clone; }

.cover { min-height: 268mm; display: flex; flex-direction: column; break-after: page; padding: 4mm 2mm 0; position: relative; }
.cover::before { content: ""; position: absolute; inset: 0; z-index: 0; border-radius: 20px;
  background: radial-gradient(ellipse 70% 50% at 8% 95%, rgba(185,224,69,0.10) 0%, transparent 60%), radial-gradient(ellipse 50% 40% at 95% 5%, rgba(16,185,129,0.07) 0%, transparent 60%); }
.cover > * { position: relative; z-index: 1; }
.brand { height: 11mm; width: auto; align-self: flex-start; }
.cover-main { margin-top: 48mm; }
.client-logo { display: inline-flex; align-items: center; justify-content: center; height: 22mm; max-width: 70mm; padding: 3mm; border-radius: 12px; margin-bottom: 10mm; }
.client-logo img { height: 100%; width: auto; max-width: 100%; object-fit: contain; }
.client-initials { width: 22mm; background: rgba(255,255,255,0.08); font-size: 20pt; font-weight: 700; }
.eyebrow { margin: 0 0 3mm; color: #b9e045; font-size: 10pt; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; }
h1 { margin: 0; font-size: 34pt; line-height: 1.1; font-weight: 700; letter-spacing: -1px; }
.range { margin: 5mm 0 0; font-size: 16pt; font-weight: 500; color: #ffffff; }
.summary { margin: 2mm 0 0; font-size: 11pt; color: #b1b7c1; }
.cover-note { margin-top: auto; padding: 6mm; border-radius: 16px; background: rgba(26,29,35,0.85); border: 1px solid rgba(255,255,255,0.08); border-top-color: rgba(255,255,255,0.14); color: #d1d5db; }
.cover-note p { margin: 0 0 2mm; }
.cover-note .prepared { margin: 3mm 0 0; color: #b1b7c1; font-size: 9pt; }
.label { display: block; color: #b1b7c1; font-size: 8pt; font-weight: 600; letter-spacing: 0.8px; text-transform: uppercase; }

.day { margin: 0 0 4mm; }
.day + .day { margin-top: 6mm; }
h2 { display: flex; align-items: baseline; justify-content: space-between; gap: 4mm; margin: 0 0 3mm; padding-bottom: 2mm; border-bottom: 1px solid rgba(185,224,69,0.35); font-size: 14pt; font-weight: 700; letter-spacing: -0.4px; break-after: avoid; }
h2 span { color: #b1b7c1; font-size: 9pt; font-weight: 500; letter-spacing: 0; }

.post { background: rgba(26,29,35,0.85); border: 1px solid rgba(255,255,255,0.08); border-top-color: rgba(255,255,255,0.14); border-radius: 20px; padding: 5mm; margin: 0 0 4mm; }
.post[data-keep], .story[data-keep] { break-inside: avoid; }
.row, .story { display: flex; gap: 5mm; align-items: flex-start; }
.media { flex: 0 0 58mm; width: 58mm; }
.media-story { flex-basis: 34mm; width: 34mm; }
.frame { position: relative; border-radius: 12px; overflow: hidden; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); }
.frame img, .frame video, .frame canvas { display: block; width: 100%; height: auto; max-height: 82mm; object-fit: contain; margin: 0 auto; }
.media-story .frame img, .media-story .frame video, .media-story .frame canvas { max-height: 60mm; }
.still { display: flex; align-items: center; justify-content: center; aspect-ratio: 9 / 16; max-height: 82mm; margin: 0 auto; color: #b1b7c1; font-size: 9pt; }
.tag { position: absolute; left: 2mm; top: 2mm; padding: 0.5mm 2mm; border-radius: 9999px; background: rgba(11,12,16,0.8); color: #ffffff; font-size: 7.5pt; font-weight: 700; }
.slides { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1.5mm; margin-top: 1.5mm; }
.slide { display: block; aspect-ratio: 1; border-radius: 8px; overflow: hidden; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); }
.slide img { width: 100%; height: 100%; object-fit: cover; }
.slides-wide { grid-template-columns: repeat(2, 1fr); }
.slides-wide .slide { aspect-ratio: 16 / 9; }
.slides-tall .slide { aspect-ratio: 4 / 5; }
.slide-video { display: flex; align-items: center; justify-content: center; font-size: 7pt; color: #b1b7c1; }
.links { display: flex; flex-wrap: wrap; gap: 1mm 3mm; margin-top: 2mm; font-size: 8.5pt; font-weight: 600; }
.media-empty { display: flex; align-items: center; justify-content: center; height: 26mm; padding: 0 3mm; text-align: center; border-radius: 12px; border: 1px dashed rgba(255,255,255,0.14); color: #b1b7c1; font-size: 9pt; }
.details { flex: 1 1 auto; min-width: 0; }
.meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 2mm; margin-bottom: 3mm; }
.when { font-size: 11pt; font-weight: 700; letter-spacing: -0.3px; }
.chips { display: inline-flex; flex-wrap: wrap; gap: 1.5mm; }
.chip { padding: 0.6mm 2.4mm; border-radius: 9999px; border: 1px solid rgba(255,255,255,0.12); color: #d1d5db; font-size: 8pt; font-weight: 600; white-space: nowrap; }
.chip-platform { background: #b9e045; border-color: #b9e045; color: #0b0c10; }
.copy { white-space: pre-wrap; overflow-wrap: break-word; color: #ffffff; orphans: 3; widows: 3; }
.copy-empty { color: #b1b7c1; }
.field { margin-top: 3mm; }
.field .value { display: block; color: #d1d5db; }
.tags { color: #b9e045 !important; overflow-wrap: anywhere; }
.story { margin-top: 4mm; padding: 4mm; border-radius: 16px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-top-color: rgba(255,255,255,0.10); }
.story-title { margin: 0 0 2mm; color: #b9e045; font-size: 8pt; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; }
.story .when { font-size: 10pt; }
.approval { display: flex; align-items: center; gap: 2mm; margin-top: 4mm; padding-top: 3mm; border-top: 1px solid rgba(255,255,255,0.06); color: #d1d5db; font-size: 9pt; break-inside: avoid; }
.approval .box { width: 3.6mm; height: 3.6mm; border: 1px solid rgba(255,255,255,0.4); border-radius: 3px; flex: 0 0 auto; }
.approval .box + span { margin-right: 4mm; }
.approval .line { flex: 1 1 auto; border-bottom: 1px solid rgba(255,255,255,0.25); height: 4mm; }
@media print { html, body, .page { background: #0b0c10 !important; } }
</style>
</head>
<body>
<div class="page">
${cover}
${days}
</div>
<script>
window.addEventListener("load", async function () {
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  try { await Promise.race([document.fonts.ready, wait(3000)]); } catch (e) {}
  await Promise.race([Promise.all(Array.from(document.images).map(function (i) { return i.decode().catch(function () {}); })), wait(6000)]);
  // A video prints as a still of its first moments; one that does not load shows a plain frame, with its link below.
  var still = function (v) {
    return new Promise(function (done) {
      var draw = function () {
        try {
          var c = document.createElement("canvas");
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
          v.replaceWith(c);
        } catch (e) { console.warn("video still", e); }
        done();
      };
      if (v.readyState >= 2 && v.videoWidth) return draw();
      v.addEventListener("loadeddata", function () { setTimeout(draw, 300); }, { once: true });
      v.addEventListener("error", function () { done(); }, { once: true });
    });
  };
  var videos = Array.from(document.querySelectorAll("video"));
  await Promise.race([Promise.all(videos.map(still)), wait(8000)]);
  document.querySelectorAll("video").forEach(function (v) {
    var d = document.createElement("div");
    d.className = "still";
    d.textContent = "Video";
    v.replaceWith(d);
  });
  // A card that fits on a page is kept whole; a longer one (long copy) flows on, so no copy is ever cut.
  var page = 255 * 96 / 25.4;
  document.querySelectorAll(".post").forEach(function (el) { if (el.getBoundingClientRect().height < page) el.setAttribute("data-keep", ""); });
  try { window.focus(); window.print(); } catch (e) { console.error("Print dialog did not open", e); }
});
</script>
</body>
</html>`;
}

/**
 * Opens the PDF's page in a new window, where the print dialog saves it.
 * Opened before anything is awaited, so the browser counts it as the press's
 * own window. Throws PopupBlockedError when the browser keeps it closed.
 */
export function printCalendarExport(html: string): void {
  writeCalendarExport(openExportWindow(), html);
}

/** The PDF's window, opened on the press before anything is awaited. Throws PopupBlockedError when the browser keeps it closed. */
export function openExportWindow(): Window {
  const win = window.open("", "_blank");
  if (!win) throw new PopupBlockedError();
  return win;
}

export function writeCalendarExport(win: Window, html: string): void {
  win.document.write(html);
  win.document.close();
}
