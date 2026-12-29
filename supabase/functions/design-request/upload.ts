// supabase/functions/design-request/upload.ts
//
//   upload {upload_id, client_id, report_id?, calendar_post_key, platform, format, post_copy, paths, document_path?}
//        A design a person made elsewhere, already in the client's own folder
//        (generated-media/<client>/uploads/<upload_id>/), becomes the post's
//        design as it is, and every other design of the post stops being in
//        use. For Moburst staff and the client's own users.
//
// The files are read from storage, never from what the screen says about
// them, and checked by the rules the screen showed (ownDesign.ts).
// A PDF's pages come as images (paths) with the PDF itself as document_path.
// The upload's id is the design's id, so a request sent again after a lost
// answer writes nothing twice. Free of Deno and network imports: index.ts
// hands in the database and the membership check.

import { fileKind, ownDesignProblems } from "./ownDesign.ts";
import { SLIDES_MAX } from "../_shared/picture/contract.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export interface UploadDeps {
  db: Db;
  /** Someone who can work on the client's posts: their user id. Throws AuthzError otherwise. */
  requireMember(clientId: string): Promise<string>;
}

export interface Answer { status?: number; body: Record<string, unknown> }

const BUCKET = "generated-media";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The angle every app design has (_shared/canva/jobs.ts DESIGN_ANGLE), so every screen and rule reads an upload as a design. */
const ANGLE = "Design option 1";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export async function uploadDesign(d: UploadDeps, body: Record<string, unknown>): Promise<Answer> {
  const clientId = String(body.client_id || "");
  const uploadId = String(body.upload_id || "").toLowerCase();
  const postKey = String(body.calendar_post_key || "");
  const paths = Array.isArray(body.paths) ? body.paths.map(String) : [];
  const documentPath = text(body.document_path);
  if (!UUID.test(clientId) || !UUID.test(uploadId) || !postKey || !paths.length || paths.length > SLIDES_MAX) {
    return { status: 400, body: { error: `client_id, upload_id, calendar_post_key and 1 to ${SLIDES_MAX} paths are required.` } };
  }
  const userId = await d.requireMember(clientId);

  // Only files this upload put in this client's folder.
  const folder = `${clientId}/uploads/${uploadId}`;
  const named = (path: string, name: RegExp) => path.startsWith(`${folder}/`) && name.test(path.slice(folder.length + 1));
  if (!paths.every((p) => named(p, /^\d{1,2}\.(png|jpg|mp4|mov)$/)) || (documentPath && !named(documentPath, /^document\.pdf$/)) || new Set(paths).size !== paths.length) {
    return { status: 400, body: { error: "The files are not this upload's." } };
  }

  // Sent again after a lost answer: the design is there already.
  const { data: made } = await d.db.from("post_iterations").select("id, client_id").eq("id", uploadId).maybeSingle();
  if (made) return made.client_id === clientId ? await inUse(d.db, uploadId) : { status: 400, body: { error: "The files are not this upload's." } };

  const { data: client } = await d.db.from("clients").select("id, archived_at").eq("id", clientId).maybeSingle();
  if (!client) return { status: 404, body: { error: "No such client." } };
  if (client.archived_at) return { status: 409, body: { error: "This client is archived." } };

  // The calendar's own platform and format decide; a post it doesn't hold (a report's plan) says its own.
  const { data: held } = await d.db.from("calendar_posts").select("platform, format, also_on").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
  const post = { platform: held?.platform ?? text(body.platform), format: held?.format ?? text(body.format), also_on: (held?.also_on ?? null) as string | null };

  const { data: stored, error: listError } = await d.db.storage.from(BUCKET).list(folder, { limit: 100 });
  if (listError) throw new Error("Could not read the uploaded files.");
  const byName = new Map(((stored ?? []) as Array<{ name: string; metadata?: { size?: number; mimetype?: string } | null }>).map((f) => [f.name, f]));
  const files = (documentPath ? [documentPath, ...paths] : paths).map((path) => {
    const name = path.slice(folder.length + 1);
    const f = byName.get(name);
    return f ? { name, type: String(f.metadata?.mimetype ?? ""), size: Number(f.metadata?.size ?? 0) } : null;
  });
  if (files.some((f) => !f)) return { status: 409, body: { error: "A file has not arrived yet.", code: "files_missing" } };
  const there = files.map((f) => f!);
  // A PDF is judged as the PDF; its pages only have to be images.
  const problems = documentPath
    ? [...ownDesignProblems(post, there.slice(0, 1), paths.length), ...(there.slice(1).every((f) => fileKind(f)?.kind === "image") ? [] : ["The PDF's pages could not be read."])]
    : ownDesignProblems(post, there);
  if (problems.length) return { status: 422, body: { error: problems.join(" "), code: "not_accepted", problems } };

  const reportId = text(body.report_id);
  const [{ data: report }, { data: person }] = await Promise.all([
    reportId && UUID.test(reportId) ? d.db.from("reports").select("id").eq("id", reportId).eq("client_id", clientId).maybeSingle() : { data: null },
    d.db.from("profiles").select("display_name").eq("user_id", userId).maybeSingle(),
  ]);
  const publicUrl = (path: string) => d.db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl as string;
  const { error } = await d.db.from("post_iterations").insert({
    id: uploadId,
    client_id: clientId,
    report_id: report?.id ?? null,
    calendar_post_key: postKey,
    platform: post.platform,
    format: post.format,
    post_copy: text(body.post_copy),
    source: "upload",
    media_urls: paths.map(publicUrl),
    document_url: documentPath ? publicUrl(documentPath) : null,
    variant_angle: ANGLE,
    is_selected: false,
    created_by: userId,
    uploaded_by_name: text(person?.display_name),
  });
  // Two of the same request at once: the other one wrote it.
  if (error && error.code !== "23505") throw new Error(`Could not add the design to the post: ${error.message}`);
  return await inUse(d.db, uploadId);
}

async function inUse(db: Db, id: string): Promise<Answer> {
  const { data: used, error } = await db.rpc("use_design", { p_iteration: id });
  if (error) throw new Error(error.message);
  return used ? { body: { ok: true, iteration_id: id } } : { status: 404, body: { error: "That design is no longer available." } };
}
