// supabase/functions/design-request/library.ts
//
// The client's posts a design is planned from, as the planner sees them
// (design: docs/superpowers/specs/2026-11-02-design-refs-refresh-design.md,
// "How platform differences reach designs and copy"): the settings row's
// library, the request platform's posts first, each image after its label,
// "Post 3 (LinkedIn, Oct 28, 2026, kept by the team)". A video planned from
// the client's own videos sees their stills instead. Free of Deno globals:
// index.ts hands in the database.

import { planLibrary, postLabel } from "../_shared/design-prompts/designRefs.ts";
import { platformName } from "../_shared/calendar/evidence.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface PlannerLibrary {
  /** The paths shown, in the order they are numbered. */
  library: string[];
  /** Each image after its label, for the planner's message. */
  content: Array<{ type: string; text?: string; source?: unknown }>;
  /** Some posts are from other platforms than the request's. */
  otherPlatforms: boolean;
}

function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function plannerLibrary(db: Db, args: { paths: string[]; harvested: unknown; platform: string | null; max: number; stills?: boolean; required?: string[] }): Promise<PlannerLibrary> {
  // References the team supplied for this post come first and sit outside the budget of the client's own posts.
  const required = [...new Set(args.required ?? [])];
  const rest = (args.paths ?? []).filter((p) => !required.includes(p));
  const own = args.stills ? rest.map((path) => ({ path, entry: null })) : planLibrary(rest, args.harvested, args.platform);
  const planned = [...required.map((path) => ({ path, entry: null, supplied: true })), ...own.map((o) => ({ ...o, supplied: false }))];
  const library: string[] = [];
  const content: PlannerLibrary["content"] = [];
  let otherPlatforms = false;
  const mine = platformName(args.platform);
  let fromClient = 0;
  for (const { path, entry, supplied } of planned) {
    if (!supplied && fromClient >= args.max) break;
    const { data } = await db.storage.from("design-references").download(path);
    if (!data) continue;
    const bytes = new Uint8Array(await data.arrayBuffer());
    const mediaType = /\.png$/i.test(path) ? "image/png" : /\.webp$/i.test(path) ? "image/webp" : "image/jpeg";
    library.push(path);
    if (!supplied) fromClient++;
    if (entry?.platform && mine && entry.platform !== mine) otherPlatforms = true;
    content.push({ type: "text", text: supplied ? `Post ${library.length} (supplied by the team for this post):` : args.stills ? `Still ${library.length}:` : `${postLabel(library.length, entry)}:` });
    content.push({ type: "image", source: { type: "base64", media_type: mediaType, data: base64(bytes) } });
  }
  return { library, content, otherPlatforms };
}
