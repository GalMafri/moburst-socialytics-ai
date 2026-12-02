// @vitest-environment node
// More companies proposed for a set whose proposals are used up
// (competitorSwap.ts): the same identification, told which companies to
// leave out, and never giving back one already in the set (by name or by
// website) or the client itself. What is left, with a website that answers,
// is added to the same set unselected.
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../support/lifecycleFakeDb";

const seen = vi.hoisted(() => ({ text: "", prompts: [] as string[] }));
vi.mock("../../../functions/_shared/anthropic.ts", () => ({
  anthropicMessages: async (a: { body: { messages: Array<{ content: string }> } }) => {
    seen.prompts.push(a.body.messages[0].content);
    return { text: seen.text, stopReason: "end_turn" };
  },
}));
const { proposeMoreCompetitors } = await import("../../../functions/_shared/competitive/identify");
afterEach(() => { vi.unstubAllGlobals(); seen.prompts = []; });

const page = () => new Response(`<html><body>${"an online advice service ".repeat(20)}</body></html>`, { status: 200, headers: { "content-type": "text/html" } });
const cost = { tool: "socialytics", clientId: "c1", feature: "competitors.identify", actor: "schedule" } as never;

describe("proposeMoreCompetitors", () => {
  it("leaves out what the set holds and the client, and adds the rest to the same set unselected", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => page()));
    seen.text = '{"name":"JustAnswer","website_url":"https://www.justanswer.com","rationale":"r","similarity_score":0.95},' +
      '{"name":"Talk Space Inc","website_url":"https://talkspace.com/start","rationale":"r","similarity_score":0.9},' +
      '{"name":"Buzznow","website_url":"https://buzznow.com","rationale":"r","similarity_score":0.88},' +
      '{"name":"Wellnest","website_url":"https://wellnest.com","rationale":"r","similarity_score":0.8},' +
      '{"name":"Calmly","website_url":"https://calmly.io","rationale":"r","similarity_score":0.7}]}';
    const db = fakeDb({ competitors: [] });
    const exclude = [{ name: "JustAnswer", website_url: "https://justanswer.com" }, { name: "Talkspace", website_url: "https://www.talkspace.com" }, { name: "HearMe", website_url: null }];
    const out = await proposeMoreCompetitors(db, { id: "c1", name: "Buzznow", website_url: "https://buzznow.com" }, "set1", cost, { exclude });
    expect(out.added).toBe(2);
    expect(db.tables.competitors.map((c) => [c.set_id, c.client_id, c.name, c.is_selected, c.source])).toEqual([
      ["set1", "c1", "Wellnest", false, "ai"],
      ["set1", "c1", "Calmly", false, "ai"],
    ]);
    // The model is told what to leave out.
    expect(seen.prompts[0]).toContain("JustAnswer, Talkspace, HearMe");
  });

  it("adds nothing, and makes no set, when nothing new is proposed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => page()));
    seen.text = '{"name":"JustAnswer","website_url":"https://www.justanswer.com","rationale":"r","similarity_score":0.95}]}';
    const db = fakeDb({ competitors: [], competitor_sets: [] });
    const out = await proposeMoreCompetitors(db, { id: "c1", name: "Buzznow", website_url: null }, "set1", cost, { exclude: [{ name: "JustAnswer", website_url: null }], postsText: "[Instagram] Ask an expert now" });
    expect(out.added).toBe(0);
    expect(db.tables.competitors).toEqual([]);
    expect(db.tables.competitor_sets).toEqual([]);
  });
});
