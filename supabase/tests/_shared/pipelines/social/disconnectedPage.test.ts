// @vitest-environment node
// Live check 8 Dec 2026: a page that left the agency's Sprout account made Sprout refuse every read naming it,
// and the monthly report's reads failed whole. The reader leaves the page out of each read and reads the rest.
import { describe, expect, it } from "vitest";
import { sproutReader, sproutRequests } from "../../../../functions/_shared/pipelines/social/providers";

const setup = { profile_ids: [1, 2, 3], current_month_start: "2026-11-01", current_month_end: "2026-11-30", previous_month_start: "2026-10-01", previous_month_end: "2026-10-31" };

describe("the monthly report's Sprout reader with one page gone", () => {
  it("reads every read of the report without the refused page, asking Sprout for it once", async () => {
    const asked: string[] = [];
    const fetchImpl = async (_u: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      asked.push(body.filters[0]);
      if (/\b2\b/.test(body.filters[0])) return new Response('{"error":"Unauthorized customer profile IDs in request: [2]"}', { status: 403 });
      return new Response(JSON.stringify({ data: [{ ok: 1 }], paging: { current_page: 1, total_pages: 1 } }), { status: 200 });
    };
    const reader = sproutReader({ customerId: "c", token: async () => "t", fetchImpl: fetchImpl as never, sleep: async () => {} });
    const reqs = sproutRequests(setup, { timezone: "UTC" });
    for (const k of ["current", "posts", "previous", "previous_posts"] as const) {
      expect(await reader.pages(reqs[k].path, reqs[k].body)).toHaveLength(1);
    }
    expect(asked).toEqual(["customer_profile_id.eq(1, 2, 3)", "customer_profile_id.eq(1, 3)", "customer_profile_id.eq(1, 3)", "customer_profile_id.eq(1, 3)", "customer_profile_id.eq(1, 3)"]);
  });
  it("reads as no rows when every page is gone, and still fails on another refusal", async () => {
    const gone = async () => new Response('{"error":"Unauthorized customer profile IDs in request: [1, 2, 3]"}', { status: 403 });
    const r = sproutReader({ customerId: "c", token: async () => "t", fetchImpl: gone as never, sleep: async () => {} });
    expect(await r.pages("posts", sproutRequests(setup, { timezone: "UTC" }).posts.body)).toEqual([]);
    const bad = sproutReader({ customerId: "c", token: async () => "t", fetchImpl: (async () => new Response("no", { status: 500 })) as never, sleep: async () => {} });
    await expect(bad.pages("posts", sproutRequests(setup, { timezone: "UTC" }).posts.body)).rejects.toThrow("answered 500");
  });
});
