// @vitest-environment node
// Live check 8 Dec 2026: a page that left the agency's Sprout account makes Sprout refuse every read that names it.
// Every Sprout read that sends profile ids leaves such pages out, reads the rest and names the ones left out.
import { describe, expect, it } from "vitest";
import { listFollowerLocations } from "../../../functions/_shared/sprout/audience";
import { listBrandPosts, listOwnedPostRows } from "../../../functions/_shared/sprout/posts";
import { readLeavingOutRefused, refusedProfileIds } from "../../../functions/_shared/sprout/refused";

const SINCE = new Date("2026-08-04T06:00:00Z");
const UNTIL = new Date("2026-11-02T06:00:00Z");
const named = (body: any): string[] => String(body.filters[0]).match(/\(([^)]*)\)/)![1].split(",").map((s) => s.trim());

/** A Sprout that no longer has the pages in `gone`. */
function sprout(gone: string[]) {
  const asked: string[][] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const ids = named(body);
    asked.push(ids);
    const bad = ids.filter((i) => gone.includes(i));
    if (bad.length) return new Response(`{"error":"Unauthorized customer profile IDs in request: [${bad.join(", ")}]"}`, { status: 403 });
    return new Response(JSON.stringify({ data: ids.map((i) => ({ text: "t", customer_profile_id: i, dimensions: { customer_profile_id: i } })), paging: { current_page: 1, total_pages: 1 } }));
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

describe("refusedProfileIds", () => {
  it("reads the ids of a 403 and nothing from any other answer", () => {
    expect(refusedProfileIds(403, "Unauthorized customer profile IDs in request: [1, 22]")).toEqual([1, 22]);
    expect(refusedProfileIds(500, "Unauthorized customer profile IDs in request: [1]")).toEqual([]);
    expect(refusedProfileIds(403, "forbidden")).toEqual([]);
  });
});

describe("readLeavingOutRefused", () => {
  it("never reads the same refused page twice and gives no result when none is left", async () => {
    const r = await readLeavingOutRefused([1, 2], async (live) => {
      throw (await import("../../../functions/_shared/sprout/refused")).refusedProfiles(403, `Unauthorized customer profile IDs in request: [${live.join(", ")}]`, "x");
    });
    expect(r.result).toBeNull();
    expect(r.refused.sort()).toEqual(["1", "2"]);
  });
  it("throws an answer that does not name a page it sent", async () => {
    await expect(readLeavingOutRefused([1], async () => { throw (await import("../../../functions/_shared/sprout/refused")).refusedProfiles(403, "Unauthorized customer profile IDs in request: [9]", "x"); })).rejects.toThrow("x");
  });
});

describe("the shared Sprout readers with one page gone", () => {
  it("posts: the rest are read and the left-out page is named", async () => {
    const { asked, fetchImpl } = sprout(["2"]);
    const left: string[][] = [];
    const posts = await listBrandPosts(["1", "2", "3"], { since: SINCE, until: UNTIL, fetchImpl, token: async () => "t", sleep: async () => {}, onRefused: (ids) => left.push(ids) });
    expect(posts.map((p) => p.profile_id)).toEqual(["1", "3"]);
    expect(asked).toEqual([["1", "2", "3"], ["1", "3"]]);
    expect(left).toEqual([["2"]]);
  });
  it("owned post rows: the same", async () => {
    const { fetchImpl } = sprout(["2"]);
    const rows = await listOwnedPostRows(["1", "2"], { since: SINCE, until: UNTIL, fetchImpl, token: async () => "t", sleep: async () => {} });
    expect(rows.map((r) => r.customer_profile_id)).toEqual(["1"]);
  });
  it("posts: every page gone reads as no posts", async () => {
    const { fetchImpl } = sprout(["1", "2"]);
    expect(await listBrandPosts(["1", "2"], { since: SINCE, until: UNTIL, fetchImpl, token: async () => "t", sleep: async () => {} })).toEqual([]);
  });
  it("follower locations: the rest are read", async () => {
    const { asked, fetchImpl } = sprout(["2"]);
    const rows = await listFollowerLocations(["1", "2"], { since: SINCE, until: UNTIL, fetchImpl, token: async () => "t" });
    expect(rows).toHaveLength(1);
    expect(asked).toEqual([["1", "2"], ["1"]]);
  });
});
