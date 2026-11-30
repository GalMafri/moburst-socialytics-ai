// supabase/functions/_shared/media/imageEdit.ts
//
// One edit by the OpenAI image model: the given images and prompt, an
// optional mask, answered as a PNG at exactly the size asked for. Used by the
// design worker (designs and their cleanups) and the video worker (the kit).
// It goes through the paying desk, which adds the OpenAI key (no key is a
// FINAL error, ProviderKeyMissing, as it always was) and records the cost
// against `cost`.

import { decode as base64Decode } from "https://deno.land/std@0.168.0/encoding/base64.ts";
import { pngSize } from "../canva/jobs.ts";
import type { CostContext } from "../cost/context.ts";
import { paid } from "../paid/index.ts";
import { ModelBusy, ModelRefused } from "./modelBusy.ts";

export { ModelBusy, ModelRefused };

export const OPENAI_IMAGE_MODEL = "gpt-image-2.5-flare";

export async function imageEdit(cost: CostContext, images: { bytes: Uint8Array; name: string }[], prompt: string, size: [number, number], mask?: Uint8Array): Promise<Uint8Array> {
  const form = new FormData();
  form.append("model", OPENAI_IMAGE_MODEL);
  form.append("size", `${size[0]}x${size[1]}`);
  form.append("quality", "high");
  // Every edit is a finished picture or a step toward one: never see-through. Left to "auto", the model returned a
  // Bader Law design with 29% of it transparent, which the cleanup turned black (30 Nov 2026).
  form.append("background", "opaque");
  form.append("n", "1");
  for (const im of images) {
    const type = /\.png$/i.test(im.name) ? "image/png" : /\.webp$/i.test(im.name) ? "image/webp" : "image/jpeg";
    form.append("image[]", new Blob([im.bytes as unknown as BlobPart], { type }), im.name);
  }
  if (mask) form.append("mask", new Blob([mask as unknown as BlobPart], { type: "image/png" }), "mask.png");
  form.append("prompt", prompt);
  const resp = await paid.fetch(cost, "openai", "/v1/images/edits", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(360_000),
  });
  const text = await resp.text();
  if (resp.status === 429 || resp.status >= 500) throw new ModelBusy(`Image model ${resp.status}: ${text.slice(0, 200)}`);
  // A 4xx that is not the rate limit: the model refused this request as it was asked (media/modelBusy.ts, ModelRefused).
  if (resp.status >= 400 && resp.status < 500) throw new ModelRefused(resp.status, `Image model ${resp.status}: ${text.slice(0, 300)}`);
  if (!resp.ok) throw new Error(`Image model ${resp.status}: ${text.slice(0, 300)}`);
  const b64 = JSON.parse(text)?.data?.[0]?.b64_json;
  if (!b64) throw new Error("The image model returned no image.");
  const bytes = base64Decode(b64);
  const [w, h] = pngSize(bytes, "The image model's answer");
  if (w !== size[0] || h !== size[1]) throw new Error(`The image model answered at ${w}x${h}; ${size[0]}x${size[1]} was asked for.`);
  return bytes;
}
