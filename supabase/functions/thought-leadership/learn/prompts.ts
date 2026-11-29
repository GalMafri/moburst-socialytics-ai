// supabase/functions/thought-leadership/learn/prompts.ts
//
// The instructions the learning and preferences jobs send, and how their
// replies are read (spec 8.3 and 8.8). Pure: no network, no database. The
// voice reuses the client voice's prompt and parsers (_shared/voice/voice.ts)
// with the person's posts as one platform, "LinkedIn"; the preferences reuse
// its merge prompt and parser, one signal section per waiting signal.

import {
  COPY_MIN_POSTS, mergePrompt, type MemorySignal, parseOverallVoice, parseVoiceProfile, type PlatformVoice, type Preference, voiceProfilePrompt, voiceSample,
  type VoicePost,
} from "../../_shared/voice/voice.ts";
import type { DesignStyleSynthesis } from "../../_shared/design-prompts/flattenSynthesis.ts";

export const PLATFORM = "LinkedIn";
export const MAX_TOPICS = 8;

function jsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

const str = (x: unknown, n: number) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, n) : "");
const nameOf = (name: string | null | undefined) => str(name, 120) || "this person";

// ── Voice ───────────────────────────────────────────────────────────────────

export interface LearnPost { id: string; publishedAt: string; text: string; format: string; url: string | null }

/** The posts the voice is learned from: voiceSample's rule (20 characters or more, the newest 25). */
export function voicePosts(posts: LearnPost[]): VoicePost[] {
  return voiceSample(posts.map((p) => ({ platform: PLATFORM, text: p.text, publishedAt: p.publishedAt, format: p.format, link: p.url })))[PLATFORM] ?? [];
}

/** The voice instruction, or null when the person has fewer than COPY_MIN_POSTS usable posts (no call: the draft falls back). */
export function voicePrompt(name: string | null, sample: VoicePost[]): string | null {
  if (sample.length < COPY_MIN_POSTS) return null;
  const who = nameOf(name);
  return [
    voiceProfilePrompt(who, { [PLATFORM]: sample.map(({ text, date, format }) => ({ text, date, format })) }, [PLATFORM]),
    `These are ${who}'s own posts, written in the first person: describe how ${who} writes, never a company voice.`,
  ].join("\n\n");
}

/** The person's voice from the reply: their LinkedIn voice and the overall one, or null when neither can be read. */
export function parseVoice(text: string): { linkedin: PlatformVoice | null; overall: PlatformVoice | null } | null {
  const linkedin = parseVoiceProfile(text, [PLATFORM])[PLATFORM] ?? null;
  const overall = parseOverallVoice(text);
  return linkedin || overall ? { linkedin, overall } : null;
}

// ── Angles of past posts ────────────────────────────────────────────────────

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

/** Each known post's angle and topic; a post the reply skips or names wrongly is left out. */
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

// ── Topics ──────────────────────────────────────────────────────────────────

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
  /** Topics people pinned or added: kept whatever the reply says. */
  kept: string[];
  /** Topics people dropped: never suggested again. */
  dropped: string[];
  /** What people in the field are discussing on LinkedIn, from the posts Trends already stored. */
  field: Array<{ text: string; why: string | null }>;
}

export function topicsPrompt(i: TopicsInput): string {
  const who = nameOf(i.name);
  const line = (label: string, v: string | null) => (str(v, 600) ? `${label}: ${str(v, 600)}` : "");
  return [
    `Suggest the thought leadership topics ${who} should write about on LinkedIn: subjects they can speak on with authority, that their audience cares about, and that fit their company's content.`,
    [line("Name", i.name), line("Headline", i.headline), line("Role", i.role), line("Expertise", i.expertise), line("About", i.about), line("Company", i.company)].filter(Boolean).join("\n") || "No profile was typed in.",
    i.pillars.length ? `The company's content pillars:\n${i.pillars.map((p) => `- ${str(p, 200)}`).join("\n")}` : "The company has no content pillars on file.",
    i.angles.length
      ? `What ${who}'s past posts said (angle, then topic):\n${i.angles.map((a) => `- ${str(a.angle, 300)}${a.topic ? ` (${str(a.topic, 80)})` : ""}`).join("\n")}`
      : `${who} has no past posts to learn from.`,
    i.performance.length ? `What performs in ${who}'s posts:\n${i.performance.map((s) => `- ${s}`).join("\n")}` : "",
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

/**
 * The person's topics after a learning: what people pinned, added or dropped
 * stays as it is; the learned ones are replaced by the new ones, never one
 * that was dropped or is already pinned or added, up to MAX_TOPICS chosen in
 * all.
 */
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

/** The pinned or added topic names, and the dropped ones, of a stored list. */
export function topicChoices(current: unknown): { kept: string[]; dropped: string[] } {
  const now = asTopics(current);
  return { kept: now.filter((t) => t.state === "pinned" || t.state === "added").map((t) => t.name), dropped: now.filter((t) => t.state === "dropped").map((t) => t.name) };
}

// ── Graphic style ───────────────────────────────────────────────────────────

const STYLE_FIELDS = ["composition_patterns", "typography_treatment", "imagery_style", "color_usage", "surface_and_texture", "mood_and_voice_visual", "anti_patterns"] as const;

export function lookPrompt(name: string | null, count: number): string {
  const who = nameOf(name);
  return [
    `Below are ${count} images from ${who}'s LinkedIn posts, numbered 1 to ${count}.`,
    "Mark each image as a graphic or a photo:",
    "- graphic: a designed image, such as text on a background, a chart, a diagram, an illustration or a quote card;",
    "- photo: a photograph of people, a place, an event or a product, even with a caption on it.",
    "Then describe the graphics' style only, so a designer can make new graphics that look like them. Leave the photos out of the description. Never describe people, faces or events, and never describe a logo.",
    "- composition_patterns: layout and composition",
    "- typography_treatment: type, sizes, weights and how text sits",
    "- imagery_style: illustration or chart style, icons, shapes",
    "- color_usage: colours and how they are used",
    "- surface_and_texture: backgrounds, gradients, texture",
    "- mood_and_voice_visual: the overall feel",
    "- anti_patterns: what these graphics never do",
    'Reply with JSON only: {"images":[{"n":1,"kind":"graphic"}],"style":{"composition_patterns":"...","typography_treatment":"...","imagery_style":"...","color_usage":"...","surface_and_texture":"...","mood_and_voice_visual":"...","anti_patterns":"..."}}',
    "With no graphics, give an empty style: {}.",
  ].join("\n\n");
}

/** Which images (1-based) are graphics, and the graphics' style; null when the reply cannot be read. Anything not marked graphic is a photo. */
export function parseLook(text: string, count: number): { graphics: number[]; style: DesignStyleSynthesis } | null {
  const data = jsonObject(text);
  if (!data || !Array.isArray(data.images)) return null;
  const graphics = new Set<number>();
  for (const r of data.images as Array<Record<string, unknown>>) {
    const n = Number(r?.n);
    if (Number.isInteger(n) && n >= 1 && n <= count && String(r?.kind).toLowerCase() === "graphic") graphics.add(n);
  }
  const raw = (data.style && typeof data.style === "object" ? data.style : {}) as Record<string, unknown>;
  const style: DesignStyleSynthesis = {};
  for (const k of STYLE_FIELDS) {
    const v = str(raw[k], 1200);
    if (v) style[k] = v;
  }
  return { graphics: [...graphics].sort((a, b) => a - b), style };
}

// ── Preferences ─────────────────────────────────────────────────────────────

export interface Signal { id: string; kind: string; payload: Record<string, unknown> | null; at: string }

const text = (v: unknown, n = 3000) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** A signal as the shared memory reads it; pins and drops are said in words (the memory has no kind for them). */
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

const DECIDE = "Decide what this tells us";

/** The paragraphs of a merge prompt that say what happened (between the current list and the decision). */
function happened(prompt: string): string[] {
  const parts = prompt.split("\n\n");
  const decide = parts.findIndex((x) => x.startsWith(DECIDE));
  return decide > 2 ? parts.slice(2, decide) : [];
}

/**
 * One instruction for every waiting signal, oldest first, built from the
 * shared merge prompt: its frame (the current list, the decision rules and
 * the reply shape) once, and each signal's section in turn. Null when no
 * signal says anything.
 */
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
  const decide = frame.findIndex((x) => x.startsWith(DECIDE));
  return [
    ...frame.slice(0, 2),
    `${who} and the team did ${sections.length === 1 ? "this" : `these ${sections.length} things`} on ${who}'s LinkedIn posts, oldest first. Take them together.`,
    ...sections,
    ...frame.slice(decide),
  ].join("\n\n");
}

/** Whether a merge reply can be read at all (an answer with no operations is still an answer). */
export function readableOps(text: string): boolean {
  const data = jsonObject(text);
  return !!data && Array.isArray(data.ops);
}
