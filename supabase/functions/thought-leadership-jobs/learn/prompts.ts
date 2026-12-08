// The learning and preferences prompts and their parsers.

import {
  COPY_MIN_POSTS, mergePrompt, type MemorySignal, parseOverallVoice, parseVoiceProfile, type PlatformVoice, type Preference, voiceProfilePrompt, voiceSample,
  type VoicePost,
} from "../../_shared/voice/voice.ts";
import type { DesignStyleSynthesis } from "../../_shared/design-prompts/flattenSynthesis.ts";
import { jsonObject } from "../util.ts";

export const PLATFORM = "LinkedIn";
export const MAX_TOPICS = 8;

const str = (x: unknown, n: number) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, n) : "");
const nameOf = (name: string | null | undefined) => str(name, 120) || "this person";

export interface LearnPost { id: string; publishedAt: string; text: string; format: string; url: string | null }

export function voicePosts(posts: LearnPost[]): VoicePost[] {
  return voiceSample(posts.map((p) => ({ platform: PLATFORM, text: p.text, publishedAt: p.publishedAt, format: p.format, link: p.url })))[PLATFORM] ?? [];
}

/** page: a LinkedIn company page, whose posts are the company's own, written as "we". */
export function voicePrompt(name: string | null, sample: VoicePost[], page = false): string | null {
  if (sample.length < COPY_MIN_POSTS) return null;
  const who = nameOf(name);
  return [
    voiceProfilePrompt(who, { [PLATFORM]: sample.map(({ text, date, format }) => ({ text, date, format })) }, [PLATFORM]),
    page
      ? `These are ${who}'s own company page posts, written as the company in the first person plural ("we"): describe how ${who} writes as a company.`
      : `These are ${who}'s own posts, written in the first person: describe how ${who} writes, never a company voice.`,
  ].join("\n\n");
}

export interface ProvisionalVoiceInput {
  name: string | null;
  headline: string | null;
  role: string | null;
  expertise: string | null;
  about: string | null;
  topics: string[];
  /** The person's usable posts (voicePosts): fewer than COPY_MIN_POSTS. */
  posts: VoicePost[];
}

/** An about short of this, with no post, is too little writing to describe a voice from. */
export const PROVISIONAL_MIN_ABOUT = 40;

/**
 * A thin history's voice (fewer than COPY_MIN_POSTS usable posts): a provisional, lower-confidence description from
 * the posts they have (quote posts carry only their own words) and their profile's words, kept to what that shows.
 * Null when there is nothing they wrote to describe: no post and too short an about.
 * page: a LinkedIn company page, whose words are the company's own, written as "we".
 */
export function provisionalVoicePrompt(i: ProvisionalVoiceInput, page = false): string | null {
  const about = str(i.about, 1500);
  if (!i.posts.length && about.length < PROVISIONAL_MIN_ABOUT) return null;
  const who = nameOf(i.name);
  const n = i.posts.length;
  const fields = '"summary":"...","opening":"...","length":"...","structure":"...","emoji":"...","hashtags":"...","cta":"...","person":"...","formality":"...","phrases":["..."]';
  const profile = [
    str(i.headline, 300) && `Headline: ${str(i.headline, 300)}`, str(i.role, 200) && `Role: ${str(i.role, 200)}`,
    str(i.expertise, 300) && `Expertise: ${str(i.expertise, 300)}`, about && `About: ${about}`,
  ].filter(Boolean).join("\n");
  const topics = i.topics.map((t) => str(t, 80)).filter(Boolean);
  return [
    n
      ? `${who} has only ${n} LinkedIn post${n === 1 ? "" : "s"} with words of their own, fewer than the ${COPY_MIN_POSTS} a full voice profile needs. Describe how ${who} writes as a provisional, lower-confidence profile, from what exists: their posts below (their own words, including words they added on top of a post they reshared) and the words in their profile.`
      : `${who} has no posts yet, fewer than the ${COPY_MIN_POSTS} a full voice profile needs. Describe how ${who} writes as a provisional, lower-confidence profile from the words in their profile only: its wording, formality and person.`,
    page ? `${who} is a company page: its posts and profile are the company's own words, written as the company in the first person plural ("we"). Describe how ${who} writes as a company.` : "",
    `Describe only what this material shows. Where it shows nothing for a field (for example emoji or hashtags), write "not shown yet" rather than guessing. Never add facts about ${who}: no employer, result, number, story or opinion the material does not state.`,
    profile ? `${who}'s profile:\n${profile}` : "",
    topics.length ? `${who}'s topics (what they write about, not how; use them only to keep the summary about their own subjects): ${topics.map((t) => `"${t}"`).join(", ")}.` : "",
    n ? `${who}'s posts:\n${i.posts.map((p) => `- ${p.date} ${p.format}: "${str(p.text, 1500)}"`).join("\n")}` : "",
    "Give:",
    [
      "- summary: one sentence on how they write",
      "- opening: how posts usually start",
      "- length: typical length",
      "- structure: line breaks, lists, paragraphs",
      "- emoji: whether and how emoji are used",
      "- hashtags: how many and what kind, and where",
      "- cta: how posts ask the reader to act, if they do",
      "- person: \"I\", \"we\", \"you\", or third person",
      "- formality: how formal or casual",
      "- phrases: up to 8 words or phrases they repeat (none when nothing repeats)",
    ].join("\n"),
    `Reply with JSON only: {"platforms":{"${PLATFORM}":{${fields}}}}`,
  ].filter(Boolean).join("\n\n");
}

export function parseVoice(text: string): { linkedin: PlatformVoice | null; overall: PlatformVoice | null } | null {
  const linkedin = parseVoiceProfile(text, [PLATFORM])[PLATFORM] ?? null;
  const overall = parseOverallVoice(text);
  return linkedin || overall ? { linkedin, overall } : null;
}

export function anglesPrompt(name: string | null, posts: LearnPost[]): string {
  const who = nameOf(name);
  return [
    `Below are LinkedIn posts ${who} published. For each post, write its angle and its topic.`,
    "- angle: one line saying the point the post makes (its view or lesson, not its subject), under 25 words.",
    "- topic: two to four words naming the subject, reused across posts on the same subject.",
    ...posts.map((p) => `[${p.id}] ${p.publishedAt.slice(0, 10)} ${p.format}: "${str(p.text, 1500)}"`),
    'Reply with JSON only: {"posts":[{"id":"...","angle":"...","topic":"..."}]}',
  ].join("\n\n");
}

export function parseAngles(text: string, ids: string[]): Map<string, { angle: string; topic: string | null }> {
  const data = jsonObject(text);
  const known = new Set(ids);
  const out = new Map<string, { angle: string; topic: string | null }>();
  for (const r of Array.isArray(data?.posts) ? (data!.posts as Array<Record<string, unknown>>) : []) {
    const id = String(r?.id ?? "");
    const angle = str(r?.angle, 300);
    if (!known.has(id) || !angle || out.has(id)) continue;
    out.set(id, { angle, topic: str(r?.topic, 80) || null });
  }
  return out;
}

export interface TopicsInput {
  name: string | null;
  headline: string | null;
  role: string | null;
  expertise: string | null;
  about: string | null;
  company: string | null;
  pillars: string[];
  angles: Array<{ angle: string; topic: string | null }>;
  performance: string[];
  kept: string[];
  dropped: string[];
  field: Array<{ text: string; why: string | null }>;
  /** The person's posts with text; the angles' count when not given. */
  postCount?: number;
  /** A LinkedIn company page, which writes as the company. */
  page?: boolean;
}

// Below this many posts, the person's profile carries the topics.
export const THIN_HISTORY_POSTS = COPY_MIN_POSTS;

export function topicsPrompt(i: TopicsInput): string {
  const who = nameOf(i.name);
  const line = (label: string, v: string | null) => (str(v, 600) ? `${label}: ${str(v, 600)}` : "");
  const posts = i.postCount ?? i.angles.length;
  const thin = posts < THIN_HISTORY_POSTS;
  return [
    i.page
      ? `Suggest the thought leadership topics ${who} should write about on ${who}'s LinkedIn company page, as the company: subjects in its field where it can lead the conversation, from what it already posts about and the work it does, that its audience cares about. Each topic is a view the company can lead on, never a topic about the company's own services, pages or products.`
      : `Suggest the thought leadership topics ${who} should write about on LinkedIn, as themselves: subjects ${who} already talks about or can speak on from their own role and experience, that their audience cares about. The topics are ${who}'s, never a topic about the company's services, pages or products.`,
    [line("Name", i.name), line("Headline", i.headline), line("Role", i.role), line("Expertise", i.expertise), line("About", i.about), line("Company", i.company)].filter(Boolean).join("\n") || "No profile was typed in.",
    i.angles.length
      ? `What ${who}'s own posts said (angle, then topic). These come first:\n${i.angles.map((a) => `- ${str(a.angle, 300)}${a.topic ? ` (${str(a.topic, 80)})` : ""}`).join("\n")}`
      : `${who} has no past posts to learn from.`,
    thin
      ? `${who} has only ${posts} post${posts === 1 ? "" : "s"}: take the topics from their headline, role, expertise and about first, and from what those posts say.`
      : "",
    i.performance.length ? `What performs in ${who}'s posts:\n${i.performance.map((s) => `- ${s}`).join("\n")}` : "",
    i.pillars.length
      ? `The company's content pillars, as context only: use a pillar only where it overlaps with what ${who} talks about or does:\n${i.pillars.map((p) => `- ${str(p, 200)}`).join("\n")}`
      : "",
    i.field.length
      ? `What people in this field are discussing on LinkedIn now:\n${i.field.map((f) => `- "${str(f.text, 400)}"${f.why ? ` (${str(f.why, 200)})` : ""}`).join("\n")}`
      : "",
    i.kept.length ? `Already chosen, keep out of your list: ${i.kept.map((t) => `"${str(t, 80)}"`).join(", ")}.` : "",
    i.dropped.length ? `Never suggest these, or anything that means the same: ${i.dropped.map((t) => `"${str(t, 80)}"`).join(", ")}.` : "",
    `Give 4 to ${MAX_TOPICS} topics, each two to five words, with one line on why it suits ${who}.`,
    'Reply with JSON only: {"topics":[{"name":"...","why":"..."}]}',
  ].filter(Boolean).join("\n\n");
}

export function parseTopics(text: string): Array<{ name: string; why: string }> {
  const data = jsonObject(text);
  const out: Array<{ name: string; why: string }> = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(data?.topics) ? (data!.topics as Array<Record<string, unknown>>) : []) {
    const name = str(t?.name, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, why: str(t?.why, 240) });
    if (out.length >= MAX_TOPICS) break;
  }
  return out;
}

export type TopicState = "learned" | "pinned" | "added" | "dropped";
export interface Topic { name: string; state: TopicState; why?: string }

const asTopics = (v: unknown): Topic[] =>
  (Array.isArray(v) ? v : []).flatMap((t): Topic[] => {
    const name = str((t as Topic | null)?.name, 80);
    const state = (t as Topic | null)?.state;
    return name && (state === "learned" || state === "pinned" || state === "added" || state === "dropped") ? [{ ...(t as Topic), name }] : [];
  });

export function mergeTopics(current: unknown, learned: Array<{ name: string; why?: string }>): Topic[] {
  const now = asTopics(current);
  const chosen = now.filter((t) => t.state === "pinned" || t.state === "added");
  const dropped = now.filter((t) => t.state === "dropped");
  const taken = new Set([...chosen, ...dropped].map((t) => t.name.toLowerCase()));
  const fresh: Topic[] = [];
  for (const t of learned) {
    const key = str(t.name, 80).toLowerCase();
    if (!key || taken.has(key) || chosen.length + fresh.length >= MAX_TOPICS) continue;
    taken.add(key);
    fresh.push({ name: str(t.name, 80), state: "learned", ...(t.why ? { why: t.why } : {}) });
  }
  return [...chosen, ...fresh, ...dropped];
}

export function topicChoices(current: unknown): { kept: string[]; dropped: string[] } {
  const now = asTopics(current);
  return { kept: now.filter((t) => t.state === "pinned" || t.state === "added").map((t) => t.name), dropped: now.filter((t) => t.state === "dropped").map((t) => t.name) };
}

const STYLE_FIELDS = ["composition_patterns", "typography_treatment", "imagery_style", "color_usage", "surface_and_texture", "mood_and_voice_visual", "anti_patterns"] as const;

const PHOTO_FIELDS = ["summary", "setting", "light_and_colour", "framing", "finish"] as const;
export type LookKind = "graphic" | "photo" | "template";

// 6 Dec 2026, owner: images "fully off-brand for that person". Photos were left out entirely (people who post photos got no
// look), and one reshared meme became Neria Baruch's whole look. Each image is now one of three kinds, templates count for
// nothing, and the person's photos get a style of their own for an AI photo.
export function lookPrompt(name: string | null, count: number): string {
  const who = nameOf(name);
  return [
    `Below are ${count} images from ${who}'s LinkedIn posts, numbered 1 to ${count}.`,
    "Mark each image as one of three kinds:",
    `- graphic: a designed image ${who} made, such as text on a background, a chart, a diagram, an illustration or a quote card;`,
    `- photo: a photograph ${who} took or had taken, of people, a place, an event or a product, even with a caption on it;`,
    `- template: something ${who} did not design or shoot: a meme or a meme format, a stock image, a screenshot of someone else's post, article or tweet, or another company's ad or banner.`,
    "Then describe the graphics' style only, so a designer can make new graphics that look like them. Leave the photos and templates out of it. Never describe people, faces or events, and never describe a logo.",
    "- composition_patterns: layout and composition; name each different layout they use, not only the most common one",
    "- typography_treatment: type, sizes, weights and how text sits",
    "- imagery_style: the medium and finish (for example flat illustration, 3D render, photographic still-life), lighting, shapes and icon style. Say how the images are made, never which objects, scenes or props appear in them, so a designer can make new subjects in the same way",
    "- color_usage: colours and how they are used",
    "- surface_and_texture: backgrounds, gradients, texture",
    "- mood_and_voice_visual: the overall feel",
    "- anti_patterns: what these graphics never do",
    `Then describe the photos' style as photo_style, so a photographer could take a new photo that sits among them. Say how they are taken, never who is in them: never describe people, faces, clothing or events.`,
    "- summary: 4 to 10 plain words a colleague would recognise, such as \"warm natural-light shots of building sites\"",
    "- setting: the kinds of places and surroundings",
    "- light_and_colour: the light and the colour grade",
    "- framing: distance, angle and depth of field",
    "- finish: grain, sharpness, editing",
    'Reply with JSON only: {"images":[{"n":1,"kind":"graphic"}],"style":{"composition_patterns":"...","typography_treatment":"...","imagery_style":"...","color_usage":"...","surface_and_texture":"...","mood_and_voice_visual":"...","anti_patterns":"..."},"photo_style":{"summary":"...","setting":"...","light_and_colour":"...","framing":"...","finish":"..."}}',
    "With no graphics, give an empty style: {}. With no photos, give an empty photo_style: {}.",
  ].join("\n\n");
}

export interface ParsedLook {
  graphics: number[];
  photos: number[];
  templates: number[];
  style: DesignStyleSynthesis;
  photoStyle: Record<string, string> | null;
}

export function parseLook(text: string, count: number): ParsedLook | null {
  const data = jsonObject(text);
  if (!data || !Array.isArray(data.images)) return null;
  const kinds = new Map<number, LookKind>();
  for (const r of data.images as Array<Record<string, unknown>>) {
    const n = Number(r?.n);
    const kind = String(r?.kind).toLowerCase();
    if (Number.isInteger(n) && n >= 1 && n <= count && !kinds.has(n) && (kind === "graphic" || kind === "photo" || kind === "template")) kinds.set(n, kind);
  }
  const of = (k: LookKind) => [...kinds].filter(([, v]) => v === k).map(([n]) => n).sort((a, b) => a - b);
  const raw = (data.style && typeof data.style === "object" ? data.style : {}) as Record<string, unknown>;
  const style: DesignStyleSynthesis = {};
  for (const k of STYLE_FIELDS) {
    const v = str(raw[k], 1200);
    if (v) style[k] = v;
  }
  const rawPhoto = (data.photo_style && typeof data.photo_style === "object" ? data.photo_style : {}) as Record<string, unknown>;
  const photo: Record<string, string> = {};
  for (const k of PHOTO_FIELDS) {
    const v = str(rawPhoto[k], k === "summary" ? 120 : 600);
    if (v) photo[k] = v;
  }
  return { graphics: of("graphic"), photos: of("photo"), templates: of("template"), style, photoStyle: photo.summary ? photo : null };
}

export interface Signal { id: string; kind: string; payload: Record<string, unknown> | null; at: string }

const text = (v: unknown, n = 3000) => (typeof v === "string" ? v.trim().slice(0, n) : "");

function memorySignal(s: Signal): MemorySignal | string | null {
  const p = s.payload ?? {};
  if (s.kind === "edit" && text(p.before) && text(p.after)) return { kind: "copy_edit", before: text(p.before), after: text(p.after), platform: PLATFORM };
  if (s.kind === "note" && text(p.note)) {
    return text(p.before) || text(p.after)
      ? { kind: "rewrite_note", note: text(p.note, 2000), before: text(p.before), after: text(p.after), platform: PLATFORM }
      : { kind: "revise_note", note: text(p.note, 2000) };
  }
  if ((s.kind === "pin" || s.kind === "drop") && text(p.topic, 120)) {
    return s.kind === "pin"
      ? `They pinned the topic "${text(p.topic, 120)}": they want to keep writing about it.`
      : `They dropped the topic "${text(p.topic, 120)}": they want no more posts about it.`;
  }
  return null;
}

export const DECIDE = "Decide what this tells us";

// mergePrompt's closing part; the frame is cut there, so a missing marker is an error.
export function decideAt(parts: string[]): number {
  const at = parts.findIndex((x) => x.startsWith(DECIDE));
  if (at < 2) throw new Error(`The shared merge prompt changed: "${DECIDE}" is missing or moved.`);
  return at;
}

function happened(prompt: string): string[] {
  const parts = prompt.split("\n\n");
  const decide = decideAt(parts);
  return decide > 2 ? parts.slice(2, decide) : [];
}

export function prefPrompt(name: string | null, current: Preference[], signals: Signal[]): string | null {
  const who = nameOf(name);
  const sections: string[] = [];
  let frame: string[] | null = null;
  for (const s of [...signals].sort((a, b) => a.at.localeCompare(b.at))) {
    const m = memorySignal(s);
    if (!m) continue;
    if (typeof m === "string") {
      sections.push(`${sections.length + 1}. ${m}`);
      continue;
    }
    const prompt = mergePrompt(who, current, m);
    frame ??= prompt.split("\n\n");
    sections.push(`${sections.length + 1}. ${happened(prompt).join("\n\n")}`);
  }
  if (!sections.length) return null;
  frame ??= mergePrompt(who, current, { kind: "revise_note", note: "" }).split("\n\n");
  const decide = decideAt(frame);
  return [
    ...frame.slice(0, 2),
    `${who} and the team did ${sections.length === 1 ? "this" : `these ${sections.length} things`} on ${who}'s LinkedIn posts, oldest first. Take them together.`,
    ...sections,
    ...frame.slice(decide),
  ].join("\n\n");
}

export function readableOps(text: string): boolean {
  const data = jsonObject(text);
  return !!data && Array.isArray(data.ops);
}
