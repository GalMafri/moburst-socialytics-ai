// supabase/functions/deck-jobs/deck/job.ts
//
// One deck, whatever it is about (a strategy, a monthly or a competitive report): a new copy of the Moburst template
// in ai@moburst.com's Drive, filled from what the page shows, shared as editor with the person who asked (no Google
// email), and its link saved on the deck's row. A deck is never rewritten after it is made.
//
//   1. An access token from the sign-in in Vault (_shared/google/oauth.ts).
//   2. The folder and the template: drawn once through the Slides API (deck/template.ts), and again when its version
//      moves.
//   3. The deck's plan (decks/*.ts), and its charts as images, stored privately and handed to Slides as 10-minute
//      signed links.
//   4. files.copy, presentations.get, one batchUpdate (deck/fill.ts).
//   5. Every token must have been found, or the copy goes to the trash and the job ends with a log line.
//   6. permissions.create for the person who asked, then the link is saved.
// Google not connected: the row ends at once. Anything else is tried again quietly by the worker; the row is marked
// failed only when the tries run out.

import type { JobOutcome, ScheduledJob } from "../../_shared/scheduled-jobs/types.ts";
import type { GoogleApi } from "../google/api.ts";
import { GoogleNotConnected } from "../../_shared/google/oauth.ts";
import { copyFile, createFolder, createSlides, fileAlive, presentationUrl, shareAsEditor, trashFile } from "../google/drive.ts";
import { batchUpdate, getPresentation } from "../google/slides.ts";
import type { Measure } from "./builder.ts";
import { deckRequests, findArchetypes, unfilled, type DeckPlan } from "./fill.ts";
import { COVER_STILL, templateRequests } from "./template.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** The drawn template's version: a change to template.ts, layout.ts or public/deck gets a new one, and is drawn again. */
export const TEMPLATE_VERSION = "moburst-2026-1";
export const DECK_BUCKET = "strategy-decks";
export const FOLDER_NAME = "Socialytics decks";
/** Slides fetches an image once, at insertion; ten minutes is plenty. */
export const SIGNED_SECONDS = 600;

/** What a deck is about: the table its row is in, and its plan from what is stored (null when there is nothing to make it of). */
export interface DeckSource {
  table: "content_strategy_exports" | "report_slides";
  // deno-lint-ignore no-explicit-any
  plan(db: Db, row: any, measure: Measure): Promise<{ name: string; plan: DeckPlan } | null>;
}

export interface DeckJobDeps {
  now(): Date;
  /** An access token; GoogleNotConnected when there is no usable sign-in. */
  accessToken(db: Db): Promise<string>;
  api(accessToken: string): GoogleApi;
  measure(db: Db): Promise<Measure>;
  png(db: Db, svg: string, width: number): Promise<Uint8Array>;
  /** The public address of a file of public/deck, the template's artwork. */
  art(file: string): string;
  /** Keep a file privately and answer a signed link to it. */
  store(db: Db, path: string, bytes: Uint8Array, type: string): Promise<string>;
  unstore(db: Db, paths: string[]): Promise<void>;
  /** The email of the person who asked. */
  email(db: Db, userId: string): Promise<string | null>;
}

/** Writes only to a deck still open: one closed as abandoned stays closed when its worker finishes late. Answers whether a row was written. */
async function setDeck(db: Db, table: string, id: string, patch: Record<string, unknown>, now: Date): Promise<boolean> {
  const { data, error } = await db.from(table).update({ ...patch, updated_at: now.toISOString() }).eq("id", id).in("status", ["queued", "making"]).select("id");
  if (error) throw new Error(`Could not update the deck's row: ${error.message}`);
  return Array.isArray(data) && data.length > 0;
}

/** The template drawn on a new presentation. Google refusing the animated cover (its size) gets the still one. */
async function drawTemplate(api: GoogleApi, folder: string, deps: DeckJobDeps): Promise<string> {
  const id = await createSlides(api, { name: "Socialytics deck template (do not edit)", folderId: folder });
  try {
    const first = ((await getPresentation(api, id)).slides ?? []).map((s) => ({ deleteObject: { objectId: String(s.objectId) } }));
    await batchUpdate(api, id, [...templateRequests(deps.art), ...first]).catch((e) => {
      if ((e as { status?: number }).status !== 400) throw e;
      console.warn("[decks] the template was not drawn with the animated cover, so the still one is used:", (e as Error).message);
      return batchUpdate(api, id, [...templateRequests(deps.art, COVER_STILL), ...first]);
    });
    return id;
  } catch (e) {
    await trashFile(api, id).catch(() => null);
    throw e;
  }
}

/** The folder and the template in Drive, made when missing. */
async function ensureTemplate(db: Db, api: GoogleApi, deps: DeckJobDeps, now: Date): Promise<{ folder: string; template: string }> {
  const { data: conn, error } = await db.from("google_connection").select("folder_id, template_id, template_version").eq("id", true).maybeSingle();
  if (error) throw new Error(`Could not read the Google connection: ${error.message}`);
  let folder: string | null = conn?.folder_id ?? null;
  if (!folder || !(await fileAlive(api, folder))) {
    folder = await createFolder(api, FOLDER_NAME);
    await db.from("google_connection").update({ folder_id: folder, template_id: null, template_version: null, updated_at: now.toISOString() }).eq("id", true);
  }
  let template: string | null = conn?.folder_id === folder ? conn?.template_id ?? null : null;
  if (!template || conn?.template_version !== TEMPLATE_VERSION || !(await fileAlive(api, template))) {
    template = await drawTemplate(api, folder, deps);
    await db.from("google_connection").update({ template_id: template, template_version: TEMPLATE_VERSION, updated_at: now.toISOString() }).eq("id", true);
  }
  return { folder, template };
}

export async function runDeck(db: Db, job: ScheduledJob, deps: DeckJobDeps, source: DeckSource): Promise<JobOutcome> {
  const now = deps.now();
  const { data: row, error } = await db.from(source.table).select("*").eq("id", String(job.payload?.export_id ?? "")).maybeSingle();
  if (error) throw new Error(`Could not read the deck's row: ${error.message}`);
  if (!row || row.status === "done" || row.status === "failed") return { status: "skipped", reason: "No deck to make." };
  const set = (patch: Record<string, unknown>) => setDeck(db, source.table, row.id, patch, now);
  // The lease hands a job back whenever its worker died, with no limit on tries: one past its last try is the end of the deck.
  if (job.attempts > job.max_attempts) {
    await set({ status: "failed" });
    return { status: "failed", reason: "The deck's worker stopped before it finished, on every try." };
  }
  await set({ status: "making" });

  let token: string;
  try {
    token = await deps.accessToken(db);
  } catch (e) {
    if (!(e instanceof GoogleNotConnected)) throw e;
    await set({ status: "failed" });
    return { status: "skipped", reason: "Google is not connected." };
  }
  const api = deps.api(token);
  const stored: string[] = [];
  let copy: string | null = null;
  try {
    const made = await source.plan(db, row, await deps.measure(db));
    if (!made) {
      await set({ status: "failed" });
      return { status: "skipped", reason: "There is nothing to make a deck of." };
    }
    const { name, plan } = made;
    const { folder, template } = await ensureTemplate(db, api, deps, now);
    const images: Record<string, string> = {};
    for (const [chart, c] of Object.entries(plan.charts)) {
      const path = `charts/${row.id}/${chart}.png`;
      images[chart] = await deps.store(db, path, await deps.png(db, c.svg, c.width), "image/png");
      stored.push(path);
    }
    copy = await copyFile(api, template, { name, folderId: folder });
    const { requests, required } = deckRequests(plan, findArchetypes(await getPresentation(api, copy)), images);
    const missing = unfilled(required, await batchUpdate(api, copy, requests));
    if (missing.length) {
      console.warn("[decks] the copy did not fill, so it went to the trash:", missing.slice(0, 10).join("; "));
      await trashFile(api, copy);
      await set({ status: "failed" });
      return { status: "failed", reason: `The deck did not fill: ${missing.slice(0, 5).join("; ")}` };
    }
    const email = row.requested_by ? await deps.email(db, String(row.requested_by)) : null;
    if (email) await shareAsEditor(api, copy, email);
    // The row was closed while the deck was being made: the copy is trashed, so no one keeps a deck the page calls failed.
    if (!(await set({ status: "done", file_id: copy, url: presentationUrl(copy), made_at: now.toISOString() }))) {
      await trashFile(api, copy);
      return { status: "failed", reason: "The deck was closed before it was finished." };
    }
    return { status: "done", result: { file_id: copy, slides: plan.slides.length, shared: !!email, ...(plan.over.length ? { over: plan.over } : {}) } };
  } catch (e) {
    if (copy) await trashFile(api, copy).catch(() => null);
    if (job.attempts >= job.max_attempts) await set({ status: "failed" }).catch(() => null);
    throw e;
  } finally {
    if (stored.length) await deps.unstore(db, stored).catch(() => null);
  }
}
