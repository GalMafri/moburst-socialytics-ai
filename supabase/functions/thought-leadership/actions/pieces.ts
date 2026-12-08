// Pieces: every change is a new version and approval follows the version (spec 9). No model call in a request.

import type { Target, TlActionTable, TlCaller } from "../access.ts";
import { HttpError, Reply } from "../http.ts";
import { queueJob, spendOn } from "../jobs.ts";
import { articleMarkdown, IMAGE_BUCKET } from "../common.ts";
import { addSignal } from "./preferences.ts";
import { type ActionDeps, DAY, LIMITS, limitJobs, must, NOT_FOUND, requester, TAG, textField } from "./limits.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
interface Piece {
  id: string; client_id: string; person_id: string; kind: string; status: string; title: string | null; hook: string | null; body: string | null; sections: unknown;
  hashtags: string[] | null; image_path: string | null; image_source: string | null; current_version_id: string | null; approved_version_id: string | null;
  planned_for: string | null; date_passed: boolean | null;
}
type Content = Pick<Piece, "title" | "hook" | "body" | "sections" | "hashtags">;

export const REWRITING = "This piece is being rewritten";
const CHANGED = "This piece changed while you were working on it. Reload it and try again.";
const CHANGED_SINCE_OPENED = "This piece changed since you opened it. Look at it again, then approve.";
const BAD_IMAGE = "Upload a PNG or JPEG image of at most 8 MB.";
/** The longest article opening: the draft job writes up to this many characters (draft/prompt.ts parseSections). */
export const ARTICLE_OPENING_MAX = 3000;

async function pieceOf(db: Db, id: string): Promise<Piece> {
  const p = must(await db.from("tl_pieces").select("id, client_id, person_id, kind, status, title, hook, body, sections, hashtags, image_path, image_source, current_version_id, approved_version_id, planned_for, date_passed").eq("id", id).maybeSingle(), "read the piece") as Piece | null;
  if (!p) throw new HttpError(404, NOT_FOUND);
  if (p.status === "drafting") throw new HttpError(409, REWRITING);
  if (p.status === "published") throw new HttpError(409, "This piece is already posted.");
  if (p.status === "discarded") throw new HttpError(409, "This piece was discarded.");
  return p;
}

async function withCopy(db: Db, id: string): Promise<Piece> {
  const p = await pieceOf(db, id);
  if (p.status === "idea") throw new HttpError(409, "Draft this piece first.");
  return p;
}

async function readyPerson(db: Db, id: string) {
  const p = must(await db.from("tl_people").select("status, archived_at").eq("id", id).maybeSingle(), "read the person") as { status: string; archived_at: string | null } | null;
  if (!p || p.archived_at || p.status !== "ready") throw new HttpError(409, "This person is not ready yet. Their posts are read and learned from first.");
}

const linked = (c: TlCaller, t: Target) => t.linkedUserId !== null && c.userId === t.linkedUserId;
const queued = (q: boolean) => new Reply({ queued: q }, 202);

function textOf(c: Content): string {
  const parts: unknown[] = [c.title, c.hook, c.body];
  if (Array.isArray(c.sections)) for (const s of c.sections) parts.push(s?.heading, s?.body);
  return parts.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()).join("\n\n");
}

function contentAfter(p: Piece, body: Record<string, unknown>): Content {
  const next: Content = { title: p.title, hook: p.hook, body: p.body, sections: p.sections ?? null, hashtags: p.hashtags ?? [] };
  // An article's opening is drafted at up to 3000 characters; a post's first line stays at 1000.
  // QA 2 Dec 2026, T1-01: the 1000 cap cut an article's opening on every Save, so an unchanged Save looked like an edit.
  const hookMax = p.kind === "article" ? ARTICLE_OPENING_MAX : 1000;
  for (const [k, max] of [["title", 300], ["hook", hookMax], ["body", 125_000]] as const) {
    const v = textField(body, k, max);
    if (v !== undefined) next[k] = v;
  }
  const s = body.sections;
  if (s !== undefined) {
    const bad = new HttpError(400, "An article has at most 30 sections, each with a heading and a body.");
    if (s !== null && (!Array.isArray(s) || s.length > 30 || s.some((x) => typeof x?.heading !== "string" || typeof x?.body !== "string"))) throw bad;
    next.sections = s === null ? null : (s as Array<{ heading: string; body: string }>).map((x) => ({ heading: x.heading.trim().slice(0, 200), body: x.body.trim().slice(0, 20_000) }));
  }
  const h = body.hashtags;
  if (h !== undefined) {
    if (h !== null && (!Array.isArray(h) || h.length > 10 || h.some((x) => typeof x !== "string"))) throw new HttpError(400, "Send at most 10 hashtags, each as text.");
    next.hashtags = ((h ?? []) as string[]).map((x) => x.trim().slice(0, 60)).filter(Boolean);
  }
  // An article's body follows its opening and sections, as at draft time.
  if (p.kind === "article" && (s !== undefined || body.hook !== undefined)) {
    next.body = articleMarkdown({ hook: next.hook ?? "", sections: Array.isArray(next.sections) ? next.sections : [] }) || null;
  }
  return next;
}

const key = (c: Content) => JSON.stringify([c.title, c.hook, c.body, c.sections ?? null, c.hashtags ?? []]);
// The words a generated image carries: a post's opening line, an article's title. A change to them remakes the image.

function approval(p: Piece, own: boolean, versionId: string, c: TlCaller, at: string): Record<string, unknown> {
  if (p.status !== "approved" && p.status !== "waiting_approval") return {};
  return own ? { status: "approved", approved_version_id: versionId, approved_by: c.userId, approved_at: at } : { status: "waiting_approval" };
}

async function saveVersion(db: Db, p: Piece, c: Content, image: string | null, caller: TlCaller, at: string, reason: string): Promise<string> {
  return (must(await db.from("tl_piece_versions").insert({
    piece_id: p.id, client_id: p.client_id, title: c.title, hook: c.hook, body: c.body, sections: c.sections ?? null, hashtags: c.hashtags ?? [], image_path: image, by: caller.userId, at, reason,
  }).select("id").single(), "save the version") as { id: string }).id;
}

async function swap(db: Db, p: Piece, patch: Record<string, unknown>) {
  let q = db.from("tl_pieces").update(patch).eq("id", p.id).eq("status", p.status);
  q = p.current_version_id ? q.eq("current_version_id", p.current_version_id) : q.is("current_version_id", null);
  if (!((must(await q.select("id"), "save the piece") ?? []) as unknown[]).length) throw new HttpError(409, CHANGED);
}

export function decodeImage(v: unknown): { bytes: Uint8Array; ext: string } {
  const m = typeof v === "string" ? /^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/.exec(v.trim()) : null;
  if (!m || m[1].length > Math.ceil((8 * 1024 * 1024) / 3) * 4) throw new HttpError(400, BAD_IMAGE);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(m[1]), (ch) => ch.charCodeAt(0));
  } catch {
    throw new HttpError(400, BAD_IMAGE);
  }
  if (bytes.length > 8 * 1024 * 1024) throw new HttpError(400, BAD_IMAGE);
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return { bytes, ext: "png" };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, ext: "jpg" };
  throw new HttpError(400, BAD_IMAGE);
}

async function storeUpload(db: Db, p: Piece, img: { bytes: Uint8Array; ext: string }): Promise<string> {
  const prefix = `${p.id}-upload-`;
  const listed = await db.storage.from(IMAGE_BUCKET).list(`${p.client_id}/tl`, { limit: 1000, search: prefix });
  if (listed.error) throw new Error(`Could not read the image folder: ${listed.error.message}`);
  let n = 1 + Math.max(0, ...((listed.data ?? []) as Array<{ name: string }>).map((f) => (f.name.startsWith(prefix) ? parseInt(f.name.slice(prefix.length), 10) || 0 : 0)));
  for (let tries = 0; tries < 3; tries++, n++) {
    const path = `${p.client_id}/tl/${prefix}${n}.${img.ext}`;
    const up = await db.storage.from(IMAGE_BUCKET).upload(path, img.bytes, { contentType: img.ext === "png" ? "image/png" : "image/jpeg", upsert: false });
    if (!up.error) return path;
    if (!/exist|duplicate/i.test(up.error.message)) throw new Error(`Could not store the image: ${up.error.message}`);
  }
  throw new Error("Could not store the image: no free name.");
}

export function linkedInUrl(v: unknown): string | null {
  try {
    const u = new URL(String(v).trim());
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && (host === "linkedin.com" || host.endsWith(".linkedin.com")) ? u.toString() : null;
  } catch {
    return null;
  }
}

export function pieceActions(deps: ActionDeps): TlActionTable {
  const paidJob = async (db: Db, caller: TlCaller, kind: "tl_plan" | "tl_draft" | "tl_image", clientId: string, ids: Record<string, string>, tag: string) =>
    (await spendOn(db, clientId)) && (await queueJob(db, kind, clientId, { ...ids, ...requester(caller) }, deps.now(), tag)).queued;

  return {
    "plan.extend": async (db, caller, t) => {
      await readyPerson(db, t.personId!);
      if (!caller.staff) await limitJobs(db, "tl_plan", t.clientId!, t.personId!, TAG.userExtend, DAY, 1, deps.now(), "A person's plan can be extended once a day. Try again tomorrow.");
      return queued(await paidJob(db, caller, "tl_plan", t.clientId!, { person_id: t.personId! }, caller.staff ? TAG.extend : TAG.userExtend));
    },

    "piece.draft": async (db, caller, t) => {
      const p = await pieceOf(db, t.pieceId!);
      if (p.status !== "idea") throw new HttpError(409, "This piece already has a draft. Ask for New copy instead.");
      await readyPerson(db, p.person_id);
      return queued(await paidJob(db, caller, "tl_draft", p.client_id, { piece_id: p.id, person_id: p.person_id }, TAG.draft));
    },

    "piece.new_copy": async (db, caller, t, body) => {
      const now = deps.now();
      const p = await withCopy(db, t.pieceId!);
      const note = textField(body, "note", 2000);
      await limitJobs(db, "tl_draft", p.client_id, p.id, TAG.newCopy, DAY, LIMITS.newCopyPerDay, now, `New copy can be asked for ${LIMITS.newCopyPerDay} times a day for each piece. Try again tomorrow.`);
      if (note) await addSignal(db, caller, p.client_id, p.person_id, "note", textOf(p) ? { note, before: textOf(p) } : { note }, now);
      return queued(await paidJob(db, caller, "tl_draft", p.client_id, { piece_id: p.id, person_id: p.person_id }, TAG.newCopy));
    },

    "piece.new_image": async (db, caller, t, body) => {
      const now = deps.now();
      // An AI photo in the person's photo style, or (the default) a designed card (6 Dec 2026, owner: "ask if they want an ai photo in xyz style").
      const style = body.style ?? "card";
      if (style !== "card" && style !== "photo") throw new HttpError(400, "The style must be photo or card.");
      const p = await withCopy(db, t.pieceId!);
      await limitJobs(db, "tl_image", p.client_id, p.id, TAG.newImage, DAY, LIMITS.newImagePerDay, now, `A new image can be asked for ${LIMITS.newImagePerDay} times a day for each piece. Try again tomorrow.`);
      const q = await paidJob(db, caller, "tl_image", p.client_id, { piece_id: p.id, person_id: p.person_id, ...(style === "photo" ? { style } : {}) }, TAG.newImage);
      if (q) must(await db.from("tl_pieces").update({ image_source: "pending", updated_at: now.toISOString() }).eq("id", p.id), "mark the image pending");
      return queued(q);
    },

    "piece.edit": async (db, caller, t, body) => {
      const p = await pieceOf(db, t.pieceId!);
      // QA 8 Dec 2026, A8-02: a Save carries the version the editor opened on; a newer one is never written over.
      if ("version_id" in body && (body.version_id ?? null) !== p.current_version_id) throw new HttpError(409, CHANGED);
      const next = contentAfter(p, body);
      if (key(p) === key(next)) return { changed: false, status: p.status, version_id: p.current_version_id };
      const now = deps.now(), at = now.toISOString();
      const versionId = await saveVersion(db, p, next, p.image_path, caller, at, "edit");
      const status = p.status === "idea" ? { status: "draft" } : approval(p, linked(caller, t), versionId, caller, at);
      await swap(db, p, { ...next, current_version_id: versionId, edited_by: caller.userId, updated_at: at, ...status });
      const before = textOf(p), after = textOf(next);
      if (before && after && before !== after) await addSignal(db, caller, p.client_id, p.person_id, "edit", { before, after }, now);
      // An edit never makes a design; the design is made only by its button (owner, 3 Dec 2026).
      return { changed: true, status: status.status ?? p.status, version_id: versionId, image_queued: false };
    },

    "piece.upload_image": async (db, caller, t, body) => {
      const p = await pieceOf(db, t.pieceId!);
      const path = await storeUpload(db, p, decodeImage(body.image));
      const at = deps.now().toISOString();
      const versionId = await saveVersion(db, p, p, path, caller, at, "upload_image");
      const status = approval(p, linked(caller, t), versionId, caller, at);
      try {
        await swap(db, p, { current_version_id: versionId, image_path: path, image_source: "uploaded", edited_by: caller.userId, updated_at: at, ...status });
      } catch (e) {
        await db.storage.from(IMAGE_BUCKET).remove([path]); // the version stays as history, never current
        throw e;
      }
      return { image_path: path, version_id: versionId, status: status.status ?? p.status };
    },

    "piece.send": async (db, caller, t) => {
      const p = await pieceOf(db, t.pieceId!);
      // QA 6 Dec 2026, TLS-01: nobody can approve for a person with no account, so a piece sent to them would wait for ever.
      if (t.linkedUserId === null) throw new HttpError(409, "This person has no account to send it to. Link them to an account first, or post it for them and mark it as posted.");
      if (!p.current_version_id) throw new HttpError(409, "There is nothing to send yet. Draft the piece first.");
      const at = deps.now().toISOString();
      if (linked(caller, t)) {
        await swap(db, p, { status: "approved", approved_version_id: p.current_version_id, approved_by: caller.userId, approved_at: at, updated_at: at });
        return { status: "approved", approved_version_id: p.current_version_id };
      }
      if (p.status !== "approved" || p.approved_version_id !== p.current_version_id) await swap(db, p, { status: "waiting_approval", updated_at: at });
      return { status: p.status === "approved" && p.approved_version_id === p.current_version_id ? "approved" : "waiting_approval", approved_version_id: p.approved_version_id };
    },

    "piece.approve": async (db, caller, t, body) => {
      const p = await pieceOf(db, t.pieceId!);
      if (!p.current_version_id) throw new HttpError(409, "There is nothing to approve yet.");
      // QA 8 Dec 2026, A8-01: approval follows the exact version the person saw (as piece.post_linkedin).
      if (body.version_id !== p.current_version_id) throw new HttpError(409, CHANGED_SINCE_OPENED);
      const at = deps.now().toISOString();
      await swap(db, p, { status: "approved", approved_version_id: p.current_version_id, approved_by: caller.userId, approved_at: at, updated_at: at });
      return { status: "approved", approved_version_id: p.current_version_id };
    },

    "piece.mark_posted": async (db, _c, t, body) => {
      const url = linkedInUrl(body.url);
      if (!url) throw new HttpError(400, "Paste the post's link on linkedin.com.");
      const p = await pieceOf(db, t.pieceId!);
      const isLinked = t.linkedUserId !== null;
      if (isLinked && (!p.approved_version_id || p.approved_version_id !== p.current_version_id)) {
        throw new HttpError(409, "This piece needs approval of its current version before it is marked as posted.");
      }
      const at = deps.now().toISOString();
      await swap(db, p, { status: "published", published_url: url, published_at: at, posted_without_approval: !isLinked, updated_at: at });
      return { status: "published", published_url: url, posted_without_approval: !isLinked };
    },

    // A piece whose date passed gets a new one (QA 6 Dec 2026, TLS-02). Staff only, a date after today; the same date again changes nothing.
    "piece.redate": async (db, _c, t, body) => {
      const date = typeof body.planned_for === "string" ? body.planned_for.trim() : "";
      const day = new Date(`${date}T00:00:00Z`);
      const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date;
      if (!real) throw new HttpError(400, "Choose a date.");
      if (date <= deps.now().toISOString().slice(0, 10)) throw new HttpError(400, "Choose a date after today.");
      const p = await pieceOf(db, t.pieceId!);
      if (p.planned_for?.slice(0, 10) === date && !p.date_passed) return { changed: false, planned_for: date };
      await swap(db, p, { planned_for: date, date_passed: false, updated_at: deps.now().toISOString() });
      return { changed: true, planned_for: date };
    },

    "piece.discard": async (db, _c, t) => {
      await swap(db, await pieceOf(db, t.pieceId!), { status: "discarded", updated_at: deps.now().toISOString() });
      return { status: "discarded" };
    },
  };
}
