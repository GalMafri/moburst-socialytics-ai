// @vitest-environment node
// D8-01: generate-post-image reads the brand book path the CALLER sends (legacy brand_book_file_path or
// client_context.brand_book_file_path) in preference to the client's own, then downloads it with the service role.
// A staff user who may write client A can name a file in client B's folder.
import { describe, expect, it } from "vitest";
import { resolveBrandContext } from "../../functions/generate-post-image/design-prompts/resolveBrand.ts";

const ROW = { brand_identity: null, design_references: [], harvested_design_references: [], brand_book_file_path: "clientA/book.pdf", content_pillars: [], brief_text: null, brand_notes: null, geo: "", language: "", design_style_synthesis: null };
const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ROW, error: null }) }) }) }) };

describe("D8-01 brand book path", () => {
  it("is the client's own, never a path another client's folder", async () => {
    const r = await resolveBrandContext({ supabase: db, clientId: "clientA", legacy: { brandBookPath: "clientB/secret-strategy.pdf" } });
    expect(r.brandBookPath).toBe("clientA/book.pdf");
  });
});

describe("D8-01 brand book path, no client row", () => {
  it("is none when the client row cannot be read, not the caller's path", async () => {
    const none = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) };
    const r = await resolveBrandContext({ supabase: none, clientId: "clientA", clientContext: { brand_book_file_path: "clientB/x.pdf" } });
    expect(r.brandBookPath).toBeNull();
  });
});
