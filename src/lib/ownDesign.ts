// A design a person made elsewhere, uploaded to a post as it is (Lital, 23
// Dec 2026). The files go straight to the client's own folder in storage,
// then design-request (upload.ts) makes them the post's design. What a post
// takes is decided in supabase/functions/design-request/ownDesign.ts, which
// the server reads too.

import { supabase } from "@/integrations/supabase/client";
import { describeInvokeError, invokeErrorCode } from "@/lib/invokeError";
import { postCopyOf } from "@/lib/postCopy";
import { designAsked } from "@/lib/designAsked";
import { invokeResendable, sendQuietly, uploadQuietly } from "@/lib/quietSend";
import { fileKind, type OwnFile } from "../../supabase/functions/design-request/ownDesign";

export { acceptedFiles, acceptedLine, fileKind, ownDesignProblems } from "../../supabase/functions/design-request/ownDesign";

const BUCKET = "generated-media";
/** How many files go up side by side. */
const AT_ONCE = 4;
const TYPE_OF: Record<string, string> = { png: "image/png", jpg: "image/jpeg", mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf" };

/** The server's word that the post does not take these files. */
export class DesignNotAccepted extends Error {
  constructor() { super("This post doesn't take these files."); }
}

/** What the rules read of a chosen file. */
export const ownFileOf = (file: File, seconds: number | null = null): OwnFile => ({ name: file.name, type: file.type, size: file.size, seconds });

/** A video file's length in seconds, read in the browser; null when it cannot be read. */
export function videoSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const done = (v: number | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(v);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    video.src = url;
  });
}

/**
 * Uploads the files and makes them the post's design. `uploadId` names this
 * choice of files: sending the same choice again writes the same files and
 * the same design. A PDF comes with its pages as pictures.
 */
export async function uploadOwnDesign(args: {
  uploadId: string;
  clientId: string;
  reportId?: string;
  post: { _calendarPostKey?: string; platform?: string; format?: string; copy?: string; [k: string]: unknown };
  files: File[];
  pdfPages?: Blob[] | null;
}): Promise<void> {
  const folder = `${args.clientId}/uploads/${args.uploadId}`;
  const parts: Array<{ path: string; body: Blob; type: string }> = [];
  const pages = args.pdfPages ?? null;
  if (pages) {
    parts.push({ path: `${folder}/document.pdf`, body: args.files[0], type: TYPE_OF.pdf });
    pages.forEach((page, i) => parts.push({ path: `${folder}/${i + 1}.jpg`, body: page, type: TYPE_OF.jpg }));
  } else {
    args.files.forEach((file, i) => {
      const ext = fileKind(file)?.ext ?? "png";
      parts.push({ path: `${folder}/${i + 1}.${ext}`, body: file, type: TYPE_OF[ext] });
    });
  }
  for (let i = 0; i < parts.length; i += AT_ONCE) {
    const sent = await Promise.all(parts.slice(i, i + AT_ONCE).map((p) => uploadQuietly(() => supabase.storage.from(BUCKET).upload(p.path, p.body, { contentType: p.type, upsert: true }))));
    if (sent.some((r) => r.error)) throw new Error("not uploaded");
  }
  // Made once however often it is asked: the upload's id is the design's id.
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", {
    body: {
      action: "upload",
      upload_id: args.uploadId,
      client_id: args.clientId,
      report_id: args.reportId ?? null,
      calendar_post_key: args.post._calendarPostKey,
      platform: args.post.platform ?? null,
      format: args.post.format ?? null,
      post_copy: postCopyOf(args.post),
      paths: parts.filter((p) => p.type !== TYPE_OF.pdf).map((p) => p.path),
      ...(pages ? { document_path: parts[0].path } : {}),
    },
  }), { again: (e) => invokeResendable(e, { idempotent: true }) });
  if (!error && !data?.error) return designAsked();
  const code = error ? await invokeErrorCode(error) : data?.code;
  if (code === "not_accepted") throw new DesignNotAccepted();
  throw new Error(await describeInvokeError(error, data));
}
