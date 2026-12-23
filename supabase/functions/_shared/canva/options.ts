// supabase/functions/_shared/canva/options.ts
//
// The rules for a post's design options, free of Deno and network imports so
// they can be tested.
//
// A request makes one design (Lital, 13 Oct: "one amazing option per design,
// not 3", for every design type). The planner writes a few briefs, strongest
// first; the first is made, and the others are kept so a design that does not
// finish is replaced from the next brief. Nobody ever sees a failure. When the
// replacements run out with nothing finished, the request closes quietly and a
// new one is made later, until the post's own time
// (_shared/design/requestRules.ts). A video is the exception: its one option
// buys one clip, so it is never replaced; when it does not finish, the
// request closes with its reason.

import { wordsOnly } from "../design/words.ts";
import { cleanLogoSpot, spotWords } from "../design/logoSpot.ts";

export const OPTIONS_WANTED = 1;
/** How many options a still request may start in all, replacements included. */
export const MAX_CANDIDATES = 3;
/** A video request starts one option only: each option buys a clip. */
export const VIDEO_CANDIDATES = 1;

/** How many options a request of this kind may start in all. */
export function candidatesFor(kind: string | null | undefined): number {
  return kind === "video" ? VIDEO_CANDIDATES : MAX_CANDIDATES;
}
export const BRIEFS_PLANNED = 3;

export interface Slide {
  /** The words set on the slide: one line, optionally a shorter second line. */
  headline: string[];
  /**
   * The text a design carries beyond its headline (17 Dec 2026): each piece is one card's, list item's, figure's or
   * quote's words, written from the post's copy, as the client's posts carry such text. Absent for a design that
   * carries its headline only, and on every brief from before.
   */
  words?: string[];
  /** The picture, described positively in the client's own visual vocabulary. */
  picture: string;
}

/** One option: a single design (headline + picture), a carousel (slides, cover first), or a video (cover and end card, with the footage between). */
export interface Brief extends Slide {
  slides?: Slide[];
  /** A video's footage, as one written shot for the video model. */
  footage?: string;
  /** A video's on-screen hook: how it looks and where it sits, from the type in the client's own posts. */
  text_style?: string;
  /** The client's own posts (paths in its library) whose layout this design builds on. */
  refs?: string[];
  /** A few words naming that layout, e.g. "quote card with portrait". */
  layout?: string;
}

/** A post the client's recent designs were built on, and what they showed, so the next one differs. */
export interface RecentDesign {
  refs: string[];
  layout: string | null;
  picture: string;
}

/** Most posts of the client's library a design builds on. */
export const MAX_POSTS_PER_DESIGN = 2;

/**
 * The posts an option names ("posts": [3, 7], numbered from 1 in the order
 * the library was shown), as library paths. Unknown numbers are dropped.
 */
export function chosenPosts(raw: unknown, library: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const n of raw) {
    const i = Number(n);
    if (!Number.isInteger(i) || i < 1 || i > library.length) continue;
    const path = library[i - 1];
    if (!out.includes(path)) out.push(path);
    if (out.length >= MAX_POSTS_PER_DESIGN) break;
  }
  return out;
}

/**
 * The library posts used longest ago (or never) by the client's recent
 * designs, for a brief whose planner named none. Taking the first posts of the
 * library instead made every such design build on the same three (13 Oct).
 */
export function leastRecentPosts(library: string[], recent: RecentDesign[], count = MAX_POSTS_PER_DESIGN): string[] {
  const lastUse = new Map<string, number>();
  recent.forEach((r, age) => r.refs.forEach((p) => { if (!lastUse.has(p)) lastUse.set(p, age); }));
  // Never used first, then the ones used longest ago; library order breaks ties.
  const rank = (p: string) => (lastUse.has(p) ? recent.length - lastUse.get(p)! : -1);
  return [...library].map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).slice(0, count).map((x) => x.p);
}

/** Every brief builds on posts the planner chose, or else on the least recently used ones. */
export function withRefs(briefs: Brief[], library: string[], recent: RecentDesign[]): Brief[] {
  const used: RecentDesign[] = [...recent];
  return briefs.map((b) => {
    if (b.refs?.length) return b;
    const refs = leastRecentPosts(library, used);
    used.unshift({ refs, layout: null, picture: "" });
    return { ...b, refs };
  });
}

function withChoice(brief: Brief, o: unknown, library: string[]): Brief {
  const refs = chosenPosts((o as { posts?: unknown })?.posts, library);
  const layout = String((o as { layout?: unknown })?.layout ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  return { ...brief, ...(refs.length ? { refs } : {}), ...(layout ? { layout } : {}) };
}

/** Slides in a carousel option: a cover with the hook, inner slides, and a closing slide. */
export const CAROUSEL_SLIDES = 5;

const MAX_HEADLINE_WORDS = 12;
/** Most pieces of text a design carries beyond its headline (limits of 17 Nov 2026, 49faf3bc). */
export const MAX_WORD_PIECES = 6;
/** Most words in one piece. */
export const MAX_PIECE_WORDS = 8;
/** Most words on one design in all: its headline and its pieces. */
export const MAX_DESIGN_WORDS = 45;

const wordCount = (s: string) => s.split(" ").filter(Boolean).length;

// Compare whole phrases, never arbitrary shared words. Only split at a line break or
// clause punctuation followed by space/end, leaving decimals, signs and product names intact.
function phrases(text: string): string[] {
  return text.normalize("NFC").toLowerCase().replace(/\p{Cf}/gu, "").replace(/[‑‐]/g, "-")
    .split(/[.,:;!?，。：；！？،؛؟]+(?: |$)| [–—] /u).map((s) => s.trim()).filter(Boolean);
}

// Compare consecutive, complete pieces only. The planner limits this to at most
// twelve headline parts and six labels, even when it moves a break between cards.
function eachPhraseRun(parts: string[], visit: (phrase: string, start: number, end: number) => void) {
  for (let i = 0; i < parts.length; i++) {
    for (let end = i + 1; end <= parts.length; end++) visit(parts.slice(i, end).join(" "), i, end);
  }
}

function distinctLabels(headline: string[], pieces: string[]): string[] {
  const title = new Set<string>();
  eachPhraseRun(headline.flatMap(phrases), (phrase) => title.add(phrase));

  const labels = pieces.map((piece) => phrases(piece).join(" "));
  const repeated = pieces.map(() => false);
  eachPhraseRun(labels, (phrase, start, end) => {
    if (title.has(phrase)) repeated.fill(true, start, end);
  });
  return pieces.filter((_, i) => !repeated[i] && labels.indexOf(labels[i]) === i);
}

/** An over-limit design still keeps its headline, without any cards. */
function cleanWords(raw: unknown, headline: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  // A slide number is never drawn (designPrompt: "no slide numbers"), so one given as words would fail the read-back every time.
  const pieces = raw.map((w) => wordsOnly(String(w ?? ""))).filter((w) => /[\p{L}\p{N}]/u.test(w) && !SLIDE_NUMBER.test(w));
  if (pieces.length > MAX_WORD_PIECES || pieces.some((w) => wordCount(w) > MAX_PIECE_WORDS)) return [];
  if (wordCount(headline.join(" ")) + pieces.reduce((n, w) => n + wordCount(w), 0) > MAX_DESIGN_WORDS) return [];
  return distinctLabels(headline, pieces);
}

/**
 * What a design's cards carry (17 Dec 2026). Until then a design held its headline and no other lettering, so the
 * cards, screens and lists the client's posts are built from came out empty.
 */
export const DESIGN_WORDS_RULE = "Follow the chosen posts' layout for cards, panels, screens, lists, figures and quotes. Give each one a distinct label. Set the headline once, including any second line. Leave its phrases out of the labels, even if split differently. Omit any card or panel with no distinct content. The words come only from the copy or the post's visual, never invented facts, figures, names or quotes. They name no brand, app or company (a named brand is drawn with its logo) and hold no slide numbers. A design that needs none gives an empty list.";

/** A slide counter such as "1/5" or "2 of 5". */
const SLIDE_NUMBER = /^\d+\s*(\/|of)\s*\d+$/i;

/**
 * The picture rule's line against empty surfaces kept for words (Moburst
 * LinkedIn documents and Pay The Pyper, 9 Dec 2026: "a blank glossy
 * frosted-glass panel", "chat bubbles ... empty of text"). The image model
 * draws them as asked and nothing fills them later.
 */
export const NO_BLANK_SURFACES = "Nothing in it waits for words: no blank or empty panel, card, box, frame, chat bubble, screen, sign or page, since nothing fills it afterwards; open space for the headline is fine.";

const BLANK = /^(blank|empty|textless|unmarked|unlabeled|unlabelled|wordless)$/;
const SURFACE = /^(shapes?|panels?|cards?|box(es)?|frames?|rectangles?|bubbles?|screens?|displays?|signs?|signboards?|boards?|billboards?|whiteboards?|chalkboards?|posters?|placards?|plaques?|labels?|banners?|pages?|sheets?|documents?|modules?|tablets?|windows?|tiles?|slates?|tags?|notes?|stickers?|badges?|pills?|buttons?|overlays?|mockups?|speech|chat|message|messages)$/;
/** Words that end the noun phrase a "blank" word describes: what follows is another thing. */
const STOP = /^(with|beside|holding|facing|on|in|at|near|and|or|of|by|under|over|behind|next|to|from|showing|the|a|an|into|onto|across|against|for|while|as|above|below)$/;
const OPEN = /^(space|spaces|area|areas|sky|skies|background|backdrop|room|rooms|field|fields|road|street|wall|walls|floor|floors|desk|table|bench|benches|chair|chairs|stage|beach|lot|horizon|shelf|shelves)$/;
const LEFT = /^(left|kept|stays|stay|is|are|remains|remain)$/;
const NO_WORDS = /\b(with no|without|empty of|free of|bare of|no)\s+(any\s+)?(text|words?|writing|lettering|copy|messages?)\b/i;

/** Whether a planned picture asks for an empty surface that stands in for words. */
export function asksForBlankSurface(picture: string): boolean {
  for (const clause of picture.toLowerCase().split(/[.;:!?()]/)) {
    const t = clause.match(/[a-z]+|,/g) ?? [];
    for (let i = 0; i < t.length; i++) {
      if (BLANK.test(t[i])) {
        // "a blank glossy frosted-glass panel", "a blank, glossy panel": the surface the word describes.
        for (let j = i + 1; j <= i + 5 && j < t.length; j++) {
          if (t[j] === ",") { if (j === i + 1) continue; break; }
          if (STOP.test(t[j]) || OPEN.test(t[j])) break;
          if (SURFACE.test(t[j])) return true;
        }
      }
      if (!SURFACE.test(t[i])) continue;
      // "a card left blank"
      if (LEFT.test(t[i + 1] ?? "") && BLANK.test(t[i + 2] ?? "")) return true;
      // "chat bubbles, all shapes empty of text"
      if (NO_WORDS.test(t.slice(i + 1, i + 9).filter((w) => w !== ",").join(" "))) return true;
    }
  }
  return false;
}

/** A slide from the planner's reply; `guard` drops one whose picture asks for a blank surface (video footage has its own rules). */
function cleanSlide(o: unknown, guard = true): Slide | null {
  const headline = Array.isArray((o as Slide)?.headline) ? (o as Slide).headline.map((l) => wordsOnly(String(l))).filter(Boolean).slice(0, 2) : [];
  const picture = String((o as Slide)?.picture ?? "").replace(/\s+/g, " ").trim();
  const words = headline.join(" ").split(" ").filter(Boolean).length;
  if (!headline.length || !picture || words > MAX_HEADLINE_WORDS || (guard && asksForBlankSurface(picture))) return null;
  const pieces = guard ? cleanWords((o as Slide)?.words, headline) : [];
  return pieces.length ? { headline, words: pieces, picture } : { headline, picture };
}

/**
 * Carousel briefs from the planner's reply: options whose every slide is well
 * formed and which have the slides asked for. The option's headline and
 * picture are its cover's.
 */
export function parseCarouselBriefs(text: string, slideCount = CAROUSEL_SLIDES, library: string[] = []): Brief[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try { data = JSON.parse(text.slice(start, end + 1)); } catch { return []; }
  const raw = (data as { options?: unknown })?.options;
  if (!Array.isArray(raw)) return [];
  const out: Brief[] = [];
  for (const o of raw) {
    const list = (o as { slides?: unknown })?.slides;
    if (!Array.isArray(list)) continue;
    const slides = list.map((s) => cleanSlide(s));
    if (slides.length !== slideCount || slides.some((x) => !x)) continue;
    const clean = slides as Slide[];
    out.push(withChoice({ ...clean[0], slides: clean }, o, library));
  }
  return out;
}

/**
 * Video briefs from the planner's reply: the on-screen hook, how it looks,
 * and the footage under it. An option missing any of them is dropped.
 */
export function parseVideoBriefs(text: string, library: string[] = [], opts: { filmed?: boolean; textless?: boolean } = {}): Brief[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try { data = JSON.parse(text.slice(start, end + 1)); } catch { return []; }
  const raw = (data as { options?: unknown })?.options;
  if (!Array.isArray(raw)) return [];
  const out: Brief[] = [];
  for (const o of raw as Array<Record<string, unknown>>) {
    const footage = String(o?.footage ?? "").replace(/\s+/g, " ").trim();
    // A client whose videos carry no text over the footage gets none: the video has no hook.
    if (opts.textless) {
      if (footage.length < 20) continue;
      out.push({ headline: [], picture: footage, footage, text_style: "" });
      continue;
    }
    const hook = cleanSlide({ headline: o?.headline, picture: footage || (opts.filmed ? "the filmed clip" : "") }, false);
    const textStyle = String(o?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    // A filmed clip is the footage, so a filmed plan has no footage of its own.
    if (!hook || (!opts.filmed && footage.length < 20) || textStyle.length < 10) continue;
    if (!opts.filmed && asksForBlankSurface(footage)) continue;
    // A generated clip set somewhere full of signs comes back lettered (16 Dec 2026); a filmed clip is what was filmed.
    if (!opts.filmed && asksForSignageScene(footage)) continue;
    out.push(withChoice({ ...hook, footage, text_style: textStyle }, o, library));
  }
  return out;
}

/** Briefs from the planner's reply, keeping only well-formed ones. */
export function parseBriefs(text: string, library: string[] = []): Brief[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try { data = JSON.parse(text.slice(start, end + 1)); } catch { return []; }
  const raw = (data as { options?: unknown })?.options;
  if (!Array.isArray(raw)) return [];
  const out: Brief[] = [];
  for (const o of raw) {
    const slide = cleanSlide(o);
    if (slide) out.push(withChoice(slide, o, library));
  }
  return out;
}

export type JobState = { status: "queued" | "running" | "done" | "failed" | "canceled"; step: string };

export interface RequestProgress {
  /** closed: every option was tried and none finished; the request is made again later. */
  status: "preparing" | "ready" | "closed";
  stage: "planning" | "designing" | "finishing" | "ready";
  options_ready: number;
  /** Start one more option (a replacement), from this brief. */
  start_brief: number | null;
}

/** Where a request stands, and whether it needs a replacement option, from its jobs. */
export function requestProgress(jobs: JobState[], wanted: number, briefCount: number, maxCandidates: number): RequestProgress {
  const ready = jobs.filter((j) => j.status === "done").length;
  const active = jobs.filter((j) => j.status === "queued" || j.status === "running");
  const started = jobs.length;
  if (ready >= wanted) return { status: "ready", stage: "ready", options_ready: ready, start_brief: null };
  const stillNeeded = wanted - ready - active.length;
  if (stillNeeded > 0 && started < maxCandidates) {
    return { status: "preparing", stage: stageOf(active), options_ready: ready, start_brief: started % Math.max(1, briefCount) };
  }
  if (active.length) return { status: "preparing", stage: stageOf(active), options_ready: ready, start_brief: null };
  return ready > 0
    ? { status: "ready", stage: "ready", options_ready: ready, start_brief: null }
    : { status: "closed", stage: "designing", options_ready: 0, start_brief: null };
}

/** The steps of a design or video still being made, before the logo and words go on. */
const DESIGNING_STEPS = new Set(["generate", "kit", "kit_wait", "title", "title_check", "frame", "frame_check", "clip"]);

function stageOf(active: JobState[]): RequestProgress["stage"] {
  if (!active.length) return "designing";
  return active.some((j) => j.step === "generate") ? "designing" : "finishing";
}

/**
 * Where an option stands, from its jobs: one job for a single design, one per
 * slide for a carousel. A carousel option is done when every slide is, and
 * has failed when any slide has.
 */
export function optionStates(jobs: Array<JobState & { option_index: number; slide_count?: number | null }>): JobState[] {
  const byOption = new Map<number, Array<JobState & { slide_count?: number | null }>>();
  for (const j of jobs) byOption.set(j.option_index, [...(byOption.get(j.option_index) ?? []), j]);
  return [...byOption.keys()].sort((a, b) => a - b).map((k) => {
    const slides = byOption.get(k)!;
    const expected = slides[0].slide_count ?? 1;
    // A canceled option has ended as surely as a failed one; counting it as running left its request waiting forever.
    if (slides.some((j) => j.status === "failed" || j.status === "canceled")) return { status: "failed", step: "failed" };
    if (slides.length >= expected && slides.every((j) => j.status === "done")) return { status: "done", step: "finished" };
    // A video counts as designing until its footage is ready; the join is its finishing.
    // A filmed clip needs no footage made: its hook and logo are its finishing.
    const filmed = slides.some((j) => (j as { input?: { footage_upload?: unknown } }).input?.footage_upload);
    return { status: "running", step: !filmed && slides.some((j) => DESIGNING_STEPS.has(j.step)) ? "generate" : "finishing" };
  });
}

/**
 * What the planner is told about the client's recent designs, so it builds the
 * next one on other posts of the library and shows another subject.
 */
export function recentLines(recent: RecentDesign[], library: string[]): string {
  if (!recent.length) return "";
  const lines = recent.map((r) => {
    const nums = r.refs.map((p) => library.indexOf(p) + 1).filter((n) => n > 0);
    const on = nums.length ? `built on ${nums.map((n) => `Post ${n}`).join(" and ")}` : "built on posts no longer in this set";
    return `- ${on}${r.layout ? `, ${r.layout}` : ""}: ${r.picture}`;
  });
  return [`The designs most recently made for this brand, newest first:`, ...lines].join("\n");
}

/**
 * What the planner is told when some of the posts come from other platforms
 * than the post's: each post is labeled with its platform and date, the
 * post's own platform first (design-request/library.ts).
 */
export function otherPlatformsLine(args: { platform: string; otherPlatforms?: boolean }): string {
  return args.otherPlatforms
    ? `Each post is labeled with the platform it was published on and its date, ${args.platform}'s own posts first. Posts from other platforms show the brand, not ${args.platform}'s layout.`
    : "";
}

/**
 * The note the person who asked for this design left on Regenerate (notes on
 * regenerate, Lital 3 Nov 2026), as one line every planner gets; "" without
 * one. Every option follows it.
 */
/**
 * The post's "Visual:" line, which the calendar shows on the post. A still or
 * a carousel was planned without it, so a design could come out unlike what
 * the post said it would show (Social AI sync, 18 Nov 2026, Sinéad). Its
 * picture follows it, drawn the way the chosen posts look.
 */
export function plannedVisualLine(visual: string | null | undefined, brand: string): string {
  const v = String(visual ?? "").trim();
  return v ? `The post's planned visual: ${v}\nEvery option's picture shows this: its subject and setting, drawn the way ${brand}'s chosen posts look. The options still differ in layout and headline.` : "";
}

export function noteLine(note: string | null | undefined): string {
  const n = String(note ?? "").trim();
  return n ? `A note from the person who asked for this design: "${n}". Every option follows it.` : "";
}

/**
 * The logo spot chosen for this design on Regenerate (team sync, 2 Dec 2026,
 * _shared/design/logoSpot.ts), as one line a still's and a carousel's planner
 * gets; "" for the client's own spot. The chosen posts show the logo where the
 * brand usually puts it, so the line says this design differs.
 */
export function logoSpotLine(spot: string | null | undefined, brand: string): string {
  const s = cleanLogoSpot(spot);
  return s ? `This design has ${brand}'s logo at the ${spotWords(s)}, not where ${brand}'s posts usually have it: every option leaves clear space for it there.` : "";
}

const CHOOSE_POSTS = (brand: string) =>
  `- posts: the numbers of one or two of ${brand}'s posts whose layout suits what this post says (a quote suits a quote layout, a comparison or list a comparison or list layout, a product or feature a product layout, a statement a statement layout). When the recent designs were built on a post and another suits the content as well, choose the other.\n` +
  `- layout: a few words naming the layout of the posts you chose.`;

/**
 * The shape of the page, for a still whose platform is uploaded in another
 * shape than 4:5 (17 Nov 2026, _shared/design/platformSize.ts, plannerShape:
 * "square frame (1:1)", "wide frame (16:9)"). Empty for 4:5 and for a
 * Story, so a plan for those reads as it always did.
 */
function shapeLine(shape: string | null | undefined): string {
  const s = String(shape ?? "").trim();
  return s ? `The design is drawn on a ${s}: plan a layout and a picture that fill that shape.` : "";
}

/** The planner's instruction for carousels: every option is a set of slides read in order. */
export function carouselPlannerPrompt(args: { brand: string; platform: string; copy: string; voice: string | null; visual?: string | null; count: number; slides: number; postCount: number; recent: string; guidance?: string; guide?: string; otherPlatforms?: boolean; note?: string | null; shape?: string | null; logoSpot?: string | null }): string {
  return [
    `The images are ${args.brand}'s own published posts, numbered Post 1 to Post ${args.postCount}.`,
    otherPlatformsLine(args),
    args.recent,
    args.guidance ?? "",
    args.guide ?? "",
    `Plan ${args.count} different carousel options for a new ${args.platform} carousel post with this copy:`,
    `"""${args.copy}"""`,
    args.voice ? `${args.brand}'s voice: ${args.voice}` : "",
    plannedVisualLine(args.visual, args.brand),
    shapeLine(args.shape),
    noteLine(args.note),
    logoSpotLine(args.logoSpot, args.brand),
    `Each option has exactly ${args.slides} slides, read in order. Slide 1 carries the hook. The middle slides each carry one point from the copy, in the copy's order. The last slide closes with the copy's call to action or takeaway.`,
    "For each option give:",
    CHOOSE_POSTS(args.brand),
    "- slides, and for each slide:",
    `  - headline: the words set on that slide, written in ${args.brand}'s voice from the copy, in the copy's language. One line of at most 8 words, optionally a second, shorter line.`,
    "  - picture: one sentence describing the picture behind the words, using the kinds of subjects, materials, light and composition of the posts you chose, with a subject the recent designs did not show. Describe what is in the picture, all of it in sharp focus. It holds no logos or brand marks and names no brand; any card, panel, screen or list in it carries the option's words, and nothing else in it carries lettering. It shows no real or identifiable person and no portrait standing in for one: where a chosen post has a person, use an object, a scene or hands instead. " + NO_BLANK_SURFACES + " The slides of one option share one setting and look, so they read as a series, and each slide shows a different subject or moment, so no two slides repeat a picture.",
    `  - words: ${DESIGN_WORDS_RULE} At most ${MAX_WORD_PIECES} pieces of at most ${MAX_PIECE_WORDS} words each.`,
    "The options differ from each other in layout or setting, and in wording. Put the strongest first: it is the one that will be made, so it should be the one you would publish.",
    `Reply with JSON only: {"options":[{"posts":[2],"layout":"...","slides":[{"headline":["line one","optional line two"],"words":["..."],"picture":"..."}]}]}`,
  ].filter(Boolean).join("\n");
}

/** How a client's own published videos look and move, read from stills of them. */
export interface VideoStyle {
  /** What the videos are, e.g. "cinematic reels of fictional footballers in club kits". */
  format: string;
  subjects: string;
  /** Shot types, how long shots last and how they cut. */
  shots: string;
  camera: string;
  /** Light, grade and palette. */
  look: string;
  /** Who appears: real identifiable people (filmed), made-up characters, or nobody. */
  people: "real" | "fictional" | "none";
  /** Text over the footage: none, captions, or titles. */
  on_screen_text: "none" | "captions" | "titles";
  /** How that text looks and where it sits. */
  text_style: string;
  /** Whether the brand's logo shows over the footage. */
  logo: "none" | "shown";
  /** When the logo shows: only at the close, or throughout at one spot of the frame. */
  logo_at?: LogoAt;
  /** The logo's width as a share of the frame's shorter side, as in the client's videos (they may be landscape). */
  logo_width?: number;
  /** Whether a video model can make new videos in this style; false when it rests on real people, places, screens or products. */
  generatable?: boolean;
  /** When it cannot: what a new video needs filmed or recorded, in a few words that follow "it needs". */
  needs?: string;
  /** How the client's filmed or recorded videos (real people, screens) are edited, when it has any. */
  filmed?: FilmedFormat;
  sound: string;
  /** Other formats the videos use, such as filmed talks. */
  other_formats: string;
}

/** How a client edits its filmed or recorded videos: what a filmed clip is made into. */
export interface FilmedFormat {
  /** What these videos are, e.g. "the attorney talking to camera in his office". */
  what: string;
  /** Captions of the speech: none, word by word, or a line at a time. */
  captions: "none" | "words" | "lines";
  /** How the captions look and where they sit. */
  caption_style: string;
  /** The Google Fonts family closest to the captions' type. */
  caption_font: string;
  caption_color: string;
  /** The color the spoken word or key words light up in, or empty. */
  highlight_color: string;
  caption_position: "top" | "middle" | "lower-middle" | "bottom";
  /** Where the captions' middle sits, as a share of the frame's height from the top, measured from the client's videos. */
  caption_y?: number;
  /** A title over the clip (the post's hook), and how it looks. */
  title: "none" | "shown";
  title_style: string;
  logo_at?: LogoAt;
  logo_width?: number;
  /** Which of the client's videos (1-based) ends on an end card, and how many seconds it lasts; 0 when none does. */
  end_card_video: number;
  end_card_seconds: number;
}

export const LOGO_SPOTS = ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"] as const;
export type LogoAt = "end" | typeof LOGO_SPOTS[number];

/** The instruction for reading a client's videos from their stills. */
export function videoStylePrompt(brand: string, videos: number, framesPer: number): string {
  return [
    `The images are stills from ${brand}'s own published social videos, ${framesPer} per video in time order: ${Array.from({ length: videos }, (_, i) => `Video ${i + 1} is images ${i * framesPer + 1} to ${(i + 1) * framesPer}`).join(", ")}.`,
    `Describe how ${brand}'s videos look and move, so that new videos can be made in the same style.`,
    "If the videos use more than one format, describe the one that can be made without filming real people (for example animation, 3D, or made-up characters), and name the others in other_formats.",
    "Reply with JSON only:",
    '{"format":"what these videos are","subjects":"what is on screen","shots":"shot types, shot lengths and how they cut","camera":"how the camera moves","look":"light, grade and palette","people":"real" or "fictional" or "none","on_screen_text":"none" or "captions" or "titles","text_style":"how any text over the footage looks and where it sits, or empty","logo":"none" or "shown","logo_at":"end" when the logo shows only at the close, else where it sits throughout: "top-left", "top-center", "top-right", "bottom-left", "bottom-center" or "bottom-right","logo_width":the width of the logo as a share of the shorter side of the frame, for example 0.18,"generatable":true when new videos in this style can be made entirely by a video model (animation, 3D, CGI, made-up people and places), false when the style rests on filming real people or real places, recording real screens, or showing the real products or packaging of the brand,"needs":"when generatable is false, what a new video needs filmed or recorded, in a few words that follow the words it needs, for example your team filmed in the office, or a screen recording of your app; empty otherwise","filmed":null when none of the videos are filmed or recorded (real people or screens), otherwise how those videos are edited: {"what":"what they are","captions":"none" or "words" or "lines","caption_style":"how the captions look and where they sit","caption_font":"the Google Fonts family closest to the caption type","caption_color":"#rrggbb","highlight_color":"#rrggbb of the word or key words that light up, or empty","caption_position":"top" or "middle" or "lower-middle" or "bottom","caption_y":where the middle of the captions sits as a share of the frame height from the top, for example 0.76,"title":"none" or "shown","title_style":"how a title over the clip looks and where it sits, or empty","logo_at":"end" or a spot such as "top-left", or "none","logo_width":share of the shorter side of the frame,"end_card_video":the number of the video that ends on a branded end card, or 0,"end_card_seconds":how many seconds that end card lasts},"sound":"music, voice or effects","other_formats":"other formats, or empty"}',
  ].join("\n");
}

/** The style read back, or null when the reply is not the JSON asked for. */
export function parseVideoStyle(text: string): VideoStyle | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const str = (k: string) => String(o?.[k] ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  const format = str("format");
  if (!format) return null;
  const people = str("people").toLowerCase();
  const onScreen = str("on_screen_text").toLowerCase();
  return {
    format, subjects: str("subjects"), shots: str("shots"), camera: str("camera"), look: str("look"),
    people: people === "real" ? "real" : people === "fictional" ? "fictional" : "none",
    on_screen_text: onScreen === "captions" ? "captions" : onScreen === "titles" ? "titles" : "none",
    text_style: str("text_style"),
    logo: str("logo").toLowerCase() === "shown" ? "shown" : "none",
    ...logoTiming(o),
    ...filmedFormat(o?.filmed),
    ...(o?.generatable === false || String(o?.generatable).toLowerCase() === "false" ? { generatable: false, needs: str("needs") } : o?.generatable === true || String(o?.generatable).toLowerCase() === "true" ? { generatable: true } : {}),
    sound: str("sound"), other_formats: str("other_formats"),
  };
}

/** Where and how big the logo is in the client's videos, when the reply says so plainly. */
function logoTiming(o: Record<string, unknown>): { logo_at?: LogoAt; logo_width?: number } {
  if (String(o?.logo ?? "").toLowerCase() !== "shown") return {};
  const at = String(o?.logo_at ?? "").toLowerCase().trim();
  const width = Number(o?.logo_width);
  return {
    ...(at === "end" || (LOGO_SPOTS as readonly string[]).includes(at) ? { logo_at: at as LogoAt } : {}),
    ...(Number.isFinite(width) && width >= 0.05 && width <= 0.8 ? { logo_width: Math.round(width * 1000) / 1000 } : {}),
  };
}

/** The client's filmed format read back, or nothing when the reply has none. */
function filmedFormat(f: unknown): { filmed?: FilmedFormat } {
  if (!f || typeof f !== "object") return {};
  const o = f as Record<string, unknown>;
  const str = (k: string, max = 300) => String(o[k] ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const hex = (k: string) => (/^#[0-9a-f]{6}$/i.test(str(k)) ? str(k).toLowerCase() : "");
  const what = str("what");
  if (!what) return {};
  const captions = str("captions").toLowerCase();
  const position = str("caption_position").toLowerCase();
  const at = str("logo_at").toLowerCase();
  const width = Number(o.logo_width);
  const endVideo = Math.max(0, Math.min(6, Math.round(Number(o.end_card_video) || 0)));
  const endSeconds = Number(o.end_card_seconds);
  return {
    filmed: {
      what,
      captions: captions === "words" ? "words" : captions === "lines" ? "lines" : "none",
      caption_style: str("caption_style"),
      caption_font: str("caption_font", 60).replace(/[^A-Za-z0-9 ]/g, "") || "Montserrat",
      caption_color: hex("caption_color") || "#ffffff",
      highlight_color: hex("highlight_color"),
      caption_position: position === "top" || position === "middle" || position === "bottom" ? position : "lower-middle",
      ...(Number.isFinite(Number(o.caption_y)) && Number(o.caption_y) >= 0.05 && Number(o.caption_y) <= 0.95 ? { caption_y: Math.round(Number(o.caption_y) * 1000) / 1000 } : {}),
      title: str("title").toLowerCase() === "shown" ? "shown" : "none",
      title_style: str("title_style"),
      ...(at === "end" || (LOGO_SPOTS as readonly string[]).includes(at) ? { logo_at: at as LogoAt } : {}),
      ...(Number.isFinite(width) && width >= 0.05 && width <= 0.8 ? { logo_width: Math.round(width * 1000) / 1000 } : {}),
      end_card_video: endVideo,
      end_card_seconds: endVideo && Number.isFinite(endSeconds) ? Math.max(0.5, Math.min(4, Math.round(endSeconds * 10) / 10)) : 0,
    },
  };
}

/** What to film or record for a post whose video is filmed, for Moburst staff. */
export interface ShotBrief {
  who: string;
  where: string;
  framing: string;
  seconds: number;
  shots: Array<{ seconds: number; what: string }>;
  say: string;
  notes: string;
}

/**
 * The shape a video post is made in, as the planner and the shot brief name
 * it (18 Nov 2026, _shared/video/videoSize.ts): its word and its ratio. With
 * none given it is "vertical" and "9:16", the words every video was planned
 * with before; only these words change for a video of another shape.
 */
export interface VideoShape { word: string; label: string }
const videoShape = (f?: VideoShape) => f?.word ?? "vertical";
const videoLabel = (f?: VideoShape) => f?.label ?? "9:16";

/** The instruction for a post's shot brief, in the client's filmed format. */
export function shotBriefPrompt(args: { brand: string; platform: string; copy: string; visual?: string | null; reason: string; format?: string; voice?: string | null; frame?: VideoShape }): string {
  return [
    `Write a shot brief for ${args.brand}'s team to film a new ${args.platform} ${videoShape(args.frame)} video (${videoLabel(args.frame)}) on a phone. It is filmed because ${args.reason}.`,
    args.format ? `${args.brand}'s filmed videos are: ${args.format}. Match them.` : "",
    `The post's copy:`,
    `"""${args.copy}"""`,
    args.visual ? `The post's planned visual: ${args.visual}` : "",
    args.voice ? `${args.brand}'s voice: ${args.voice}` : "",
    "Keep it short and practical: who is on camera, where, how it is framed, how long, the shots in order with their seconds, and the lines to say, written from the copy in the brand's voice, spoken naturally. Captions, title, logo and end card are added afterwards, so leave them out.",
    'Reply with JSON only: {"who":"...","where":"...","framing":"...","seconds":20,"shots":[{"seconds":5,"what":"..."}],"say":"the lines to say","notes":"one or two tips, or empty"}',
  ].filter(Boolean).join("\n");
}

/** The shot brief read back, or null when the reply is not the JSON asked for. */
export function parseShotBrief(text: string): ShotBrief | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const str = (k: string) => String(o?.[k] ?? "").trim().slice(0, 1200);
  const shots = Array.isArray(o.shots) ? (o.shots as Array<Record<string, unknown>>).map((x) => ({ seconds: Math.max(1, Math.round(Number(x?.seconds) || 0)), what: String(x?.what ?? "").trim().slice(0, 400) })).filter((x) => x.what).slice(0, 8) : [];
  if (!str("who") || !str("say") || !shots.length) return null;
  return { who: str("who"), where: str("where"), framing: str("framing"), seconds: Math.max(5, Math.min(90, Math.round(Number(o.seconds) || 0) || shots.reduce((a, x) => a + x.seconds, 0))), shots, say: str("say"), notes: str("notes") };
}

/**
 * When a client's videos cannot be made by a video model (they rest on real
 * people, places, screens or products), the line a video post shows instead of
 * a generated video: what it needs filmed or recorded. Null when it can be made.
 */
export function filmedNeed(style: Pick<VideoStyle, "generatable" | "needs"> | null | undefined): string | null {
  if (!style || style.generatable !== false) return null;
  return `it needs ${style.needs?.trim() || "footage filmed for it"}`;
}

/**
 * The footage carries no words at all: the title layer is the only text.
 * (Until 11 Nov 2026 the client's "scene words" were named here as the one
 * lettering allowed; every model painted whatever words it was given.)
 */
/** The planner chooses settings without signs (16 Dec 2026): the image model letters every road sign, shop front and lit tower it draws. */
export const NO_SIGNAGE_SCENES = "Choose a setting where signs do not belong: not a road, highway, street, shop front, station or city skyline; use interiors, objects, materials, nature or hands.";
const SIGNAGE_SCENE = /\b(interstates?|highways?|freeways?|motorways?|overpass(es)?|storefronts?|shop\s*fronts?|shopfronts?|skylines?|downtown|billboards?|subways?|times\s+square|rush[\s-]+hour\s+traffic)\b/i;

/** Whether a planned video's footage is set somewhere full of signs, which the image model fills with garbled lettering. */
export function asksForSignageScene(footage: string): boolean {
  return SIGNAGE_SCENE.test(footage);
}

export function sceneLettering(): string {
  return NO_SIGNAGE_SCENES + " It holds no lettering, numbers, logos or brand marks, and names no brand. Nothing in it carries writing: no signs, labels, scoreboards, banners, packaging text, pills or buttons, however small or far in the background; shirts, jerseys and kits are plain, with no numbers, names or crests. " + NO_EMPTY_FOOTAGE;
}

/** Footage holds no empty surface (17 Dec 2026): a wall of empty glowing tiles read as unfinished on the 25 Dec Moburst video. */
export const NO_EMPTY_FOOTAGE = "No empty tile, panel, card, frame or screen stands in for words: every surface in it is a whole object or a whole scene.";

/** The style in a few lines, for the planner. */
export function styleLines(brand: string, s: VideoStyle): string {
  return [
    `How ${brand}'s own videos look and move:`,
    `- format: ${s.format}`,
    s.subjects ? `- on screen: ${s.subjects}` : "",
    s.shots ? `- shots and cuts: ${s.shots}` : "",
    s.camera ? `- camera: ${s.camera}` : "",
    s.look ? `- look: ${s.look}` : "",
    `- text over the footage: ${s.on_screen_text === "none" ? "none" : `${s.on_screen_text}, ${s.text_style}`}`,
    s.sound ? `- sound: ${s.sound}` : "",
    s.logo === "none" ? "- logo: none over the footage" : s.logo_at === "end" ? "- logo: closes the video, laid over the last moments" : s.logo_at ? `- logo: ${s.logo_at.replace("-", " ")} throughout` : "",
  ].filter(Boolean).join("\n");
}

/**
 * The planner's instruction for a video post. The footage is one 8-second
 * clip the video model makes from an opening frame drawn in the look of the
 * client's own videos (their kit) or posts; the hook is set over it as on-screen text in the
 * type of the client's posts, with the client's logo file (13 Oct: video must
 * follow the client's own videos, carry the exact copy and logo, and have sound).
 */
/** A hook is set straight on the footage (Moburst, 29 Nov 2026: one came out on an off-white paper card no Moburst video has). */
const HOOK_ON_FOOTAGE = "It sits directly on the footage with a soft glow or shadow: no card, box, band, panel, sticker or paper behind it.";

export function videoPlannerPrompt(args: { brand: string; platform: string; copy: string; voice: string | null; visual?: string | null; count: number; postCount: number; recent: string; guidance?: string; guide?: string; filmed?: string | null; style?: VideoStyle | null; videos?: number; framesPer?: number; otherPlatforms?: boolean; note?: string | null; frame?: VideoShape; videoText?: string | null }): string {
  if (args.style && !args.filmed) {
    // Planned from the client's own videos (14 Oct: "make videos in a similar
    // style to their VIDEOS, not statics"): the images are stills from them.
    const s = args.style;
    const people = s.people === "fictional"
      ? "People in it are made-up characters like the ones in the videos, never real or famous people or the brand's staff."
      : "It shows no real or identifiable person: use the kinds of subjects the videos show instead.";
    return [
      `The images are stills from ${args.brand}'s own published videos, ${args.framesPer ?? 8} per video in time order${args.videos ? ` (${args.videos} videos)` : ""}.`,
      styleLines(args.brand, s),
      args.guidance ?? "",
      args.guide ?? "",
      `Plan ${args.count} different options for a new ${args.platform} ${videoShape(args.frame)} video post (${videoLabel(args.frame)}) with this copy:`,
      `"""${args.copy}"""`,
      args.visual ? `The post's planned visual: ${args.visual}` : "",
      args.voice ? `${args.brand}'s voice: ${args.voice}` : "",
      noteLine(args.note),
      `A video model makes the footage as one 8-second clip with sound, starting from an opening frame drawn in the look of these videos; it can cut between shots. The new video looks and moves like ${args.brand}'s own videos: the same kind of subjects, shots, cuts, camera, light and grade.`,
      "For each option give:",
      `- footage: the video for the video model in three to five sentences, shot by shot (two to four shots, each with its seconds), in the style of ${args.brand}'s videos, all in sharp focus. ${sceneLettering()} It shows no screens, dashboards, charts, documents or interfaces (the video model fills those with garbled writing). ${people} It is whole scenes: no band, panel or empty area kept for text.${s.logo === "shown" && s.logo_at === "end" ? ` ${args.brand}'s videos close on their logo, which is laid over the last moments afterwards: the last shot ends the way their videos end before the logo.` : ""}`,
      s.on_screen_text === "none"
        ? `${args.brand}'s videos carry no text over the footage, so this video carries none: the copy goes with the post.`
        : [
            `- headline: the text over the footage, written in ${args.brand}'s voice from the copy, in the copy's language, the way ${args.brand}'s videos put text on screen. One line of at most 8 words, optionally a second, shorter line.`,
            `- text: one sentence on how it looks and where it sits, taken from the text in ${args.brand}'s videos (${s.text_style || s.on_screen_text}). Keep their treatment as it is: no box, band, panel or overlay behind the text unless their videos have one.`,
          ].join("\n"),
      "The options differ from each other in footage. Put the strongest first: it is the one that will be made.",
      s.on_screen_text === "none"
        ? 'Reply with JSON only: {"options":[{"footage":"..."}]}'
        : 'Reply with JSON only: {"options":[{"footage":"...","headline":["line one","optional line two"],"text":"..."}]}',
    ].filter(Boolean).join("\n");
  }
  if (args.filmed) {
    // The client's own clip is the footage, used as it is with its sound.
    return [
      `The images are ${args.brand}'s own published posts, numbered Post 1 to Post ${args.postCount}.`,
      otherPlatformsLine(args),
      args.guide ?? "",
      `Plan ${args.count} different hooks for a new ${args.platform} ${videoShape(args.frame)} video post (${videoLabel(args.frame)}) with this copy:`,
      `"""${args.copy}"""`,
      args.visual ? `The post's planned visual: ${args.visual}` : "",
      args.voice ? `${args.brand}'s voice: ${args.voice}` : "",
      noteLine(args.note),
      `The footage is ${args.brand}'s own filmed clip (this post was filmed because ${args.filmed}), used as it is with its sound. Over it the hook is set as on-screen text, with ${args.brand}'s logo.`,
      "For each option give:",
      CHOOSE_POSTS(args.brand),
      `- headline: the hook set on screen, written in ${args.brand}'s voice from the copy, in the copy's language. One line of at most 8 words, optionally a second, shorter line.`,
      // A filmed clip sets its hook the way the brand's own videos set text, never on the posts' cards (29 Nov 2026).
      args.videoText
        ? `- text: one sentence on how the hook looks on screen, the way ${args.brand}'s own videos set their text: ${args.videoText}. Set at the top of the frame or in the lower third so faces and the main subject stay clear. ${HOOK_ON_FOOTAGE}`
        : `- text: one sentence on how the hook looks on screen, taken from the type in the posts you chose (weight, case, color, glow or shadow), set at the top of the frame or in the lower third so faces and the main subject stay clear. ${HOOK_ON_FOOTAGE}`,
      "The options differ in wording. Put the strongest first: it is the one that will be made.",
      'Reply with JSON only: {"options":[{"posts":[2],"layout":"...","headline":["line one","optional line two"],"text":"..."}]}',
    ].filter(Boolean).join("\n");
  }
  return [
    `The images are ${args.brand}'s own published posts, numbered Post 1 to Post ${args.postCount}.`,
    otherPlatformsLine(args),
    args.recent,
    args.guidance ?? "",
    args.guide ?? "",
    `Plan ${args.count} different options for a new ${args.platform} ${videoShape(args.frame)} video post (${videoLabel(args.frame)}) with this copy:`,
    `"""${args.copy}"""`,
    args.visual ? `The post's planned visual: ${args.visual}` : "",
    args.voice ? `${args.brand}'s voice: ${args.voice}` : "",
    noteLine(args.note),
    `The video is one continuous 8-second shot of footage with sound, made by a video model from an opening frame drawn in the world of ${args.brand}'s posts. Over it the hook is set as on-screen text, with ${args.brand}'s logo.`,
    "For each option give:",
    CHOOSE_POSTS(args.brand),
    `- headline: the hook set on screen, written in ${args.brand}'s voice from the copy, in the copy's language. One line of at most 8 words, optionally a second, shorter line.`,
    args.videoText
      ? `- text: one sentence on how the hook looks on screen and where it sits (top, center or lower third), the way ${args.brand}'s own videos set their text: ${args.videoText}. ${HOOK_ON_FOOTAGE}`
      : `- text: one sentence on how the hook looks on screen, taken from the type in the posts you chose (weight, case, color, glow or shadow) and where on the frame it sits (top, center or lower third), so it reads clearly over moving footage. ${HOOK_ON_FOOTAGE}`,
    `- footage: one shot, described for the video model in two or three sentences: what is in frame, how it moves, how the camera moves, the light and the palette, in the world of ${args.brand}'s posts and videos, all of it in sharp focus. ${NO_SIGNAGE_SCENES} It holds no lettering, numbers, signs, logos or brand marks, and no screens, dashboards, charts, documents or interfaces (the video model fills those with garbled writing), and names no brand. It shows no real or identifiable person: use objects, materials, places, hands or abstract motion instead. It is one whole scene: it holds no band, panel or empty area kept for the hook, which is laid over it as it is.`,
    "The options differ from each other in footage and wording. Put the strongest first: it is the one that will be made, so it should be the one you would publish.",
    'Reply with JSON only: {"options":[{"posts":[2],"layout":"...","headline":["line one","optional line two"],"text":"...","footage":"..."}]}',
  ].filter(Boolean).join("\n");
}

/**
 * The planner's instruction. The pictures it writes go to the image model as
 * they are. A Story (story: true) gets one line more; its headline limits are
 * a feed post's.
 */
export function plannerPrompt(args: { brand: string; platform: string; copy: string; voice: string | null; visual?: string | null; count: number; postCount: number; recent: string; guidance?: string; guide?: string; story?: boolean; otherPlatforms?: boolean; note?: string | null; shape?: string | null; logoSpot?: string | null }): string {
  return [
    `The images are ${args.brand}'s own published posts, numbered Post 1 to Post ${args.postCount}.`,
    otherPlatformsLine(args),
    args.recent,
    args.guidance ?? "",
    args.guide ?? "",
    `Plan ${args.count} different design options for a new ${args.platform} post with this copy:`,
    `"""${args.copy}"""`,
    args.voice ? `${args.brand}'s voice: ${args.voice}` : "",
    plannedVisualLine(args.visual, args.brand),
    shapeLine(args.shape),
    args.story ? "This post is a Story: its frame is seen full screen for a few seconds, so the headline carries the message, and a second line may carry the call to action." : "",
    noteLine(args.note),
    logoSpotLine(args.logoSpot, args.brand),
    "For each option give:",
    CHOOSE_POSTS(args.brand),
    `- headline: the words that will be set on the design, written in ${args.brand}'s voice from the post's message, in the copy's language. One line of at most 8 words, optionally a second, shorter line.`,
    "- picture: one sentence describing the picture behind the words, using the kinds of subjects, materials, light and composition of the posts you chose, with a subject the recent designs did not show. Describe what is in the picture, all of it in sharp focus. It holds no logos or brand marks and names no brand; any card, panel, screen or list in it carries the option's words, and nothing else in it carries lettering. It shows no real or identifiable person and no portrait standing in for one: where a chosen post has a person, use an object, a scene or hands instead. " + NO_BLANK_SURFACES,
    `- words: ${DESIGN_WORDS_RULE} At most ${MAX_WORD_PIECES} pieces of at most ${MAX_PIECE_WORDS} words each.`,
    "The options differ from each other in layout or picture, and in headline. Put the strongest first: it is the one that will be made, so it should be the one you would publish.",
    'Reply with JSON only: {"options":[{"posts":[2],"layout":"...","headline":["line one","optional line two"],"words":["..."],"picture":"..."}]}',
  ].filter(Boolean).join("\n");
}
