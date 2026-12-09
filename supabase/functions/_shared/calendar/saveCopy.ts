// supabase/functions/_shared/calendar/saveCopy.ts
//
// Saving a calendar post's copy: the one path for the calendar's Save and
// Regenerate (calendar-posts save_copy and undo_note, moved here from
// calendar-posts/copy.ts) and for copy a person approves in Claude (the
// connector's socialytics_post_copy_save; docs/superpowers/specs/2026-11-03-
// claude-sync-design.md). A save writes a revision row (post_iterations,
// without media), puts the copy on the calendar post and marks it worked on
// (touched_at), so the week's revisions keep it.
//
// What the client's preference memory learns (notes on regenerate, Lital 3
// Nov 2026; docs/superpowers/specs/2026-11-03-post-notes-stories-design.md):
// a person's edit teaches it in the background; a regeneration teaches only
// through the note someone left on it, and the answer says what it learned,
// so the post can show it with Undo (undo_note takes it back). A learning
// step that does not finish answers nothing learned; the copy is saved.
// A Satellite site learns nothing while Satellite spending is off
// (CopyMemory.held): learning is a model call.
//
// A save from Claude carries the updated_at Claude read. When the post
// changed since, it is refused with the copy as it is now, so Claude can
// show it and ask again; the post is written only while it still has the
// updated_at that was checked. Copy equal to what is stored changes nothing.
// Free of Deno and network imports: the callers hand in the database and the
// memory, so every path runs against a fake database in tests.

import type { LearnedChange, MemorySignal } from "../voice/voice.ts";
import { cleanNote } from "../notes/regenerateNote.ts";
import { isStoryPost } from "../design/story.ts";
import { satelliteSpendOff } from "../satellite/spend.ts";

export type CopySource = "calendar" | "regeneration" | "claude";

/** A calendar post's copy as it is now. */
export interface CopyPost {
  copy: string;
  hashtags: string[] | null;
  cta: string | null;
  platform: string | null;
  format?: string | null;
  /** When someone last worked on it; read so a revision that fails to save can put it back. */
  touched_at?: string | null;
  /** Its "Visual:" line; read so a revision that fails to save can put it back. */
  visual_direction?: string | null;
  /** The planner's explanation of the post (the panel's "Idea:"); read so a revision that fails to save can put it back. */
  rationale?: string | null;
  updated_at: string;
}

/** A revision row (post_iterations) for a copy save. */
export interface IterationRow {
  client_id: string;
  report_id: string | null;
  calendar_post_key: string;
  version: number;
  platform: string | null;
  post_copy: string;
  hashtags: string[] | null;
  cta: string | null;
  concept: string | null;
  visual_direction: string | null;
  format: string | null;
  source: CopySource;
  created_by: string;
}

/** What a copy save reads and writes, through the service role. */
export interface CopyWrites {
  post(clientId: string, key: string): Promise<CopyPost | null>;
  /** The highest version among the post's revisions; 0 with none. */
  lastVersion(clientId: string, key: string): Promise<number>;
  insertIteration(row: IterationRow): Promise<void>;
  /** Writes the fields; with unchangedSince, only while updated_at is still that. The new updated_at, or null when no row was written. */
  updatePost(clientId: string, key: string, fields: Record<string, unknown>, unchangedSince?: string): Promise<string | null>;
}

/** The client's preference memory, as a copy save teaches it (_shared/voice learnFromSignal). */
export interface CopyMemory {
  learn(signal: MemorySignal): Promise<{ changes: LearnedChange[] }>;
  /** Work that goes on after the answer is sent. */
  background(work: Promise<unknown>, label: string): void;
  /**
   * True while the client's learning may not spend: a Satellite site while Satellite spending is off (learning is a
   * model call; spec 2026-12-09-satellite-publisher-design.md, section 7). The copy is saved all the same. Asked only
   * when there is something to learn; a memory without it always learns.
   */
  held?(): Promise<boolean>;
}

/** Whether the memory's learning waits this time (CopyMemory.held). */
const learningHeld = async (memory: CopyMemory) => !!memory.held && await memory.held();

export interface SaveCopy {
  clientId: string;
  key: string;
  copy: unknown;
  hashtags?: unknown;
  cta?: unknown;
  reportId?: unknown;
  version?: unknown;
  platform?: unknown;
  concept?: unknown;
  visualDirection?: unknown;
  format?: unknown;
  source: CopySource;
  userId: string;
  now: Date;
  /** From Claude: the post's updated_at as Claude read it. */
  basedOn?: unknown;
  /** A regeneration: the note someone left on it. */
  note?: unknown;
  /** A regeneration of a report's own post, which has no calendar row: the copy the screen rewrote. */
  previousCopy?: unknown;
}

export type SaveCopyResult =
  | { ok: true; changed: boolean; updatedAt: string | null; learned?: { changes: LearnedChange[] } }
  | { ok: false; status: 400 | 404 | 409; error: string; current?: CopyPost };

export const COPY_MAX = 10_000;
export const HASHTAGS_MAX = 30;
export const CTA_MAX = 300;
/** The longest "Visual:" line a save writes on the post. */
export const VISUAL_MAX = 1_000;
/** A calendar row's key starts with this; a report's own post has a key of another shape and no calendar row. */
export const CALENDAR_KEY_PREFIX = "post:";

/** A timestamp as one comparable value, to the microsecond; null when it is not one. */
function instant(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(String(v ?? "").trim());
  if (!m) return null;
  const z = m[4];
  const zone = !z || z.toUpperCase() === "Z" ? "Z" : z.length === 3 ? `${z}:00` : z.includes(":") ? z : `${z.slice(0, 3)}:${z.slice(3)}`;
  const ms = Date.parse(`${m[1]}T${m[2]}${zone}`);
  if (!Number.isFinite(ms)) return null;
  return `${ms}.${(m[3] ?? "").padEnd(6, "0").slice(0, 6)}`;
}

/** True when two timestamps name the same instant, however their zone is written. */
export function sameInstant(a: unknown, b: unknown): boolean {
  const x = instant(a);
  return x !== null && x === instant(b);
}

/**
 * The revision is written after the post. When it cannot be, the post goes
 * back to the copy it had, so a save that answers an error has changed nothing
 * a reader can see; the error is the one the revision raised.
 */
async function writeRevision(w: CopyWrites, clientId: string, key: string, row: IterationRow, before: CopyPost | null): Promise<void> {
  try {
    await w.insertIteration(row);
  } catch (e) {
    if (before) {
      try {
        await w.updatePost(clientId, key, { copy: before.copy, hashtags: before.hashtags, cta: before.cta, ..."touched_at" in before ? { touched_at: before.touched_at ?? null } : {}, ..."visual_direction" in before ? { visual_direction: before.visual_direction ?? null } : {}, ..."rationale" in before ? { rationale: before.rationale ?? null } : {} });
      } catch (back) {
        console.warn("[saveCopy] could not put the copy back after a failed revision:", back instanceof Error ? back.message : back);
      }
    }
    throw e;
  }
}

const sameList = (a: string[] | null, b: string[] | null) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

export async function saveCopy(w: CopyWrites, a: SaveCopy, memory?: CopyMemory): Promise<SaveCopyResult> {
  const copy = String(a.copy ?? "").trim();
  // The three limits hold for every source.
  if (copy.length > COPY_MAX) return { ok: false, status: 400, error: `Copy holds at most ${COPY_MAX.toLocaleString("en-US")} characters.` };
  if (a.source !== "claude") {
    // The calendar's Save and Regenerate, exactly as calendar-posts wrote them.
    if (!a.clientId || !a.key || !copy) return { ok: false, status: 400, error: "client_id, calendar_post_key and post_copy are required." };
    const regeneration = a.source === "regeneration";
    const listed = Array.isArray(a.hashtags) ? a.hashtags.map(String) : null;
    if (listed && listed.length > HASHTAGS_MAX) return { ok: false, status: 400, error: `hashtags must be a list of at most ${HASHTAGS_MAX} hashtags.` };
    if (a.cta && String(a.cta).length > CTA_MAX) return { ok: false, status: 400, error: `The call to action holds at most ${CTA_MAX} characters.` };
    const hashtags = listed;
    const before = await w.post(a.clientId, a.key);
    const previous = String(before?.copy || "").trim();
    const platform = before?.platform ?? ((a.platform as string) || null);
    const format = before?.format ?? ((a.format as string) || null);
    // The calendar post holds the current copy too, for every view that reads it directly. It is written
    // first: a post the calendar does not have (a post: key) is answered 404 before any revision exists.
    // The post's "Visual:" line is written too when the save carries one: the calendar and a design read it from the post,
    // and a regenerated post kept its old one (Social AI sync, 18 Nov 2026). A save without one leaves it as it is.
    const visual = typeof a.visualDirection === "string" ? a.visualDirection.trim().slice(0, VISUAL_MAX) : "";
    // A regeneration clears the planner's explanation of the post: it described the copy and picture that were replaced
    // (end-to-end test, 26 Nov 2026: the panel's "Idea:" still described the old picture after Regenerate visual).
    const updatedAt = await w.updatePost(a.clientId, a.key, { copy, touched_at: a.now.toISOString(), ...(hashtags ? { hashtags } : {}), ...(a.cta ? { cta: String(a.cta) } : {}), ...(visual ? { visual_direction: visual } : {}), ...(regeneration && before?.rationale ? { rationale: null } : {}) });
    if (!updatedAt && a.key.startsWith(CALENDAR_KEY_PREFIX)) return { ok: false, status: 404, error: "No post with that key in this client's calendar." };
    await writeRevision(w, a.clientId, a.key, {
      client_id: a.clientId, report_id: (a.reportId as string) || null, calendar_post_key: a.key,
      version: Number(a.version) || 1, platform: (a.platform as string) || null, post_copy: copy,
      hashtags, cta: (a.cta as string) || null, concept: (a.concept as string) || null, visual_direction: (a.visualDirection as string) || null,
      format: (a.format as string) || null, source: regeneration ? "regeneration" : "calendar", created_by: a.userId,
    }, updatedAt ? before : null);
    const saved: SaveCopyResult = { ok: true, changed: true, updatedAt };
    if (!memory) return saved;
    if (!regeneration) {
      // A person's edit says how they want copy written.
      if (previous && previous !== copy && !(await learningHeld(memory))) memory.background(memory.learn({ kind: "copy_edit", before: previous, after: copy, platform }), "memory");
      return saved;
    }
    // A regeneration teaches only through its note.
    const note = cleanNote(a.note);
    if (!note) return saved;
    try {
      if (await learningHeld(memory)) return saved;
      const story = isStoryPost({ format, platform });
      // A report's own post has no calendar row: the screen sends the copy it rewrote.
      const rewritten = previous || String(a.previousCopy || "").trim();
      const { changes } = await memory.learn({ kind: "rewrite_note", note, before: rewritten, after: copy, platform, story });
      return { ...saved, learned: { changes } };
    } catch (e) {
      console.warn("[calendar-posts] rewrite note not learned:", e instanceof Error ? e.message : e);
      return saved;
    }
  }

  if (!copy) return { ok: false, status: 400, error: "The copy is empty." };
  let hashtags: string[] | null = null;
  if (a.hashtags !== undefined && a.hashtags !== null) {
    if (!Array.isArray(a.hashtags) || a.hashtags.length > HASHTAGS_MAX || a.hashtags.some((h) => typeof h !== "string")) return { ok: false, status: 400, error: `hashtags must be a list of at most ${HASHTAGS_MAX} hashtags.` };
    hashtags = (a.hashtags as string[]).map((h) => h.trim()).filter(Boolean);
  }
  const cta = a.cta === undefined || a.cta === null ? null : String(a.cta).trim();
  if (cta && cta.length > CTA_MAX) return { ok: false, status: 400, error: `The call to action holds at most ${CTA_MAX} characters.` };
  if (!instant(a.basedOn)) return { ok: false, status: 400, error: "Give based_on as the updated_at you read for this post." };

  const post = await w.post(a.clientId, a.key);
  if (!post) return { ok: false, status: 404, error: "No post with that key in this client's calendar." };
  const unchanged = String(post.copy ?? "").trim() === copy && (hashtags === null || sameList(hashtags, post.hashtags)) && (!cta || cta === (post.cta ?? ""));
  if (unchanged) return { ok: true, changed: false, updatedAt: post.updated_at };
  const stale = async (now?: CopyPost | null): Promise<SaveCopyResult> => {
    const current = now === undefined ? await w.post(a.clientId, a.key) : now;
    return current
      ? { ok: false, status: 409, error: "This post changed in Socialytics after you read it.", current }
      : { ok: false, status: 404, error: "No post with that key in this client's calendar." };
  };
  if (!sameInstant(a.basedOn, post.updated_at)) return stale(post);

  const fields = { copy, touched_at: a.now.toISOString(), ...(hashtags ? { hashtags } : {}), ...(cta ? { cta } : {}) };
  const updatedAt = await w.updatePost(a.clientId, a.key, fields, post.updated_at);
  if (!updatedAt) return stale();
  await writeRevision(w, a.clientId, a.key, {
    client_id: a.clientId, report_id: null, calendar_post_key: a.key, version: (await w.lastVersion(a.clientId, a.key)) + 1,
    platform: post.platform, post_copy: copy, hashtags: hashtags ?? post.hashtags, cta: cta || post.cta, concept: null, visual_direction: null, format: null,
    source: "claude", created_by: a.userId,
  }, post);
  // The approved copy teaches the memory as a person's edit in the app does.
  const previous = String(post.copy ?? "").trim();
  if (memory && previous && previous !== copy && !(await learningHeld(memory))) memory.background(memory.learn({ kind: "copy_edit", before: previous, after: copy, platform: post.platform }), "memory");
  return { ok: true, changed: true, updatedAt };
}

// deno-lint-ignore no-explicit-any
type Db = any;

/** CopyWrites over a service-role client. */
export function copyWrites(db: Db): CopyWrites {
  return {
    async post(clientId, key) {
      const { data } = await db.from("calendar_posts").select("copy, hashtags, cta, platform, format, touched_at, visual_direction, rationale, updated_at").eq("client_id", clientId).eq("post_key", key).maybeSingle();
      return (data as CopyPost | null) ?? null;
    },
    async lastVersion(clientId, key) {
      const { data } = await db.from("post_iterations").select("version").eq("client_id", clientId).eq("calendar_post_key", key).order("version", { ascending: false }).limit(1);
      return Number((data as Array<{ version: number }> | null)?.[0]?.version) || 0;
    },
    async insertIteration(row) {
      const { error } = await db.from("post_iterations").insert(row);
      if (!error) return;
      if (error.code !== "23505") throw new Error(`Could not save the copy: ${error.message}`);
      // A copy revision already sits at this version (a unique index keeps one per version). The same copy
      // sent again is already saved; another copy goes after the latest revision.
      const { data: same } = await db.from("post_iterations").select("post_copy").eq("client_id", row.client_id).eq("calendar_post_key", row.calendar_post_key)
        .eq("version", row.version).is("media_urls", null).limit(1);
      if (String((same as Array<{ post_copy: string }> | null)?.[0]?.post_copy ?? "") === row.post_copy) return;
      const { data: last } = await db.from("post_iterations").select("version").eq("client_id", row.client_id).eq("calendar_post_key", row.calendar_post_key).order("version", { ascending: false }).limit(1);
      const next = (Number((last as Array<{ version: number }> | null)?.[0]?.version) || 0) + 1;
      const { error: again } = await db.from("post_iterations").insert({ ...row, version: next });
      if (again) throw new Error(`Could not save the copy: ${again.message}`);
    },
    async updatePost(clientId, key, fields, unchangedSince) {
      let q = db.from("calendar_posts").update(fields).eq("client_id", clientId).eq("post_key", key);
      if (unchangedSince) q = q.eq("updated_at", unchangedSince);
      const { data, error } = await q.select("updated_at");
      if (error) throw new Error(`Could not save the copy: ${error.message}`);
      return (data as Array<{ updated_at: string }> | null)?.[0]?.updated_at ?? null;
    },
  };
}

// ── The calendar's actions (calendar-posts save_copy and undo_note) ──────────

/** What the calendar's copy actions need from calendar-posts. */
export interface CopyDeps {
  db: Db;
  /** Someone who can work on the client's posts: their user id. Throws AuthzError otherwise. */
  requireMember(clientId: string): Promise<string>;
  /** The preference memory learning from one signal (voice/load.ts learnFromSignal). */
  learn(clientId: string, signal: MemorySignal): Promise<{ ops: number; changes: LearnedChange[] }>;
  /** A note's learning taken back (voice/load.ts undoLearning). */
  undo(clientId: string, changes: LearnedChange[]): Promise<number>;
  /** Work that goes on after the answer is sent. */
  background(work: Promise<unknown>, label: string): void;
}

export interface Answer { status?: number; body: Record<string, unknown> }

// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;

/**
 * save_copy {client_id, calendar_post_key, post_copy, source?, note?, previous_copy?, ...}:
 * a member of the client or staff saves copy. Clients cannot write these
 * tables (staff-only RLS), so the save runs through the service role after
 * the membership check.
 */
export async function saveCopyAction(d: CopyDeps, body: Body): Promise<Answer> {
  const clientId = String(body.client_id || "");
  const key = String(body.calendar_post_key || "");
  const copy = String(body.post_copy || "").trim();
  if (!clientId || !key || !copy) return { status: 400, body: { error: "client_id, calendar_post_key and post_copy are required." } };
  const userId = await d.requireMember(clientId);
  const r = await saveCopy(copyWrites(d.db), {
    clientId, key, copy, hashtags: body.hashtags, cta: body.cta, reportId: body.report_id, version: body.version, platform: body.platform,
    concept: body.concept, visualDirection: body.visual_direction, format: body.format, source: body.source === "regeneration" ? "regeneration" : "calendar",
    userId, now: new Date(), note: body.note, previousCopy: body.previous_copy,
  }, { learn: (signal) => d.learn(clientId, signal), background: d.background, held: () => satelliteSpendOff(d.db, clientId) });
  if (!r.ok) return { status: r.status, body: { error: r.error } };
  return { body: r.learned ? { ok: true, learned: r.learned } : { ok: true } };
}

/** The changes a client sent back for Undo, as far as they can be taken back: additions and replacements, at most three. */
export function undoable(raw: unknown): LearnedChange[] {
  const out: LearnedChange[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    if (out.length >= 3) break;
    if (!c || typeof c !== "object" || typeof c.id !== "string" || !c.id) continue;
    const description = String(c.description ?? "");
    const platform = typeof c.platform === "string" ? c.platform : null;
    if (c.op === "add") out.push({ op: "add", id: c.id, description, platform });
    else if (c.op === "replace" && typeof c.replaced?.id === "string" && c.replaced.id) {
      out.push({ op: "replace", id: c.id, description, platform, added: c.added === true, replaced: { id: c.replaced.id, description: String(c.replaced.description ?? "") } });
    }
  }
  return out;
}

/** undo_note {client_id, changes}: takes back what a note taught (voice/load.ts undoLearning). */
export async function undoNote(d: CopyDeps, body: Body): Promise<Answer> {
  const clientId = String(body.client_id || "");
  if (!clientId) return { status: 400, body: { error: "client_id is required." } };
  await d.requireMember(clientId);
  return { body: { ok: true, undone: await d.undo(clientId, undoable(body.changes)) } };
}
