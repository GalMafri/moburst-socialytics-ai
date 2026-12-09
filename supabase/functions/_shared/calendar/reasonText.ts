// supabase/functions/_shared/calendar/reasonText.ts
//
// How a planned post's reason reads (weekly calendar, Lital 19 Oct 2026).
// A plan stores what a reason is made of: its type, the evidence the post
// acts on with the real numbers, the sentence on why it fits, the moment for
// a seasonal post, and whether it is the week's test. The words are put
// together here when the reason is shown, so a change to how reasons read
// reaches every post without rewriting stored rows. The week planner and the
// app both import this file, so it holds only plain functions. It also holds
// the two rules a post's own fields follow in both places: what kind a format
// is (formatKind) and the one form a posting time is stored in (postingTimeOf).

import { isStoryFormat } from "../design/story.ts";

/** story: a Story the planner added with a feed post; its label says where the week's count of Stories came from. article: a Satellite site's post about one of its own articles. */
export type ReasonType = "performance" | "competitor" | "trend" | "seasonal" | "test" | "story" | "article";

/** A piece of evidence as a post's reason keeps it (the planner's EvidenceItem). */
export interface EvidenceRef {
  id: string;
  kind: "own" | "competitor" | "topic" | "trend" | "report" | "moment" | "article";
  /** An article's text is its title only (weekPlan.ts toRef). */
  text: string;
  platform?: string;
  company?: string;
  format?: string;
  date?: string;
  link?: string | null;
  metric?: string;
  value?: number;
  median?: number;
  multiple?: number;
  sample?: number;
  thin?: boolean;
  companies?: number;
  /** Trends: the weekly theme the example post shows. */
  theme?: string;
  /** Moments (moments.ts): the moment's key, its category, and the judge's sentence on why it fits. The moment's name is its text, its date this year's. */
  key?: string;
  category?: string;
  fit?: string;
}

export interface Reason {
  type: ReasonType;
  /** The words when the post was planned; shown only for posts that don't carry their parts. */
  label: string;
  fit?: string;
  evidence?: EvidenceRef[];
  thin?: boolean;
  /** A seasonal post's moment and its date ("Halloween on Oct 31"). */
  moment?: string;
  /** The week's one test. Stored on every planned post since 19 Oct 2026, so its reason can be worded when shown. */
  test?: boolean;
}

export function fmtMultiple(m: number): string {
  return `${Number.isInteger(m) ? m : m.toFixed(1)}x`;
}

const FORMAT_WORDS: Record<string, string> = {
  photo: "image post", image: "image post", single_image: "image post", "single image": "image post", video: "video", reel: "reel", "reel/video": "reel",
  carousel: "carousel", album: "carousel", document: "document post", link: "link post", status: "text post", text: "text post", short: "short",
  // The formats Trends sorts every post into (trends/types.ts TrendFormat).
  short_video: "short video", long_video: "long video", pin: "pin",
};

/** A post's format in plain words ("short_video" is a short video; an unknown one is a post). */
export function formatWord(f?: string): string {
  const key = String(f || "").toLowerCase().trim();
  return FORMAT_WORDS[key] ?? (key && key !== "unknown" ? key : "post");
}

function shortDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * A report finding's headline. The report writes findings as "claim: evidence";
 * a short label before the colon (such as "TikTok") is not a claim, so the
 * first sentence is used instead.
 */
export function headline(text: string): string {
  const first = text.split(/(?<=[.!?])\s/)[0].replace(/[.!?]$/, "").trim();
  const [claim, rest] = [first.split(":")[0].trim(), first.includes(":")];
  return rest && claim.split(/\s+/).length >= 3 ? claim : first;
}

/**
 * The model's "why it fits", as a client reads it: its first sentence, kept
 * only when it names no evidence id and is short. Planner notes ("doesn't
 * repeat this week's topics") don't survive the first-sentence rule.
 */
export function clientFit(fit: string | undefined): string | undefined {
  const first = String(fit ?? "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0]?.trim() ?? "";
  if (!first || /\b[PCTNRMOA]\d{1,2}\b/.test(first) || first.length > 180) return undefined;
  return first;
}

/** The first sentence of a reason, from the first piece of evidence it cites. */
export function evidenceSentence(e: EvidenceRef): string {
  const when = shortDate(e.date);
  switch (e.kind) {
    case "own":
      return `Your ${e.platform} ${formatWord(e.format)}${when ? ` from ${when}` : ""} got ${fmtMultiple(e.multiple ?? 0)} your usual ${e.metric}`;
    case "competitor":
      return `${e.company}'s ${e.platform} ${formatWord(e.format)}${when ? ` from ${when}` : ""} got ${fmtMultiple(e.multiple ?? 0)} their usual ${e.metric}`;
    case "topic": {
      const topic = e.text.split(":")[0].trim();
      return e.companies && e.companies > 1 ? `${e.companies} competitors posted about ${topic} this week` : `Competitors posted about ${topic} this week`;
    }
    case "trend": {
      // A trend from a weekly theme names the theme and the example post. One saved before themes (the monthly report's wording) has no theme.
      if (!e.theme) return `Trend from the monthly report: ${headline(e.text)}`;
      const post = [e.platform, formatWord(e.format)].filter(Boolean).join(" ");
      return `Inspired by "${e.theme}": ${e.company ? `${e.company}'s ${post}` : post}${when ? ` from ${when}` : ""}`;
    }
    case "report":
      return `From the monthly report: ${headline(e.text)}`;
    case "moment": {
      // The moment's name and date come from the evidence (moments.ts), never from the planner.
      const head = [e.text, when].filter(Boolean).join(", ");
      if (e.multiple !== undefined && e.platform) return `${head}. Your ${e.platform} ${formatWord(e.format)} for it last year got ${fmtMultiple(e.multiple)} your usual ${e.metric}`;
      if (e.companies && e.companies > 1) return `${head}. ${e.companies} competitors posted about it`;
      if (e.companies === 1) return `${head}. A competitor posted about it`;
      return head;
    }
    case "article":
      return `From the article: ${e.text.split("\n")[0].trim()}`;
    default:
      return "";
  }
}

/** What a reason's words are made from. */
export interface ReasonParts {
  type?: string;
  evidence?: EvidenceRef[];
  fit?: string;
  moment?: string;
  test?: boolean;
}

/** The most a reason's words hold. */
export const REASON_MAX = 400;

/** Text kept whole: cut after the last sentence that ends within the limit, never in the middle of one. */
function atSentenceEnd(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (end > 0) return head.slice(0, end + 1);
  // One sentence longer than the limit: end it at a word.
  return `${head.slice(0, Math.max(head.lastIndexOf(" "), 1)).replace(/[\s,;:.]+$/, "")}.`;
}

/** A sentence ended once: a full stop added unless it already ends in one, a question mark or an exclamation mark. */
const ended = (s: string) => {
  const text = s.replace(/[.\s]+$/, "");
  return /[?!]$/.test(text) ? text : `${text}.`;
};

/**
 * A reason in words: the evidence with its real numbers (or the moment), then
 * why it fits. A test's reason does not say so: its chip does.
 */
export function reasonLabel(parts: ReasonParts): string {
  const evidence = parts.evidence ?? [];
  const first = evidence[0];
  const base = (first && evidenceSentence(first)) || parts.moment?.trim() || (parts.type === "seasonal" ? "A dated moment this week" : "Planned from your content pillars");
  const fit = clientFit(parts.fit);
  return atSentenceEnd([
    ended(base),
    fit ? ` ${ended(fit)}` : "",
    evidence.some((e) => e.thin) ? " Early signal." : "",
  ].join(""), REASON_MAX);
}

/** A reason as stored on a calendar post, by the planner or by a person. */
export interface StoredReason {
  type?: string;
  label?: string;
  fit?: string;
  evidence?: EvidenceRef[];
  moment?: string;
  test?: boolean;
}

/**
 * The words a stored reason shows. A reason that carries its parts (a week
 * plan's post) is worded from them now; anything else (a post someone added,
 * an idea from the competitor feed, a plan written before its parts were
 * kept) shows the label it was saved with.
 */
export function wordReason(r: StoredReason | null | undefined): string {
  if (!r) return "";
  const evidence = Array.isArray(r.evidence) ? r.evidence : [];
  if (!evidence.length && typeof r.test !== "boolean") return String(r.label ?? "");
  return reasonLabel({ type: r.type, evidence, fit: r.fit, moment: r.moment, test: r.test ?? r.type === "test" });
}

// ── A post's format and time ────────────────────────────────────────────────

/**
 * The fixed kinds a post's format is one of. "short video" is a video shot
 * tall (a Reel, a Short): it keeps the shape, because the design and video
 * generators (design-prompts/aspect.ts) read a stored "short video" as 9:16
 * and a plain "video" as the platform's own shape.
 */
export type FormatKind = "image" | "carousel" | "video" | "short video" | "text" | "document" | "story";

export const FORMAT_KINDS: readonly FormatKind[] = ["image", "carousel", "video", "short video", "text", "document", "story"];

/** How each kind reads on a card and in the panel. */
export const FORMAT_LABELS: Record<FormatKind, string> = {
  image: "Single image", carousel: "Carousel", video: "Video", "short video": "Reel or short video", text: "Text post", document: "Document", story: "Story",
};

/**
 * What kind of post a format is. The planner's own words ("video (animated
 * text on soft background)", "short_video", "Reel/video") and the words people
 * type all land on one of the seven kinds. A format that names nothing is a
 * still image, except that a post with no format on TikTok or YouTube is a
 * video. null when there is no format and the platform does not decide it.
 */
export function formatKind(format: string | null | undefined, platform?: string | null): FormatKind | null {
  const raw = String(format ?? "").trim();
  if (!raw) return /tiktok|youtube/i.test(String(platform ?? "")) ? "video" : null;
  if (isStoryFormat(raw)) return "story";
  const f = raw.toLowerCase().replace(/[_/\-]+/g, " ");
  if (/\b(carousel|album|slideshow)\b/.test(f)) return "carousel";
  if (/\b(document|pdf|deck)\b/.test(f)) return "document";
  if (/\b(reel|reels|short|shorts|vertical)\b/.test(f)) return "short video";
  if (/\b(video|igtv|clip|tiktok)\b/.test(f)) return "video";
  if (/^text( only)?$|\btext only\b|\bstatus\b/.test(f)) return "text";
  return "image";
}

/**
 * The kinds a platform takes, where it does not take every kind: YouTube takes
 * clips only. QA 2 Dec 2026, new platform pace: a platform the strategy
 * launches is planned now, and the planner could write a still for YouTube.
 */
const PLATFORM_KINDS: Array<[RegExp, readonly FormatKind[]]> = [[/youtube/i, ["video", "short video"]]];

/** The kinds a post on the platform can be; null when it takes every kind. */
export function platformKinds(platform: string | null | undefined): readonly FormatKind[] | null {
  return PLATFORM_KINDS.find(([re]) => re.test(String(platform ?? "")))?.[1] ?? null;
}

/** A kind the platform takes: the kind itself, or the platform's first kind (a still on YouTube is a video). */
export function kindOnPlatform(kind: FormatKind | null, platform: string | null | undefined): FormatKind | null {
  const kinds = platformKinds(platform);
  return !kinds || (kind && kinds.includes(kind)) ? kind : kinds[0];
}

/** A format as a card shows it: its kind's label; "" when it has no kind. */
export function formatLabel(format: string | null | undefined, platform?: string | null): string {
  const kind = formatKind(format, platform);
  return kind ? FORMAT_LABELS[kind] : "";
}

/**
 * A posting time as HH:MM (24-hour), or null when the text names no time.
 * Reads "6:45 PM", "6 PM", "6:45pm EST" and "18:45"; the zone words are not
 * part of the stored time (the client's zone is shown beside it).
 */
export function postingTimeOf(text: string | null | undefined): string | null {
  const value = String(text ?? "");
  const pad = (n: number) => String(n).padStart(2, "0");
  const twelve = /\b(\d{1,2})(?::(\d{2}))?\s*([AP])\.?M\b/i.exec(value);
  if (twelve) {
    const h = Number(twelve[1]);
    const min = Number(twelve[2] ?? "0");
    if (h < 1 || h > 12 || min > 59) return null;
    return `${pad((h % 12) + (twelve[3].toUpperCase() === "P" ? 12 : 0))}:${pad(min)}`;
  }
  const day = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(value);
  return day ? `${pad(Number(day[1]))}:${day[2]}` : null;
}
