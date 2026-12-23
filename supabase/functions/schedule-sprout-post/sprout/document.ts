// supabase/functions/schedule-sprout-post/sprout/document.ts
//
// A LinkedIn carousel handed to Sprout as LinkedIn takes it: one PDF whose
// pages are the slides (23 Dec 2026; until then every slide went as its own
// image, and the post in Sprout was a set of PNGs). The picture service makes
// the PDF (server/src/picture/slides.ts), each page in its slide's own shape,
// so a vertical and a horizontal carousel both arrive as they were designed.
// It is kept in the client's own folder under a name made from its slides,
// so sending the same carousel again writes the same file.

import { callPicture, signedWrite, PictureError, type PictureDeps } from "../../_shared/picture/client.ts";

const BUCKET = "generated-media";
const TITLE_MAX = 100;

/** The carousel's PDF could not be made. `again`: the service or storage was busy, so the same send can go through later. */
export class DocumentNotMade extends Error {
  constructor(readonly again: boolean, readonly detail: string) {
    super("The carousel's PDF could not be made, so nothing was sent.");
    this.name = "DocumentNotMade";
  }
}

/** The document's title: the copy's first line, without links and hashtags, cut at a word. */
export function documentTitle(text: string): string {
  const line = text.split(/\r?\n/).map((l) => l.replace(/https?:\/\/\S+/gi, "").replace(/#[\p{L}\p{N}_]+/gu, "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  const chars = [...line];
  if (chars.length <= TITLE_MAX) return line || "Carousel";
  const cut = chars.slice(0, TITLE_MAX + 1).join("");
  const space = cut.lastIndexOf(" ");
  return space > 0 ? cut.slice(0, space) : chars.slice(0, TITLE_MAX).join("");
}

/** The PDF's file name: the title's plain letters and digits; "carousel" for a title with none (Hebrew, say). */
export function documentFileName(title: string): string {
  const slug = title.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f'’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return `${slug || "carousel"}.pdf`;
}

async function markOf(parts: string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

/** Makes the slides one PDF, in order, and gives its web address. */
// deno-lint-ignore no-explicit-any
export async function carouselPdf(admin: any, p: { clientId: string; slides: string[]; text: string }, deps: PictureDeps = {}): Promise<string> {
  const title = documentTitle(p.text);
  const path = `${p.clientId}/sprout-documents/${await markOf([title, ...p.slides])}/${documentFileName(title)}`;
  try {
    const out = await signedWrite(admin, BUCKET, path);
    await callPicture(admin, "slides", { job: p.clientId, step: "sprout-document", slides: p.slides, title, out }, deps);
  } catch (e) {
    throw new DocumentNotMade(!(e instanceof PictureError) || e.transient, e instanceof Error ? e.message : String(e));
  }
  return admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
