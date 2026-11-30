// @vitest-environment node
// Bader Law, 30 Nov 2026: an edit left to background "auto" came back 29% transparent, and the cleanup turned
// those parts black. Every edit asks for an opaque picture.
import { describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ form: null as FormData | null }));
// The PNG the fake answer carries, as the Deno decoder would give it back: a header of 64 x 32.
vi.mock("https://deno.land/std@0.168.0/encoding/base64.ts", () => ({
  decode: () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 64, 0, 0, 0, 32, 8, 6, 0, 0, 0]),
  encode: () => "",
}));
vi.mock("../../../functions/_shared/paid/index.ts", () => ({
  paid: {
    fetch: async (_cost: unknown, _provider: string, _path: string, init: { body: FormData }) => {
      sent.form = init.body;
      return new Response(JSON.stringify({ data: [{ b64_json: "png" }] }), { status: 200 });
    },
  },
}));

import { imageEdit } from "../../../functions/_shared/media/imageEdit";

describe("an image edit", () => {
  it("asks for an opaque picture", async () => {
    await imageEdit({} as never, [{ bytes: new Uint8Array([1]), name: "canvas.png" }], "a design", [64, 32]);
    expect(sent.form?.get("background")).toBe("opaque");
    expect(sent.form?.get("size")).toBe("64x32");
  });
});
