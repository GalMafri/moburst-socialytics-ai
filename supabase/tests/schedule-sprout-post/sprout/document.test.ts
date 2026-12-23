// @vitest-environment node
import { describe, expect, it } from "vitest";
import { documentTitle, documentTitleOf } from "../../../functions/_shared/sprout/publishRules";
import { carouselPdf, DocumentNotMade, documentFileName } from "../../../functions/schedule-sprout-post/sprout/document";

const SLIDES = ["https://p.supabase.co/storage/v1/object/public/generated-media/c1/a.png", "https://p.supabase.co/storage/v1/object/public/generated-media/c1/b.png"];

function admin() {
  const signed: string[] = [];
  const bucket = {
    createSignedUploadUrl: async (path: string) => { signed.push(path); return { data: { signedUrl: `https://p.supabase.co/storage/v1/object/upload/sign/${path}?token=t` }, error: null }; },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://p.supabase.co/storage/v1/object/public/generated-media/${path}` } }),
  };
  return { signed, db: { rpc: async () => ({ data: "5f0c2f6e-8a1b-4c3d-9e2f-1a2b3c4d5e6f", error: null }), storage: { from: () => bucket } } };
}
const service = (status: number, body: unknown) => {
  const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => { asked.push({ url, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  return { asked, deps: { fetchImpl, sleep: async () => {} } };
};

describe("carouselPdf", () => {
  it("has the picture service make the PDF in the client's folder and gives its address, the same one for the same slides", async () => {
    const { asked, deps } = service(200, { ok: true, result: { pages: [], bytes: 9 }, ms: 1 });
    const { db, signed } = admin();
    const ask = { clientId: "c1", slides: SLIDES, title: "Three things we changed" };
    const url = await carouselPdf(db, ask, deps);
    expect(url).toMatch(/\/generated-media\/c1\/sprout-documents\/[0-9a-f]{24}\/three-things-we-changed\.pdf$/);
    expect(asked[0].url).toMatch(/\/api\/picture\/slides$/);
    expect(asked[0].body).toMatchObject({ slides: SLIDES, title: "Three things we changed" });
    expect(await carouselPdf(db, ask, deps)).toBe(url);
    expect(await carouselPdf(db, { ...ask, slides: [...SLIDES].reverse() }, deps)).not.toBe(url);
    expect(signed).toHaveLength(3);
  });

  it("says whether it is worth trying again when the PDF is not made", async () => {
    const busy = service(503, { ok: false, reason: "A picture could not be read from storage." });
    await expect(carouselPdf(admin().db, { clientId: "c1", slides: SLIDES, title: "t" }, busy.deps)).rejects.toMatchObject({ again: true });
    const refused = service(200, { ok: false, reason: "The file is not a picture that can be read." });
    const error = await carouselPdf(admin().db, { clientId: "c1", slides: SLIDES, title: "t" }, refused.deps).catch((e) => e);
    expect(error).toBeInstanceOf(DocumentNotMade);
    expect(error).toMatchObject({ again: false });
  });
});

describe("the document's title and file name", () => {
  it("is the copy's first line in words, cut at a word", () => {
    expect(documentTitle("\n#Tips https://x.co/a\nWhat good looks like #Growth\nMore")).toBe("What good looks like");
    expect(documentTitle("")).toBe("Carousel");
    const long = documentTitle("word ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.endsWith("word")).toBe(true);
  });
  it("is the first sentence alone when the line has more than one, with its question or exclamation mark", () => {
    expect(documentTitle("Fix the store listing before you buy more installs! Here is how.\nMore")).toBe("Fix the store listing before you buy more installs!");
    expect(documentTitle("We changed three things this quarter. The first one surprised us.")).toBe("We changed three things this quarter");
  });
  it("is the person's own when they wrote one, on one line and no longer than Sprout takes", () => {
    expect(documentTitleOf("  Q4 paid social\nplaybook ", "The copy")).toBe("Q4 paid social playbook");
    expect(documentTitleOf("   ", "The copy of the post")).toBe("The copy of the post");
    expect(documentTitleOf("x".repeat(300), "The copy")).toHaveLength(200);
  });
  it("is a plain name", () => {
    expect(documentFileName("Crème brûlée: 5 ways we don't lose")).toBe("creme-brulee-5-ways-we-dont-lose.pdf");
    expect(documentFileName("שלום עולם")).toBe("carousel.pdf");
  });
});
