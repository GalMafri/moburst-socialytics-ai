// @vitest-environment node
// generate-post-image's opt-in person look (spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.7).
//
//   - resolveBrandContext without a person returns exactly what it returned
//     before the change, for a fixed client row (pinned below from the code
//     as it was), so the calendar's calls are untouched;
//   - with a person, the person's synthesis and only the person's reference
//     paths are used, the brand book is dropped, everything else stays;
//   - loadPersonLook refuses a person of another client;
//   - generate-post-image takes person_id only as an opt-in: the person path
//     (load, Gemini, the no-people rule, no creative plan) runs only when
//     person_id is sent, and its first-pipeline refusal gains a stable code.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveBrandContext } from "../../functions/generate-post-image/design-prompts/resolveBrand.ts";
import { loadPersonLook, NO_PEOPLE_RULE, REFERENCE_PIPELINE_V1, withNoPeopleRule } from "../../functions/_shared/design-prompts/personLook.ts";

const ROW = {
  brand_identity: { visual_style: "Bold flat colour", font_family: "Inter" },
  design_references: ["c1/manual-1.png", "c1/manual-2.jpg"],
  harvested_design_references: [{ path: "c1/harvest-1.png", platform: "LinkedIn" }, { path: "c1/harvest-2.png", platform: "Instagram" }],
  brand_book_file_path: "c1/book.pdf",
  content_pillars: [{ name: "Security", description: "Practical security" }],
  brief_text: "Acme sells incident response.",
  brand_notes: "Never use red.",
  geo: "US, UK",
  language: "English",
  design_style_synthesis: { color_usage: "Navy fields with one orange accent", typography: "Heavy sans headlines", synthesized_at: "2026-11-01T00:00:00Z", source_count: 4 },
};
const clientsDb = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ROW, error: null }) }) }) }) };

/** What resolveBrandContext returned for ROW before person looks existed (captured from the unchanged code). */
const TODAY = {
  brandIdentity: { visual_style: "Bold flat colour", font_family: "Inter" },
  synthesis: { color_usage: "Navy fields with one orange accent", typography: "Heavy sans headlines", synthesized_at: "2026-11-01T00:00:00Z", source_count: 4 },
  designReferences: ["c1/manual-1.png", "c1/manual-2.jpg", "c1/harvest-1.png", "c1/harvest-2.png"],
  brandBookPath: "c1/book.pdf",
  pillars: [{ name: "Security", description: "Practical security" }],
  briefText: "Acme sells incident response.",
  brandNotes: "Never use red.",
  languages: ["English"],
  geo: ["US", "UK"],
  source: "database",
};

const LOOK_SYNTHESIS = { color_usage: "Black and white with one yellow highlight", layout_patterns: "Big quote cards", synthesized_at: "2026-11-20T00:00:00Z", source_count: 2 };

describe("resolveBrandContext without a person (the calendar's path)", () => {
  it("returns exactly what it did before for a fixed client row", async () => {
    expect(await resolveBrandContext({ supabase: clientsDb, clientId: "c1", platform: "LinkedIn" })).toEqual(TODAY);
  });

  it("keeps the caller's brand book over the row's, as before", async () => {
    const out = await resolveBrandContext({ supabase: clientsDb, clientId: "c1", platform: "LinkedIn", clientContext: { design_references: ["caller.png"], brand_book_file_path: "caller-book.pdf" } });
    expect(out).toEqual({ ...TODAY, brandBookPath: "caller-book.pdf" });
  });

  it("is the same with person null or undefined", async () => {
    expect(await resolveBrandContext({ supabase: clientsDb, clientId: "c1", platform: "LinkedIn", person: null })).toEqual(TODAY);
    expect(await resolveBrandContext({ supabase: clientsDb, clientId: "c1", platform: "LinkedIn", person: undefined })).toEqual(TODAY);
  });
});

describe("resolveBrandContext with a person look", () => {
  const person = { synthesis: LOOK_SYNTHESIS, referencePaths: ["c1/people/p1/look-1-a.png", "c1/people/p1/look-1-b.png"] };

  it("uses the person's synthesis and only the person's reference paths, drops the brand book, keeps the rest", async () => {
    const out = await resolveBrandContext({ supabase: clientsDb, clientId: "c1", platform: "LinkedIn", person });
    expect(out).toEqual({ ...TODAY, synthesis: LOOK_SYNTHESIS, designReferences: person.referencePaths, brandBookPath: null });
  });

  it("ignores references and a brand book the caller sends", async () => {
    const out = await resolveBrandContext({
      supabase: clientsDb, clientId: "c1", platform: "LinkedIn", person,
      clientContext: { design_references: ["caller.png"], brand_book_file_path: "caller-book.pdf", design_style_synthesis: { color_usage: "Caller" } },
      legacy: { designReferences: ["legacy.png"], brandBookPath: "legacy-book.pdf" },
    });
    expect(out.designReferences).toEqual(person.referencePaths);
    expect(out.synthesis).toEqual(LOOK_SYNTHESIS);
    expect(out.brandBookPath).toBeNull();
  });
});

type PersonRow = { id: string; client_id: string; look: unknown };
function peopleDb(rows: PersonRow[]) {
  const asked: Array<{ table: string; column: string; value: unknown }> = [];
  return {
    asked,
    db: {
      from: (table: string) => ({
        select: () => ({
          eq: (column: string, value: unknown) => {
            asked.push({ table, column, value });
            return { maybeSingle: async () => ({ data: rows.find((r) => r.id === value) ?? null, error: null }) };
          },
        }),
      }),
    },
  };
}

describe("loadPersonLook", () => {
  const LOOK = { synthesis: LOOK_SYNTHESIS, reference_paths: ["c1/people/p1/look-1-a.png", 7, "", "c1/people/p1/look-1-b.png"] };

  it("reads the person by id and gives their look, with only string reference paths", async () => {
    const { db, asked } = peopleDb([{ id: "p1", client_id: "c1", look: LOOK }]);
    expect(await loadPersonLook(db, "p1", "c1")).toEqual({ look: { synthesis: LOOK_SYNTHESIS, referencePaths: ["c1/people/p1/look-1-a.png", "c1/people/p1/look-1-b.png"] } });
    expect(asked).toEqual([{ table: "tl_people", column: "id", value: "p1" }]);
  });

  it("gives no look for a person without one (the company's look is used)", async () => {
    const { db } = peopleDb([{ id: "p1", client_id: "c1", look: null }, { id: "p2", client_id: "c1", look: { synthesis: null, reference_paths: [] } }]);
    expect(await loadPersonLook(db, "p1", "c1")).toEqual({ look: null });
    expect(await loadPersonLook(db, "p2", "c1")).toEqual({ look: null });
  });

  it("refuses a person of another client, an unknown person and a call with no client", async () => {
    const { db } = peopleDb([{ id: "p1", client_id: "c2", look: LOOK }]);
    expect(await loadPersonLook(db, "p1", "c1")).toEqual({ error: expect.any(String) });
    expect(await loadPersonLook(db, "nobody", "c1")).toEqual({ error: expect.any(String) });
    expect(await loadPersonLook(db, "p1", null)).toEqual({ error: expect.any(String) });
  });
});

describe("the no-people rule", () => {
  it("is added to the prompt", () => {
    expect(NO_PEOPLE_RULE).toMatch(/no realistic people, faces or events/i);
    const out = withNoPeopleRule("Design a cover.");
    expect(out.startsWith("Design a cover.")).toBe(true);
    expect(out).toContain(NO_PEOPLE_RULE);
  });
});

describe("generate-post-image takes person_id as an opt-in", () => {
  const src = readFileSync("supabase/functions/generate-post-image/index.ts", "utf8");

  it("loads the person only when person_id is sent, and answers 400 when it is refused", () => {
    expect(src).toMatch(/person_id/);
    expect(src).toMatch(/if \(personId\) \{[\s\S]{0,300}loadPersonLook\(brandDb, personId, resolvedClientId/);
    expect(src).toMatch(/"error" in found\) return jsonResp\(\{ error: found\.error \}, 400\)/);
    expect(src).toMatch(/person: personLook/);
  });

  it("keeps the client's backend and creative plans for calls without a person; a person call is Gemini with the no-people rule", () => {
    expect(src).toMatch(/const backend: MediaBackend = personId \? "gemini" : await mediaBackendFor\(brandDb, client_id \|\| client_context\?\.client_id\)/);
    expect(src).toMatch(/const creative = creative_plan_id && !personId \? await loadCreativePlan\(brandDb, creative_plan_id, resolvedClientId\) : null/);
    expect(src).toMatch(/if \(personId\) designPrompt = withNoPeopleRule\(designPrompt\)/);
  });

  it("refuses a first-pipeline client with the same status and message, plus a stable code", () => {
    expect(REFERENCE_PIPELINE_V1).toBe("reference_pipeline_v1");
    expect(src).toContain("Prepare a new creative direction from the client’s social references before rendering.");
    expect(src).toMatch(/reference_pipeline_version === 1 && !creative\) return jsonResp\(\{ error: V1_MESSAGE, code: REFERENCE_PIPELINE_V1 \}, 500\)/);
  });
});
