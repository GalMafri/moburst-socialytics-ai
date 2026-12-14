import {startImageWithHiggsfield} from "../_shared/higgsfield/startImage.ts";
import { loadCreativePlan } from "../_shared/design-prompts/loadCreativePlan.ts";
import { creativeImagePrompt, frameReferenceIndices} from '../_shared/design-prompts/creativePlan.ts';
import { createClient } from "../_shared/supabase.ts";
import { brandBookFitsRequest } from "../_shared/brand/brandBookLimits.ts";
import { buildImagePrompt } from "./design-prompts/buildImagePrompt.ts";
import { loadDesignLearnings } from "../_shared/design-prompts/learnings.ts";
import { imageAspectRatio, platformDesignSpec} from '../_shared/design-prompts/aspect.ts';
import { brandFootingAdvice, footingOf, resolveBrandContext } from "./design-prompts/resolveBrand.ts";
import { AuthzError, requireStaff } from "../_shared/auth/requireStaff.ts";
import { type MediaBackend, mediaBackendFor } from "../_shared/higgsfield/backend.ts";
import { buildPersonImagePrompt, buildPersonPhotoPrompt } from "./design-prompts/personImagePrompt.ts";
import { loadPersonLook, PERSON_REFERENCES_NOTE, type PersonLookInput, type PersonPhotoStyle, REFERENCE_PIPELINE_V1, rotateReferences, withNoPeopleRule } from "../_shared/design-prompts/personLook.ts";
import { personAspect } from "../_shared/design-prompts/personShape.ts";
import { imageSize } from "../_shared/design/logoPick.ts";
import { renderImageWithHiggsfield } from "./higgsfield/renderImage.ts";
import { HiggsfieldError } from "../_shared/higgsfield/generate.ts";
import { resolveContextImageUrls } from "../_shared/higgsfield/context.ts";
import { anthropicFetch } from "../_shared/anthropic.ts";
import { ANSWER_BY_MS, withinTime, copyForCheck, FRAME_QUESTION, parseFrameVerdict, refillFramed, retryNotes, type FrameVerdict } from "./frameCheck.ts";
import { CARD_QUESTION, parseCardReading, rereadCard, type CardReading } from "./cardCheck.ts";
import type { CostContext } from "../_shared/cost/context.ts";
import { costCtx, hasKey, paid } from "../_shared/paid/index.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

/** The refusal of a client whose synthesis is from the first reference pipeline (answered with REFERENCE_PIPELINE_V1 as its code). */
const V1_MESSAGE = "Prepare a new creative direction from the client’s social references before rendering.";

/** Map platform + format → Gemini native aspect ratio */


/**
 * Ask Claude Haiku vision whether the image is a single composition or a
 * multi-panel layout. Used after generation to detect carousel slide calls
 * that came back as contact sheets. Returns isContactSheet=false on any
 * error (don't block the response).
 */
async function detectContactSheet(
  imageB64: string,
  mimeType: string,
  cost: CostContext,
): Promise<{ isContactSheet: boolean; reason: string; raw: string }> {
  try {
    const resp = await anthropicFetch(cost, "/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 150,
        system:
          "You are a strict visual classifier for social-media graphics. Output JSON only.",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: mimeType, data: imageB64 },
              },
              {
                type: "text",
                text:
                  `Classify this image:\n\n` +
                  `- "single" = ONE continuous composition filling the entire canvas. Like a magazine cover, an editorial poster, a single product shot, or a single illustration. One headline, one subject, one background.\n` +
                  `- "multi" = Divided into MULTIPLE visually distinct regions, each with its own headline/content/background/border. A contact sheet, storyboard, slide deck preview, comparison grid, or infographic with multiple sub-panels.\n\n` +
                  `If the image has 2+ visually distinct sections that each look like their own separate slide or card, it's "multi".\n\n` +
                  `Output exactly this JSON, nothing else:\n` +
                  `{"layout": "single" | "multi", "reason": "one short sentence"}`,
              },
            ],
          },
        ],
      }),
    });

    if (!resp.ok) {
      const t = await resp.text().catch(() => "");
      return { isContactSheet: false, reason: `validation API error ${resp.status}`, raw: t.slice(0, 200) };
    }

    const data = await resp.json();
    const text = data.content?.[0]?.text || "";
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { isContactSheet: false, reason: "no JSON in validation response", raw: text };

    const parsed = JSON.parse(match[0]);
    return {
      isContactSheet: parsed.layout === "multi",
      reason: parsed.reason || "unknown",
      raw: text,
    };
  } catch (e: any) {
    return { isContactSheet: false, reason: `validation threw: ${e.message}`, raw: "" };
  }
}

/**
 * A smaller copy of a full-size image for the frame check, made by the storage service's resizer: the image is stored
 * for a moment, read back resized (width 1024, JPEG), and removed. No decode here (the 8 Dec outage).
 */
async function shrinkForCheck(img: { b64: string; mime: string }): Promise<{ b64: string; mime: string }> {
  const base = Deno.env.get("SUPABASE_URL")!;
  const client = createClient(base, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const bin = atob(img.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const path = `frame-check/${crypto.randomUUID()}.${img.mime.includes("jpeg") ? "jpg" : "png"}`;
  const up = await client.storage.from("generated-media").upload(path, bytes, { contentType: img.mime });
  if (up.error) throw new Error(`store for the check: ${up.error.message}`);
  try {
    const res = await fetch(`${base}/storage/v1/render/image/public/generated-media/${path}?width=1024&quality=80`);
    if (!res.ok) throw new Error(`resized copy answered ${res.status}`);
    const out = new Uint8Array(await res.arrayBuffer());
    let binary = "";
    for (let i = 0; i < out.length; i++) binary += String.fromCharCode(out[i]);
    return { b64: btoa(binary), mime: res.headers.get("content-type") || "image/jpeg" };
  } finally {
    await client.storage.from("generated-media").remove([path]).catch(() => {});
  }
}

/** Claude Haiku looks at a person's AI photo: does the scene reach all four edges, and does it carry any writing? (frameCheck.ts) */
async function askFramed(imageB64: string, mimeType: string, cost: CostContext): Promise<FrameVerdict> {
  const resp = await anthropicFetch(cost, "/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 150,
      system: "You are a strict visual checker of finished images. Output JSON only.",
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: mimeType, data: imageB64 } }, { type: "text", text: FRAME_QUESTION }] }],
    }),
  });
  if (!resp.ok) throw new Error(`frame check answered ${resp.status}`);
  const data = await resp.json();
  return parseFrameVerdict(data.content?.[0]?.text || "");
}

/** Claude Haiku reads a person's designed card back: every word on it, and whether any object is broken. (cardCheck.ts) */
async function askCard(imageB64: string, mimeType: string, cost: CostContext): Promise<CardReading | null> {
  const resp = await anthropicFetch(cost, "/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 300,
      system: "You are a strict visual checker of finished images. Output JSON only.",
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: mimeType, data: imageB64 } }, { type: "text", text: CARD_QUESTION }] }],
    }),
  });
  if (!resp.ok) throw new Error(`card check answered ${resp.status}`);
  const data = await resp.json();
  return parseCardReading(data.content?.[0]?.text || "");
}

/**
 * Build a stripped-down POSITIVE-ONLY retry prompt for when validation
 * detected a contact sheet. No "don't" instructions — just one explicit
 * "render this single subject filling the canvas" directive. LLMs follow
 * positive instructions far more reliably than negative ones.
 */
function buildStrippedRetryPrompt(args: {
  originalBrief: string;
  aspectRatio: string;
  brandSynthesis: any;
}): string {
  // Take just the first non-empty sentence of the brief as the "subject".
  // Multi-concept briefs become collapsed to their first idea — by design.
  const cleanedBrief = args.originalBrief
    .replace(/^Headline:\s*/i, "")
    .replace(/\n+/g, " ")
    .trim();
  const firstSentence =
    cleanedBrief.match(/^[^.!?]+[.!?]/)?.[0]?.trim() ||
    cleanedBrief.slice(0, 240).trim();

  // Brand color hint without hex codes — pulled qualitatively from synthesis.
  const colorHint = (() => {
    const s = args.brandSynthesis || {};
    const fragments: string[] = [];
    if (s.color_usage) fragments.push(s.color_usage);
    if (s.color_palette_qualitative) fragments.push(s.color_palette_qualitative);
    return fragments.join(" ").slice(0, 240) || "use the brand's primary colors";
  })();

  return [
    `# RENDER A SINGLE EDITORIAL POSTER`,
    ``,
    `Render ONE single visual subject filling the entire ${args.aspectRatio} canvas, edge to edge.`,
    `Composition: a single subject dominates the frame, magazine-cover style. ONE headline. ONE supporting visual element. No panel borders, no internal section dividers, no slide labels.`,
    ``,
    `Subject: ${firstSentence}`,
    ``,
    `Color treatment: ${colorHint}. No hex codes or RGB values visible as text.`,
    ``,
    `Think of this output like a standalone Instagram cover or a single magazine cover — NOT a slide deck or contact sheet. The canvas contains exactly ONE composition with ONE focal point.`,
  ].join("\n");
}

Deno.serve(async (req) => {
  const requestStartedAt = Date.now();
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // This function runs with verify_jwt = false, so nothing checks the caller
    // unless it does so itself. It spends money on every call — a Gemini key,
    // or the team's Higgsfield credits — so it checks.
    const caller = await requireStaff(req);

    const {
      prompt,
      platform,
      format,
      brand_context,                  // legacy
      design_references,              // legacy
      brand_book_file_path,           // legacy
      client_context,                 // new — full structured context
      client_id,                      // new — lets the function read the brand itself
      client_name,
      post,                           // new — post-level brief
      slide_context,                  // new — { index, total } for carousels
      variant_angle,                  // new — creative angle override (Phase 6)
      reference_path,
      creative_plan_id, creative_frame_index = 0, creative_correction,
      render_text,                    // false → imagery only; the app types the words on top
      person_id,                      // opt-in: a thought leadership person's look (personLook.ts)
      headline,                       // person images only: the exact words in the image, or none (null) for a picture only
      variant_index,                  // person images only: the piece's place in the plan, which moves the references shown
      image_style,                    // person images only: "photo" for an AI photo in the person's photo style, else a designed card
    } = await req.json();

    if (!prompt && !post?.copy) {
      return jsonResp({ error: "Post copy or a prompt is required" }, 400);
    }
    if (person_id !== undefined && person_id !== null && (typeof person_id !== "string" || !person_id)) {
      return jsonResp({ error: "person_id must be a person's id" }, 400);
    }
    const personId: string | null = typeof person_id === "string" && person_id ? person_id : null;

    // Being staff is not the same as being allowed to spend on THIS client.
    // The sibling functions (run-report, identify-competitors, media-job-status)
    // all check the client too; these two generators only checked the role, so
    // any staff member could bill a design to a client they cannot open.
    // Checked before shipping that this locks nobody out: every company-scoped
    // profile holds the admin role, and can_access_client short-circuits on
    // is_admin, so can_write_client passes for all of them.
    const resolvedClientId = client_id || client_context?.client_id;
    if (resolvedClientId) await requireStaff(req, { writeClientId: resolvedClientId });
    // Who the image is for: the client checked above (a legacy call with no client is recorded as unattributed).
    const imageCost = (feature: string, executionId?: string): CostContext =>
      costCtx({ clientId: resolvedClientId ?? null, feature, actor: "user", userId: caller.userId, executionId });

    // Resolve the brand from the caller, falling back to the client row. A call
    // that arrives without context used to generate a perfectly generic image
    // and say nothing about it.
    const brandDb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    // A person's image: the person is loaded here, by id, and must belong to the client checked above.
    // A person with no look of their own leaves personLook null and gets a neutral style with no references (resolveBrand forPerson).
    let personLook: PersonLookInput | null = null;
    let personPhoto: PersonPhotoStyle | null = null;
    if (personId) {
      const found = await loadPersonLook(brandDb, personId, resolvedClientId ?? null);
      if ("error" in found) return jsonResp({ error: found.error }, 400);
      personLook = found.look;
      personPhoto = found.photo;
    }
    // An AI photo in the person's photo style takes none of the person's graphics as references and carries no words.
    const asPhoto = !!personId && image_style === "photo";
    const brand = await resolveBrandContext({
      supabase: brandDb,
      clientId: resolvedClientId,
      clientContext: client_context,
      platform: typeof platform === "string" ? platform : null,
      legacy: {
        brandIdentity: brand_context,
        designReferences: design_references,
        brandBookPath: brand_book_file_path,
      },
      person: personLook,
      forPerson: !!personId,
    });
    const footing = footingOf(brand);

    const resolvedBrand = brand.brandIdentity;
    // A person's image sees a few of the person's references, a different few for each piece (rotateReferences).
    let resolvedRefs: string[] = asPhoto ? [] : personId ? rotateReferences(brand.designReferences, Number.isFinite(Number(variant_index)) ? Number(variant_index) : 0) : brand.designReferences;
    const resolvedBrandBookPath: string | null = brand.brandBookPath;
    const resolvedSynthesis = brand.synthesis;
    const resolvedPillars = brand.pillars;
    const resolvedBriefText: string | null = brand.briefText;
    const resolvedBrandNotes: string | null = brand.brandNotes;
    const resolvedLanguages: string[] = brand.languages;
    const resolvedGeo: string[] = brand.geo;

    console.log("[generate-post-image] brand resolved:", {
      source: brand.source,
      footing: footing.strong ? "strong" : footing.weak ? "weak" : "none",
      gaps: footing.reasons,
      has_brand: !!resolvedBrand,
      ref_count: resolvedRefs.length,
      has_brand_book: !!resolvedBrandBookPath,
      has_synthesis: !!resolvedSynthesis,
      pillar_count: resolvedPillars.length,
      has_brief: !!resolvedBriefText,
    });

    // Thin or missing brand material does not stop the run — a draft beats a
    // refusal — but the caller is told so nobody mistakes generic art for
    // on-brand work, and is pointed at the fix.
    const brandAdvice = brandFootingAdvice(footing, client_name);

    // Every new composition sees real, post-relevant reference images. A
    // published post is evidence of the brand, never a canvas to repaint.
    // A person's image takes no creative plan (those stay with the calendar).
    const creative = creative_plan_id && !personId ? await loadCreativePlan(brandDb, creative_plan_id, resolvedClientId) : null;
    if (creative?.mode === 'video' || (creative && (!Number.isInteger(creative_frame_index) || !creative.plan.frames[creative_frame_index]))) throw new Error('Invalid image scene.');
    // The same status and message as before, with a stable code beside the message (callers never match on text).
    if (resolvedSynthesis?.reference_pipeline_version === 1 && !creative) return jsonResp({ error: V1_MESSAGE, code: REFERENCE_PIPELINE_V1 }, 500);
    if (creative) resolvedRefs = frameReferenceIndices(creative.plan.frames[creative_frame_index]).map((i:number) => creative.reference_paths[i]);

    // A person's image is always Gemini: inline and fast, inside the thought leadership job's wait.
    const backend: MediaBackend = personId ? "gemini" : await mediaBackendFor(brandDb, client_id || client_context?.client_id);
    console.log("[generate-post-image] backend:", backend);
    if(creative && backend==='higgsfield') {
      const attempt=creative_correction?1:0;
      const key={creative_plan_id:creative.id,creative_frame_index,creative_attempt:attempt};
      const {data:existing}=await brandDb.from('media_jobs').select('id,status').eq('client_id',resolvedClientId).contains('input',key).maybeSingle();
      if(existing) return jsonResp({job_id:existing.id,status:existing.status,rendered_by:'reference_creative'},202);
      const {data:row,error}=await brandDb.from('media_jobs').insert({client_id:resolvedClientId,kind:'image',provider:'higgsfield',created_by:caller.userId,status:'pending',input:key}).select('id').single();
      if(error) throw new Error('The image job could not be reserved. Reopen the design to resume it.');
      try {
        const {referenceUrls}=await resolveContextImageUrls({design_references:resolvedRefs},brandDb);
        if(referenceUrls.length!==resolvedRefs.length) throw new Error('The selected client references could not be opened.');
        const started=await startImageWithHiggsfield(brandDb,imageCost('post.image',row.id),creativeImagePrompt(creative.plan,creative_frame_index,typeof creative_correction==='string'?creative_correction:'',platformDesignSpec(platform,format)),imageAspectRatio(platform,format),referenceUrls);
        const {error:recordError}=await brandDb.from('media_jobs').update({request_id:started.jobId,model_path:started.model,status:'submitted'}).eq('id',row.id);
        if(recordError) throw new Error(`Image submitted as ${started.jobId} but recording failed. Do not resubmit.`);
      } catch(error) {
        await brandDb.from('media_jobs').update({status:'failed',error:error instanceof Error?error.message:'Image submission unavailable'}).eq('id',row.id);
        throw error;
      }
      return jsonResp({job_id:row.id,status:'running',rendered_by:'reference_creative'},202);
    }


    // ── The Gemini key (the paying desk reads it: env, then app_settings) ──
    if (backend === "gemini" && !(await hasKey("gemini"))) {
      return jsonResp(
        {
          error:
            "Gemini API key not configured. Add GEMINI_API_KEY to your Supabase environment secrets or add a row with key='gemini_api_key' to the app_settings table.",
        },
        400,
      );
    }

    // ── The reference images, read before the prompt: a person's image takes the shape of the person's own graphics ──
    const refImages: Array<{ mimeType: string; data: string; size: [number, number] | null }> = [];
    if (resolvedRefs.length > 0) {
      const storageClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      for (const ref of resolvedRefs.slice(0, 4)) {
        try {
          const { data: fileData } = await storageClient.storage.from("design-references").download(ref);
          if (fileData) {
            const uint8Array = new Uint8Array(await fileData.arrayBuffer());
            let binary = "";
            for (let i = 0; i < uint8Array.length; i++) {
              binary += String.fromCharCode(uint8Array[i]);
            }
            const ext = ref.split(".").pop()?.toLowerCase();
            refImages.push({ mimeType: ext === "png" ? "image/png" : "image/jpeg", data: btoa(binary), size: imageSize(uint8Array) });
          }
        } catch (e) {
          console.error("Failed to fetch design reference:", ref, e);
        }
      }
    }

    // ── Build the design prompt ──
    let aspectRatio = imageAspectRatio(platform, format);
    const personKind: "post" | "article" = /article/i.test(String(format || "")) ? "article" : "post";
    // 6 Dec 2026, owner: images "fully off-brand for that person". A card is the shape of the person's own graphics (Gilad's are square), a photo the shape of their photos.
    const personSpec = personId
      ? (() => {
        const base = platformDesignSpec(platform, format);
        return { ...base, aspect: personAspect({ kind: personKind, style: asPhoto ? "photo" : "card", refSizes: refImages.map((r) => r.size), photoAspect: personPhoto?.aspect ?? null, fallback: base.aspect }) };
      })()
      : null;
    if (personSpec) aspectRatio = personSpec.aspect;
    // Rules learned from this client's rejected designs, if any.
    // A person's image follows the person alone: the client's review rules are about the client's brand.
    const learnings = personId ? null : await loadDesignLearnings(brandDb, client_id || client_context?.client_id);
    // QA 2 Dec 2026, TL images: a person's image has its own prompt (personImagePrompt.ts), not the calendar's brand prompt.
    let designPrompt = creative ? creativeImagePrompt(creative.plan, creative_frame_index, typeof creative_correction === "string" ? creative_correction : "", platformDesignSpec(platform, format)) : personSpec && asPhoto ? buildPersonPhotoPrompt({
      concept: String(prompt || post?.copy || ""),
      kind: personKind,
      photo: personPhoto,
      spec: personSpec,
    }) : personSpec ? buildPersonImagePrompt({
      concept: String(prompt || post?.copy || ""),
      kind: personKind,
      headline: typeof headline === "string" && headline.trim() ? headline.trim() : null,
      synthesis: resolvedSynthesis,
      layout: variant_angle || null,
      spec: personSpec,
    }) : buildImagePrompt({
      basePrompt: prompt,
      noText: render_text === false,
      learnings,
      platform,
      format,
      brandIdentity: resolvedBrand,
      synthesis: resolvedSynthesis,
      pillars: resolvedPillars,
      briefText: resolvedBriefText,
      brandNotes: resolvedBrandNotes,
      languages: resolvedLanguages,
      geo: resolvedGeo,
      post,
      slideContext: slide_context,
      variantAngle: variant_angle || null,
    });
    if (personId) designPrompt = withNoPeopleRule(designPrompt);

    console.log("[generate-post-image] prompt (first 2000 chars):", designPrompt.slice(0, 2000));
    console.log("[generate-post-image] prompt total length:", designPrompt.length);

    // ── Fetch design reference images for multimodal input ──
    const contentParts: any[] = [];
    // What the request carries so far, as sent: the brand book is added only when it fits beside it.
    let encodedBytes = 0;

    if (refImages.length > 0) {
      contentParts.push({
        text: creative ? "These are the selected REAL CLIENT REFERENCES. Preserve their brand identity and design language while creating the new subject and composition specified below. Their campaign imagery and words must not be reused." :
          personId ? PERSON_REFERENCES_NOTE :
          "These are the client's own published designs. Match their visual SYSTEM exactly — the same layout zones, " +
          "the same colour fields in the same proportions, the same photographic treatment, the same placement of type — " +
          "so the new image looks like the same designer made it. Do not copy their photographs or their words; " +
          "do reproduce their system. Ignore any logo, monogram, watermark or lockup you see in them: this image has none.",
      });

      for (const img of refImages) {
        encodedBytes += img.data.length;
        contentParts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
      }

      contentParts.push({ text: "Now create a new design based on this brief:" });
    }

    // Attach the brand book file as an inline part. Gemini 3.1 supports inline PDF/PNG/JPG.
    if (resolvedBrandBookPath) {
      try {
        const storageClient = createClient(
          Deno.env.get("SUPABASE_URL")!,
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
        );
        const { data: fileData } = await storageClient.storage
          .from("brand-books")
          .download(resolvedBrandBookPath);

        if (fileData) {
          const arrayBuffer = await fileData.arrayBuffer();
          if (brandBookFitsRequest({ bytes: arrayBuffer.byteLength, imageLimited: false }, encodedBytes)) {
            const uint8Array = new Uint8Array(arrayBuffer);
            let binary = "";
            for (let i = 0; i < uint8Array.length; i++) {
              binary += String.fromCharCode(uint8Array[i]);
            }
            const base64 = btoa(binary);
            const ext = resolvedBrandBookPath.split(".").pop()?.toLowerCase();
            const mimeType =
              ext === "pdf"
                ? "application/pdf"
                : ext === "png"
                ? "image/png"
                : "image/jpeg";
            contentParts.push({
              text: "Canonical brand book — defer to it on color, typography, and overall identity:",
            });
            contentParts.push({ inlineData: { mimeType, data: base64 } });
          } else {
            console.warn("[generate-post-image] brand book does not fit the request, skipping");
          }
        }
      } catch (e) {
        console.error("[generate-post-image] brand book attach failed:", e);
      }
    }

    // Add the main design prompt
    contentParts.push({ text: designPrompt });

    // ── Render the image ──
    //
    // Two providers, one output shape: base64 bytes and a mime type. Nothing
    // below this block knows or cares which one ran.
    const geminiModel = "gemini-3.1-flash-image-preview";

    let imageB64: string | null = null;
    let imageMime: string | null = null;
    let textResponse: string | null = null;
    let renderedModel: string | null = null;

    /** One Gemini call. Returns the LAST inline image across all candidates. */
    async function callGemini(parts: any[]): Promise<{ b64: string | null; mime: string | null; text: string | null; raw: any }> {
      const response = await paid.fetch(imageCost("post.image"), "gemini", `/v1beta/models/${geminiModel}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseModalities: ["TEXT", "IMAGE"],
            imageConfig: { aspectRatio: aspectRatio, imageSize: "2K" },
          },
        }),
      });
      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        throw new Error(`Gemini API error: ${response.status} ${errorBody.slice(0, 300)}`);
      }
      const raw = await response.json();
      let b64: string | null = null;
      let mime: string | null = null;
      let text: string | null = null;
      for (const candidate of raw.candidates || []) {
        for (const part of candidate.content?.parts || []) {
          if (part.inlineData) {
            b64 = part.inlineData.data;
            mime = part.inlineData.mimeType || "image/png";
          }
          if (part.text) text = part.text;
        }
      }
      return { b64, mime, text, raw };
    }

    /**
     * A second attempt from a stripped prompt, with no references attached.
     * Used by the carousel contact-sheet retry, which must not silently stay
     * on Gemini when the client is on the other backend.
     */
    async function renderFromPromptAlone(promptText: string): Promise<{ b64: string; mime: string } | null> {
      if (backend === "higgsfield") {
        const again = await renderImageWithHiggsfield({
          supabase: brandDb,
          cost: imageCost("post.image"),
          prompt: promptText,
          aspectRatio,
          referenceUrls: [],
          budgetMs: 40_000,
        });
        return { b64: again.imageB64, mime: again.imageMime };
      }
      const out = await callGemini([{ text: promptText }]);
      return out.b64 && out.mime ? { b64: out.b64, mime: out.mime } : null;
    }

    let rawResult: any = null;
    if (backend === "higgsfield") {
      // Higgsfield takes references as signed https urls rather than inline
      // bytes, so the contentParts assembled above are not used on this path.
      const { referenceUrls, brandGroundingMissing } = await resolveContextImageUrls(
        {
          design_references: resolvedRefs,
          brand_book_file_path: resolvedBrandBookPath,
          design_style_synthesis: resolvedSynthesis,
        },
        brandDb,
      );
      if (brandGroundingMissing) {
        console.warn("[generate-post-image] brand book cannot cross to Higgsfield and there is no synthesis to stand in");
      }
      const rendered = await renderImageWithHiggsfield({
        supabase: brandDb,
        cost: imageCost("post.image"),
        prompt: designPrompt,
        aspectRatio,
        referenceUrls,
        // Single images have no in-function retry and can use more of the
        // 150-second request window. Reference imports consume part of this
        // budget; carousel slides still reserve time for their layout retry.
        budgetMs: Math.min(slide_context ? 80_000 : 115_000, Math.max(10_000, ANSWER_BY_MS - (Date.now() - requestStartedAt))),
      });
      imageB64 = rendered.imageB64;
      imageMime = rendered.imageMime;
      textResponse = rendered.textResponse;
      renderedModel = rendered.model;
      console.log("[generate-post-image] higgsfield rendered with", renderedModel, "credits before:", rendered.creditsBefore);
    } else {
      const out = await callGemini(contentParts);
      imageB64 = out.b64;
      imageMime = out.mime;
      textResponse = out.text;
      renderedModel = geminiModel;
      rawResult = out.raw;
    }

    if (!imageB64) {
      return jsonResp(
        {
          error: "No image generated. The model may have refused the prompt or returned text only.",
          details: textResponse || JSON.stringify(rawResult).slice(0, 500),
        },
        500,
      );
    }

    // ── Carousel single-slide validation + retry ──
    //
    // When this call is for ONE slide of an N-slide carousel and the brief is
    // rich enough to describe multiple concepts, Gemini sometimes composes a
    // contact sheet anyway. The previous "DO NOT" instructions weren't strong
    // enough — so now we VERIFY the output via Claude vision and, if it's a
    // contact sheet, retry once with a stripped-down positive-only prompt that
    // says "render ONE subject filling the canvas" without any multi-section
    // brief content.
    let wasRetried = false;
    let validationLayout: "single" | "multi" | "skipped" = "skipped";
    let validationReason = "";

    if (!creative && slide_context && imageB64 && imageMime) {
      // Validation needs an Anthropic key (the paying desk reads it: env, then app_settings).
      if (await hasKey("anthropic")) {
        const validation = await detectContactSheet(imageB64, imageMime, imageCost("post.image_check"));
        validationLayout = validation.isContactSheet ? "multi" : "single";
        validationReason = validation.reason;
        console.log(
          `[generate-post-image] carousel slide validation: layout=${validationLayout} reason="${validationReason}"`,
        );

        if (validation.isContactSheet) {
          console.warn("[generate-post-image] contact sheet detected — retrying with stripped prompt");
          const retryPrompt = buildStrippedRetryPrompt({
            originalBrief: prompt,
            aspectRatio,
            brandSynthesis: resolvedSynthesis,
          });
          console.log("[generate-post-image] retry prompt (first 600 chars):", retryPrompt.slice(0, 600));

          try {
            const again = await withinTime(() => renderFromPromptAlone(retryPrompt), ANSWER_BY_MS - (Date.now() - requestStartedAt));
            if (again) {
              imageB64 = again.b64;
              imageMime = again.mime;
              wasRetried = true;
              console.log("[generate-post-image] retry produced a new image");
            } else {
              console.warn("[generate-post-image] retry returned no image; keeping original");
            }
          } catch (e) {
            // The first image is imperfect, not unusable. Keep it.
            console.warn("[generate-post-image] retry failed; keeping original:", e instanceof Error ? e.message : e);
          }
        }
      } else {
        console.log("[generate-post-image] no Anthropic key — skipping carousel validation");
      }
    }

    // ── An AI photo of a person that came back framed (8 Dec 2026) or with writing on it (13 Dec 2026) is made once more (frameCheck.ts) ──
    let frameRetried = false;
    let frameReason = "";
    if (asPhoto && personSpec && !creative && imageB64 && imageMime && backend === "gemini" && (await hasKey("anthropic"))) {
      const promptPart = contentParts[contentParts.length - 1];
      const refilled = await refillFramed({
        image: { b64: imageB64, mime: imageMime },
        elapsedMs: () => Date.now() - requestStartedAt,
        check: async (img) => {
          const seen = await copyForCheck(img, shrinkForCheck);
          return askFramed(seen.b64, seen.mime, imageCost("post.image_check"));
        },
        rerender: async (verdict) => {
          // Measured now, after the check: the second image must be back before the caller gives up.
          return await withinTime(async () => {
            const out = await callGemini([...contentParts.slice(0, -1), { text: `${promptPart.text}\n\n${retryNotes(verdict)}` }]);
            return out.b64 && out.mime ? { b64: out.b64, mime: out.mime } : null;
          }, ANSWER_BY_MS - (Date.now() - requestStartedAt));
        },
      });
      imageB64 = refilled.image.b64;
      imageMime = refilled.image.mime;
      frameRetried = refilled.retried;
      frameReason = refilled.framed || refilled.writing ? refilled.reason : "";
      if (refilled.reason.startsWith("check failed")) console.warn(`[generate-post-image] frame check did not run: ${refilled.reason}`);
      if (refilled.framed || refilled.writing) console.warn(`[generate-post-image] person image came back ${[refilled.framed && "framed", refilled.writing && "with writing"].filter(Boolean).join(" and ")} (${refilled.reason}); made again: ${refilled.retried}`);
    }

    // ── A person's designed card is read back: the headline once and in order, and whole objects (14 Dec 2026, cardCheck.ts) ──
    if (!asPhoto && personSpec && !creative && imageB64 && imageMime && backend === "gemini" && (await hasKey("anthropic"))) {
      const promptPart = contentParts[contentParts.length - 1];
      const cardHeadline = typeof headline === "string" && headline.trim() ? headline.trim() : null;
      const reread = await rereadCard({
        image: { b64: imageB64, mime: imageMime },
        headline: cardHeadline,
        elapsedMs: () => Date.now() - requestStartedAt,
        read: async (img) => {
          const seen = await copyForCheck(img, shrinkForCheck);
          return askCard(seen.b64, seen.mime, imageCost("post.image_check"));
        },
        rerender: async (notes) => {
          return await withinTime(async () => {
            const out = await callGemini([...contentParts.slice(0, -1), { text: `${promptPart.text}\n\n${notes}` }]);
            return out.b64 && out.mime ? { b64: out.b64, mime: out.mime } : null;
          }, ANSWER_BY_MS - (Date.now() - requestStartedAt));
        },
      });
      imageB64 = reread.image.b64;
      imageMime = reread.image.mime;
      if (reread.retried) frameRetried = true;
      if (reread.faults && (reread.faults.words || reread.faults.broken)) {
        frameReason = reread.reason;
        console.warn(`[generate-post-image] person card came back wrong (${reread.reason}); made again: ${reread.retried}`);
      }
      if (reread.reason.startsWith("check failed")) console.warn(`[generate-post-image] card check did not run: ${reread.reason}`);
    }

    const imageUrl = `data:${imageMime};base64,${imageB64}`;

    return jsonResp({
      image_url: imageUrl,
      reference_preview_url: creative ? (await brandDb.storage.from("design-references").createSignedUrl(resolvedRefs[0],3600)).data?.signedUrl : null,
      creative_plan_id: creative?.id,
      creative_frame_index: creative ? creative_frame_index : null,
      expected_text: creative?.plan.frames[creative_frame_index].headline,
      reference_path: null,
      template_regions: null,
      template_headline: null,
      revised_prompt: textResponse,
      // Diagnostics so the frontend can show "this slide was auto-fixed" etc.
      was_retried: wasRetried || frameRetried,
      frame_reason: frameReason || null,
      validation_layout: validationLayout,
      validation_reason: validationReason,
      brand_footing: footing.strong ? "strong" : footing.weak ? "weak" : "none",
      brand_advice: brandAdvice,
      rendered_by: creative ? "reference_creative" : backend,
      model: renderedModel,
    });
  } catch (err: any) {
    if (err instanceof AuthzError) return jsonResp({ error: err.message }, err.status);
    if (err instanceof HiggsfieldError) return jsonResp({ error: err.message }, 502);
    return jsonResp({ error: err.message }, 500);
  }
});

function jsonResp(body: any, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
