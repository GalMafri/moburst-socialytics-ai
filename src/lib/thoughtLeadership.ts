/**
 * Thought leadership on screen (spec 7 and 9, 29 Nov 2026): the words for a
 * person's and a piece's state, who may approve or mark a piece as posted, and
 * an article as formatted text for LinkedIn's editor. Article text is always
 * escaped here and drawn as text on screen, never as markup.
 */

import type { Database } from "@/integrations/supabase/types";

export type TlPerson = Database["public"]["Tables"]["tl_people"]["Row"];
export type TlPiece = Database["public"]["Tables"]["tl_pieces"]["Row"];
export type TlProof = Database["public"]["Tables"]["tl_proof"]["Row"];
export type TlPersonPost = Database["public"]["Tables"]["tl_person_posts"]["Row"];

/** A LinkedIn company page in the people list: it writes as the company, and is never linked to an account. */
export const isCompanyPage = (p: { kind?: string | null } | null | undefined): boolean => p?.kind === "page";
/** The line under a name: a company page says so; a person shows their role. */
export const personSubtitle = (p: { kind?: string | null; role?: string | null }): string | null => (isCompanyPage(p) ? "Company page" : p.role || null);
/** The same words as the server's refusal (thought-leadership/actions/people.ts COMPANY_PAGE_IN_CALENDAR). */
export const COMPANY_PAGE_IN_CALENDAR = "This company's LinkedIn page is planned in its content calendar. Add its people here.";
/** A LinkedIn company page address, as the server reads it (thought-leadership/reader.ts pageSlugOf). */
export const isCompanyPageUrl = (url: string): boolean => /^(?:https?:\/\/)?(?:[\w-]+\.)?linkedin\.com\/company\/[^/?#\s]+/i.test(url.trim());

/** The fewest of a person's own graphics that make a graphic style (the same rule as personLook.ts MIN_GRAPHICS). */
export const MIN_GRAPHICS = 2;

/** The person's graphic style, when it was learned from at least MIN_GRAPHICS of their own graphics (one meme is no style). */
export function graphicStyleOf(person: Pick<TlPerson, "look"> | null | undefined): Record<string, unknown> | null {
  const look = person?.look as { synthesis?: unknown; reference_paths?: unknown } | null | undefined;
  const synthesis = look?.synthesis && typeof look.synthesis === "object" ? (look.synthesis as Record<string, unknown>) : null;
  if (!synthesis) return null;
  const refs = Array.isArray(look?.reference_paths) ? look!.reference_paths.length : 0;
  const count = Number.isFinite(Number(synthesis.source_count)) ? Number(synthesis.source_count) : refs;
  return count >= MIN_GRAPHICS ? synthesis : null;
}

/** How the person's own photos look, field by field, when their learning found a photo style. */
export function photoStyleOf(person: Pick<TlPerson, "look"> | null | undefined): Record<string, string> | null {
  const style = (person?.look as { photo_style?: Record<string, unknown> } | null | undefined)?.photo_style;
  if (!style || typeof style !== "object" || !photoStyleSummary(person)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(style)) if (typeof v === "string" && v.trim()) out[k] = v.trim();
  return out;
}

/** A few words on how the person's own photos look, when their learning found a photo style (an AI photo in it is offered). */
export function photoStyleSummary(person: Pick<TlPerson, "look"> | null | undefined): string | null {
  const style = (person?.look as { photo_style?: { summary?: unknown } } | null | undefined)?.photo_style;
  const summary = typeof style?.summary === "string" ? style.summary.replace(/\s+/g, " ").trim() : "";
  return summary || null;
}
/** The person's own post a piece builds on, as the screen shows it. */
export type TlOwnPost = Pick<TlPersonPost, "text" | "url" | "published_at">;
export interface TlViewer { id: string | null; staff: boolean }
export interface Section { heading: string; body: string }
export interface ProofSnapshot { kind: "proof" | "own_post"; id: string; title: string; url: string | null; facts: Array<{ claim: string; quote: string }> }

/** "Dana" from "Dana Levi"; "them" when no name is on file. */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] || "them";
}

export function personStatusLabel(status: string): string {
  switch (status) {
    case "reading": return "Reading posts";
    case "ready": return "Ready";
    case "read_failed": return "Posts not read yet";
    default: return "Added";
  }
}

export function pieceStatusLabel(status: string, first: string): string {
  switch (status) {
    case "idea": return "Idea";
    case "drafting": return "Writing";
    case "draft": return "Draft";
    case "waiting_approval": return `Waiting for ${first}`;
    case "approved": return "Approved";
    case "published": return "Posted";
    case "discarded": return "Put aside";
    default: return "Draft";
  }
}

type Tone = "neutral" | "info" | "warning" | "success" | "accent" | "destructive";

/** A piece's state in one word, for a card's pill. */
export function pieceStatusShort(status: string): string {
  switch (status) {
    case "idea": return "Idea";
    case "drafting": return "Writing";
    case "waiting_approval": return "Waiting";
    case "approved": return "Approved";
    case "published": return "Published";
    case "discarded": return "Put aside";
    default: return "Draft";
  }
}

/** The colour of a piece's state: ideas blue, waiting amber, approved lime, published green. */
export function pieceStatusTone(status: string): Tone {
  switch (status) {
    case "idea": case "drafting": return "info";
    case "waiting_approval": return "warning";
    case "approved": return "accent";
    case "published": return "success";
    default: return "neutral";
  }
}

export function personStatusTone(status: string): Tone {
  switch (status) {
    case "reading": return "info";
    case "ready": return "success";
    case "read_failed": return "warning";
    default: return "neutral";
  }
}

const plainText = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * True when two passages say the same thing: equal, or one holds the other.
 * An idea's title is often its whole angle (2 Dec 2026: a 40 word title shown
 * again, word for word, as the Angle beside it).
 */
export function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = plainText(a);
  const y = plainText(b);
  if (!x || !y) return false;
  return x === y || (x.length > 40 && y.includes(x)) || (y.length > 40 && x.includes(y));
}

/** An angle short enough to be a heading; longer ones are the idea's text, under a short heading. */
export const HEADLINE_MAX = 90;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What a piece is called on a card and in its workspace: the opening line once
 * written, else its title; an idea with neither is called by its topic, since
 * its angle runs 150 to 250 characters (2 Dec 2026, owner: "a wall of text").
 */
export function pieceHeadline(p: Pick<TlPiece, "title" | "hook" | "angle" | "topic" | "kind">): string {
  const named = p.kind === "article" ? p.title || p.hook : p.hook || p.title;
  if (named) return named;
  if (p.angle && p.angle.length <= HEADLINE_MAX) return p.angle;
  return (p.topic && capital(p.topic)) || p.angle || "Untitled";
}

/** The angle when it is not already the headline: the idea's text under its heading. */
export function ideaAngle(p: Pick<TlPiece, "title" | "hook" | "angle" | "topic" | "kind">): string | null {
  return p.angle && !sameText(p.angle, pieceHeadline(p)) ? p.angle : null;
}

const OPENING_MAX = 240;

/**
 * The opening of a person's post, to show which post a piece builds on: its first paragraph, else its first
 * sentence, else its first words. 2 Dec 2026: ideas built on the person's own post never said which post.
 */
export function postOpening(text: string | null | undefined): string {
  const para = (text ?? "").trim().split(/\n\s*\n/)[0]?.trim() ?? "";
  if (para.length <= OPENING_MAX) return para;
  const sentence = para.split(/(?<=[.!?])\s+/)[0];
  if (sentence.length <= OPENING_MAX) return sentence;
  const cut = sentence.slice(0, OPENING_MAX);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : OPENING_MAX)}…`;
}

/** Pieces with copy that can change hands: written and not yet posted. */
export const WORKING = ["draft", "waiting_approval", "approved"];

/** True when the viewer is the person this piece is for, and the current version is not yet approved. */
export function canApprove(piece: TlPiece, person: TlPerson, viewer: TlViewer): boolean {
  if (!person.user_id || person.user_id !== viewer.id || !piece.current_version_id) return false;
  if (!WORKING.includes(piece.status)) return false;
  return !(piece.status === "approved" && piece.approved_version_id === piece.current_version_id);
}

/**
 * Staff for any person (QA 6 Dec 2026, TLS-05: staff post by hand and must be able to close the piece); the linked
 * person for their own. A linked person's piece must be approved at its current version first.
 */
export function canMarkPosted(piece: TlPiece, person: TlPerson, viewer: TlViewer): boolean {
  if (!WORKING.includes(piece.status)) return false;
  if (!person.user_id) return viewer.staff;
  const approvedNow = piece.status === "approved" && !!piece.current_version_id && piece.approved_version_id === piece.current_version_id;
  return approvedNow && (viewer.staff || person.user_id === viewer.id);
}

/** Today as a date (UTC, as planned_for is). */
export const todayIso = (now = new Date()) => now.toISOString().slice(0, 10);

/**
 * A piece whose day has gone by: the plan job set it aside (date_passed), or its day is before today. It no longer
 * counts as planned or leads the Next step; it is given a new date. QA 6 Dec 2026, TLS-02.
 */
export function datePassed(piece: Pick<TlPiece, "planned_for" | "date_passed">, today = todayIso()): boolean {
  return piece.date_passed === true || (!!piece.planned_for && piece.planned_for.slice(0, 10) < today);
}

export function sectionsOf(piece: Pick<TlPiece, "sections">): Section[] {
  return Array.isArray(piece.sections)
    ? (piece.sections as unknown[]).filter((s): s is Section => !!s && typeof (s as Section).heading === "string" && typeof (s as Section).body === "string")
    : [];
}

export function snapshotOf(piece: Pick<TlPiece, "proof_snapshot">): ProofSnapshot | null {
  const s = piece.proof_snapshot as unknown as ProofSnapshot | null;
  return s && typeof s === "object" && Array.isArray(s.facts) ? s : null;
}

// Words too common to tell one fact from another.
const COMMON = new Set("that this from have with were they them their there what which when where while about after before also just been being every each other some such only very like make made more most than then into over under your will would could should".split(" "));
// A figure: 15, 40%, 1.2x, $3m, 2,000. A lone digit (a list's "1." or "3 things") is not one.
const FIGURE = /\d+(?:[.,]\d+)*(?:%|x\b|k\b|m\b|bn\b)?/gi;

function factTokens(text: string): Set<string> {
  const lower = text.toLowerCase();
  const figures = (lower.match(FIGURE) ?? []).filter((f) => f.replace(/\D/g, "").length >= 2 || /[%xkmb.,]/.test(f));
  const words = (lower.replace(FIGURE, " ").match(/\p{L}+/gu) ?? []).filter((w) => w.length >= 4 && !COMMON.has(w));
  return new Set([...figures, ...words]);
}

/**
 * The fact of a proof page the piece states: the one whose claim has the largest share of its words and figures in the
 * piece (at least two, and at least 30%), its quote breaking a tie; null when the piece states none. A page's only
 * fact is the one used. A snapshot holds every fact of the page, and the first is often about something else (TL01,
 * 8 Dec 2026: Neria's post on Monopoly GO showed the page's first fact, about Sephora).
 */
export function proofFactUsed<F extends { claim?: string | null; quote?: string | null }>(facts: F[], texts: Array<string | null | undefined>): F | null {
  if (facts.length === 1) return facts[0];
  const piece = factTokens(texts.filter(Boolean).join(" "));
  const hits = (t: Set<string>) => [...t].filter((w) => piece.has(w)).length;
  let best: F | null = null;
  let bestShare = 0;
  let bestQuote = -1;
  for (const f of facts) {
    const claim = factTokens(f.claim ?? f.quote ?? "");
    const found = hits(claim);
    const share = claim.size ? found / claim.size : 0;
    if (found < 2 || share < 0.3) continue;
    const quote = hits(factTokens(f.quote ?? ""));
    if (share > bestShare || (share === bestShare && quote > bestQuote)) { best = f; bestShare = share; bestQuote = quote; }
  }
  return best;
}

// ── Article text ───────────────────────────────────────────────────────────

export type Inline = { text: string; href?: string };
export type Block = { kind: "p"; parts: Inline[] } | { kind: "ul"; items: Inline[][] };

const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
const BULLET = /^\s*(?:[-*•])\s+/;

/** A line of text with its Markdown links found: [words](https://...). */
export function inlineParts(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[1], href: m[2] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** A body as paragraphs and bulleted lists: a blank line ends a paragraph, lines that start with a bullet make a list. */
export function blocksOf(body: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", parts: inlineParts(para.join(" ")) });
    if (list.length) out.push({ kind: "ul", items: list.map(inlineParts) });
    para = [];
    list = [];
  };
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    if (BULLET.test(line)) {
      if (para.length) { out.push({ kind: "p", parts: inlineParts(para.join(" ")) }); para = []; }
      list.push(line.replace(BULLET, ""));
    } else {
      if (list.length) { out.push({ kind: "ul", items: list.map(inlineParts) }); list = []; }
      para.push(line);
    }
  }
  flush();
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const htmlInline = (parts: Inline[]) => parts.map((p) => (p.href ? `<a href="${esc(p.href)}">${esc(p.text)}</a>` : esc(p.text))).join("");
const plainInline = (parts: Inline[]) => parts.map((p) => (p.href ? `${p.text} (${p.href})` : p.text)).join("");

function htmlBlocks(body: string): string {
  return blocksOf(body).map((b) => (b.kind === "p" ? `<p>${htmlInline(b.parts)}</p>` : `<ul>${b.items.map((i) => `<li>${htmlInline(i)}</li>`).join("")}</ul>`)).join("");
}

function plainBlocks(body: string): string {
  return blocksOf(body).map((b) => (b.kind === "p" ? plainInline(b.parts) : b.items.map((i) => `• ${plainInline(i)}`).join("\n"))).join("\n\n");
}

/** The article's opening and sections as HTML for LinkedIn's editor: h2, p, ul and a only. The title goes in the editor's own title field. */
export function articleHtml(piece: Pick<TlPiece, "hook" | "sections">): string {
  const parts = piece.hook?.trim() ? [htmlBlocks(piece.hook)] : [];
  for (const s of sectionsOf(piece)) parts.push(`<h2>${esc(s.heading)}</h2>${htmlBlocks(s.body)}`);
  return parts.join("");
}

/** The same article as plain text, for where formatted text cannot be copied. */
export function articlePlain(piece: Pick<TlPiece, "hook" | "sections">): string {
  const parts = piece.hook?.trim() ? [plainBlocks(piece.hook)] : [];
  for (const s of sectionsOf(piece)) parts.push(`${s.heading}\n\n${plainBlocks(s.body)}`);
  return parts.join("\n\n");
}

/** A post as plain text: the hook, the body and the hashtags. */
export function postPlain(piece: Pick<TlPiece, "hook" | "body" | "hashtags">): string {
  const tags = (piece.hashtags ?? []).map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  return [piece.hook, piece.body, tags].filter((x) => x && x.trim()).join("\n\n");
}

export const LINKEDIN_ARTICLE_EDITOR = "https://www.linkedin.com/article/new/";

const IMAGE_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** The saved cover's file name: the article's title in plain words, with the extension of the image's type. */
export function coverFileName(title: string | null | undefined, type: string): string {
  const words = (title ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
  return `${words || "article"}-cover.${IMAGE_EXT[type.split(";")[0].trim()] ?? "jpg"}`;
}

/**
 * A link the server takes as the live post or article: http(s) on
 * linkedin.com or one of its subdomains, with no user name or password
 * (thought-leadership actions/pieces.ts, linkedInUrl). Mark as posted and
 * Save the link wait for one, so the press is never one the server refuses.
 */
export function isLinkedInUrl(v: string): boolean {
  try {
    const u = new URL(v.trim());
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && (host === "linkedin.com" || host.endsWith(".linkedin.com"));
  } catch {
    return false;
  }
}

/** The active people a company may have (thought-leadership actions/limits.ts LIMITS.people): a new one past this is refused. */
export const MAX_PEOPLE = 10;

/** The topics a person may have (thought-leadership actions/people.ts): a new one past this is refused. */
export const MAX_TOPICS = 30;

/** A client user may read a ready person's posts again once a week (actions/people.ts); staff any time. */
export const READ_AGAIN_DAYS = 7;
const DAY_MS = 86_400_000;

/** When a client user may next read this person's posts again, or null when they may now. */
export function nextReadAt(person: Pick<TlPerson, "status" | "last_good_read_at">, staff: boolean, now = new Date()): Date | null {
  if (staff || person.status !== "ready" || !person.last_good_read_at) return null;
  const next = new Date(Date.parse(person.last_good_read_at) + READ_AGAIN_DAYS * DAY_MS);
  return Number.isNaN(next.getTime()) || now >= next ? null : next;
}

// The plan job's rule for the dates it plans (thought-leadership-jobs/plan/
// planJob.ts: the stale pieces it sets aside first, prompt.ts openSlots, and
// the cap on a short posting history). A copy, pinned to the job's by
// supabase/tests/thought-leadership/planDates.test.ts.
const PLAN_WEEKS = 4;
const STALE_DAYS = 7;
/** Fewer posts with text than this is a short posting history (the job's THIN_POSTS, COPY_MIN_POSTS). */
export const THIN_POSTS = 5;
/** A short posting history holds at most this many live pieces in the four-week window (the job's THIN_PIECES). */
export const THIN_PIECES = 4;
const POST_DAYS: Record<number, number[]> = { 0: [], 1: [2], 2: [2, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6], 7: [0, 1, 2, 3, 4, 5, 6] };
const ARTICLE_WEEKS: Record<number, number[]> = { 0: [], 1: [1], 2: [1, 3], 3: [1, 2, 3], 4: [1, 2, 3, 4] };

function wholeOr(v: unknown, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= max ? n : fallback;
}

type PlanPiece = { kind: string; status: string; planned_for: string | null; date_passed?: boolean | null };

/** A person's posts the plan job counts: those with text. */
export function postsWithText(posts: Array<{ text: string | null }>): number {
  return posts.filter((p) => (p.text ?? "").trim()).length;
}

/**
 * What the plan job would do for this person now: `open` is the dates their
 * cadence leaves free in the next four weeks, `dates` how many it would plan.
 * With fewer than THIN_POSTS posts it plans only up to THIN_PIECES live pieces
 * in the window. Extend the plan is offered only when `dates` is above 0: with
 * none the job ends without a piece and the screen shows nothing new.
 */
export function planDates(person: { cadence?: unknown }, pieces: PlanPiece[], posts: number, now = new Date()): { open: number; dates: number } {
  const open = openPlanDates(person, pieces, now);
  if (posts >= THIN_POSTS) return { open, dates: open };
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const first = iso(start + DAY_MS), last = iso(start + PLAN_WEEKS * 7 * DAY_MS), cutoff = iso(start - STALE_DAYS * DAY_MS);
  const inWindow = pieces.filter((p) => {
    const d = String(p.planned_for ?? "").slice(0, 10);
    const passed = !!p.date_passed || (["idea", "draft"].includes(p.status) && !!p.planned_for && d < cutoff);
    return p.status !== "discarded" && !passed && d >= first && d <= last;
  }).length;
  return { open, dates: Math.max(0, Math.min(open, THIN_PIECES - inWindow)) };
}

/** The dates the person's cadence leaves free in the next four weeks (openSlots). */
function openPlanDates(person: { cadence?: unknown }, pieces: PlanPiece[], now: Date): number {
  const c = (person.cadence && typeof person.cadence === "object" && !Array.isArray(person.cadence) ? person.cadence : {}) as Record<string, unknown>;
  const postDays = new Set(POST_DAYS[wholeOr(c.posts_per_week, 7, 2)]);
  const articleWeeks = ARTICLE_WEEKS[wholeOr(c.articles_per_month, 4, 1)];
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const cutoff = iso(start - STALE_DAYS * DAY_MS);
  const day = (p: PlanPiece) => String(p.planned_for).slice(0, 10);
  const passed = (p: PlanPiece) => !!p.date_passed || (["idea", "draft"].includes(p.status) && day(p) < cutoff);
  const live = pieces.filter((p) => p.status !== "discarded" && p.planned_for && !passed(p));
  const posts = live.filter((p) => p.kind === "post").map(day);
  const heldPosts = new Set(posts);
  // A week (Monday to Sunday) takes new posts only up to its cadence, as in the job. QA 2 Dec 2026, T2-01.
  const weekOf = (d: string) => { const t = Date.parse(`${d}T00:00:00Z`); return iso(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS); };
  const perWeek = new Map<string, number>();
  for (const d of posts) perWeek.set(weekOf(d), (perWeek.get(weekOf(d)) ?? 0) + 1);
  const perWeekMax = wholeOr(c.posts_per_week, 7, 2);
  const articles = live.filter((p) => p.kind === "article").map(day);
  let open = 0;
  const wednesdays = new Map<string, string[]>();
  for (let i = 1; i <= PLAN_WEEKS * 7; i++) {
    const d = iso(start + i * DAY_MS);
    const weekday = new Date(start + i * DAY_MS).getUTCDay();
    if (postDays.has(weekday) && !heldPosts.has(d) && (perWeek.get(weekOf(d)) ?? 0) < perWeekMax) {
      open++;
      perWeek.set(weekOf(d), (perWeek.get(weekOf(d)) ?? 0) + 1);
    }
    if (weekday === 3) wednesdays.set(d.slice(0, 7), [...(wednesdays.get(d.slice(0, 7)) ?? []), d]);
  }
  for (const [month, days] of wednesdays) {
    const planned = articles.filter((a) => a.startsWith(month));
    const need = articleWeeks.length - planned.length;
    if (need > 0) open += Math.min(need, days.filter((d) => !planned.includes(d)).length);
  }
  return open;
}
