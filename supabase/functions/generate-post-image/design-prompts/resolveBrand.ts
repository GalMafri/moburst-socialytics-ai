// supabase/functions/generate-post-image/design-prompts/resolveBrand.ts

import type { DesignStyleSynthesis } from "../../_shared/design-prompts/flattenSynthesis.ts";
import { referencesFor } from "../../_shared/design-prompts/designRefs.ts";
import type { PersonLookInput } from "../../_shared/design-prompts/personLook.ts";

export interface ResolvedBrand {
  brandIdentity: any | null;
  synthesis: DesignStyleSynthesis | null;
  designReferences: string[];
  brandBookPath: string | null;
  pillars: Array<{ name: string; description: string }>;
  briefText: string | null;
  brandNotes: string | null;
  languages: string[];
  geo: string[];
  /** Where the brand material came from, for the generation log. */
  source: "caller" | "database" | "none";
}

/** How much brand material a generation has to work from. */
export interface BrandFooting {
  /** A synthesized design language, or design references the model can see. */
  strong: boolean;
  /** Only prose brand_identity fields — enough to steer, not to anchor. */
  weak: boolean;
  /** Nothing at all: any output would be generic stock. */
  none: boolean;
  reasons: string[];
}

const asArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : [];

function brandIdentityHasContent(bi: any): boolean {
  if (!bi || typeof bi !== "object") return false;
  return ["visual_style", "design_elements", "background_style", "tone_of_voice", "font_family"]
    .some((k) => typeof bi[k] === "string" && bi[k].trim().length > 0);
}

/** Does this synthesis carry any actual guidance, or is it an empty shell? */
function synthesisHasContent(s: any): boolean {
  if (!s || typeof s !== "object") return false;
  return Object.entries(s).some(
    ([k, v]) => k !== "synthesized_at" && k !== "source_count" && typeof v === "string" && v.trim().length > 0,
  );
}

export function footingOf(r: ResolvedBrand): BrandFooting {
  const reasons: string[] = [];
  const hasSynthesis = synthesisHasContent(r.synthesis);
  const hasRefs = r.designReferences.length > 0;
  const hasBook = !!r.brandBookPath;
  const hasIdentity = brandIdentityHasContent(r.brandIdentity);

  if (!hasSynthesis) reasons.push("no synthesized design language");
  if (!hasRefs) reasons.push("no design references");
  if (!hasBook) reasons.push("no brand book");
  if (!hasIdentity) reasons.push("no brand identity fields");

  const strong = hasSynthesis || hasRefs || hasBook;
  const weak = !strong && hasIdentity;
  return { strong, weak, none: !strong && !weak, reasons };
}

/**
 * Work out what brand material a generation actually has.
 *
 * The generators used to trust whatever the caller sent. A caller that forgot
 * `client_context` — a new call site, a retry, a direct API call — produced a
 * perfectly generic image with no warning, because "no brand data" and "brand
 * data that says nothing" looked identical from inside the function. This
 * resolves from the caller first, falls back to the client row, and reports
 * which happened so the log tells the truth.
 */
export async function resolveBrandContext(args: BrandArgs & {
  /**
   * A thought leadership person's look (generate-post-image with person_id,
   * personLook.ts): the person is the brand. Their synthesis and only their
   * reference paths are used; nothing of the client's design comes in (no
   * brand identity, synthesis, references, brand book, pillars, brief or
   * brand notes), so a person's images never look like their company's posts
   * (owner, 2 Dec 2026). Only the language and geography of any text stay.
   */
  person?: PersonLookInput | null;
  /** True for a person's image even when the person has no look yet: a neutral style, still nothing of the client's. */
  forPerson?: boolean;
}): Promise<ResolvedBrand> {
  const brand = await resolveClientBrand(args);
  if (!args.person && !args.forPerson) return brand;
  return {
    brandIdentity: null,
    synthesis: args.person?.synthesis ?? null,
    designReferences: [...(args.person?.referencePaths ?? [])],
    brandBookPath: null,
    pillars: [],
    briefText: null,
    brandNotes: null,
    languages: brand.languages,
    geo: brand.geo,
    source: args.person ? "database" : "none",
  };
}

interface BrandArgs {
  supabase: any;
  clientId?: string | null;
  clientContext?: any;
  /** The post's platform: its own posts lead the references. */
  platform?: string | null;
  /** Legacy top-level fields some callers still send. */
  legacy?: {
    brandIdentity?: any;
    designReferences?: string[];
    brandBookPath?: string | null;
  };
}

/** The client's brand, from the caller and the client row: resolveBrandContext without a person, unchanged. */
async function resolveClientBrand(args: BrandArgs): Promise<ResolvedBrand> {
  const ctx = args.clientContext || {};
  const legacy = args.legacy || {};

  const fromCaller: ResolvedBrand = {
    brandIdentity: ctx.brand_identity ?? legacy.brandIdentity ?? null,
    synthesis: ctx.design_style_synthesis ?? null,
    designReferences: asArray(ctx.design_references ?? legacy.designReferences),
    // Never the caller's: the file is read with the service role, so only the client's own stored path is used.
    brandBookPath: null,
    pillars: Array.isArray(ctx.content_pillars) ? ctx.content_pillars : [],
    briefText: ctx.brief_text ?? null,
    brandNotes: ctx.brand_notes ?? null,
    languages: asArray(ctx.languages),
    geo: asArray(ctx.geo),
    source: "caller",
  };

  if (!args.clientId || !args.supabase) {
    if (footingOf(fromCaller).none) fromCaller.source = "none";
    return fromCaller;
  }

  // The caller gave us nothing solid but we know which client this is, so read
  // the row rather than generating something generic.
  try {
    const { data, error } = await args.supabase
      .from("clients")
      .select(
        "brand_identity, design_references, harvested_design_references, brand_book_file_path, content_pillars, brief_text, brand_notes, geo, language, design_style_synthesis",
      )
      .eq("id", args.clientId)
      .maybeSingle();
    if (error || !data) return fromCaller;

    const fromDb: ResolvedBrand = {
      brandIdentity: data.brand_identity ?? fromCaller.brandIdentity ?? null,
      synthesis: data.design_style_synthesis ?? null,
      designReferences: referencesFor(data.design_references, data.harvested_design_references, 8, args.platform ?? null),
      brandBookPath: data.brand_book_file_path ?? null,
      pillars: fromCaller.pillars.length
        ? fromCaller.pillars
        : Array.isArray(data.content_pillars)
          ? (data.content_pillars as any)
          : [],
      briefText: fromCaller.briefText ?? data.brief_text ?? null,
      brandNotes: fromCaller.brandNotes ?? data.brand_notes ?? null,
      languages: fromCaller.languages.length
        ? fromCaller.languages
        : String(data.language || "").split(",").map((s: string) => s.trim()).filter(Boolean),
      geo: fromCaller.geo.length
        ? fromCaller.geo
        : String(data.geo || "").split(",").map((s: string) => s.trim()).filter(Boolean),
      source: "database",
    };
    if (footingOf(fromDb).none) fromDb.source = "none";
    return fromDb;
  } catch {
    return fromCaller;
  }
}

/**
 * Advice shown when a client has little or nothing to design from. Generation
 * still runs — a designer would rather have a rough draft than a refusal — but
 * the result cannot carry design tokens the client has never given us, so the
 * caller surfaces this alongside it.
 */
export function brandFootingAdvice(footing: BrandFooting, clientName?: string | null): string | null {
  if (footing.strong) return null;
  const who = clientName || "This client";
  if (footing.none) {
    return (
      `${who} has no brand material on file, so this design is generic rather than on-brand. ` +
      `Save the client’s assigned social accounts in Client Setup to discover references automatically ` +
      `and review "Brand references from social posts" — every later generation then follows the real look.`
    );
  }
  return (
    `${who} has only written brand notes — no design references — so this design follows the ` +
    `description but cannot match the real look. Discover references automatically from the client’s assigned social accounts in ` +
    `Client Setup for on-brand output.`
  );
}
