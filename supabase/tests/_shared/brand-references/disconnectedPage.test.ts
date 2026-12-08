// @vitest-environment node
// Live check 8 Dec 2026: a page that left the agency's Sprout account makes Sprout refuse every read naming it.
// The design discovery's post read, the video references' and the onboarding fields check leave it out and read the rest.
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveCheckIO } from "../../../functions/_shared/brand-references/discover";
import { discoverVideoReferences } from "../../../functions/design-request/brand-references/videos";
import { onboardingFieldsCheck } from "../../../functions/run-scheduled-jobs/fieldsCheck";
import { fakeDb } from "../../support/lifecycleFakeDb";

const asked: string[] = [];
/** A Sprout that no longer has page 2. */
const fakeFetch = async (url: string, init: { body?: string } = {}) => {
  if (String(url).includes("identity.sproutsocial.com")) return new Response(JSON.stringify({ access_token: "t" }));
  const body = init.body ? JSON.parse(init.body) : {};
  const f: string | undefined = body.filters?.[0];
  if (f) asked.push(f.replace(/\s/g, ""));
  if (f && /\b2\b/.test(f)) return new Response('{"error":"Unauthorized customer profile IDs in request: [2]"}', { status: 403 });
  if (String(url).endsWith("/metadata/customer")) return new Response(JSON.stringify({ data: [] }));
  return new Response(JSON.stringify({ data: [], paging: { current_page: 1, total_pages: 1 } }));
};
afterEach(() => { vi.unstubAllGlobals(); asked.length = 0; });
const env = () => vi.stubGlobal("Deno", { env: { get: (k: string) => (k.startsWith("SPROUT") ? "x" : undefined) } });
const db = () => fakeDb({ sprout_profiles: [1, 2].map((id) => ({ client_id: "c1", sprout_profile_id: id, network_type: "instagram", native_name: `p${id}`, is_active: true })), clients: [{ id: "c1", name: "Acme", sprout_customer_id: "9" }] });

describe("Sprout readers with one page gone", () => {
  it("the design discovery's post read reads the rest", async () => {
    env(); vi.stubGlobal("fetch", fakeFetch);
    const rows = await liveCheckIO().readPosts({ profileIds: ["1", "2"], customer: "9", since: new Date("2026-06-01"), until: new Date("2026-11-30") });
    expect(rows).toEqual([]);
    expect(asked).toEqual(["customer_profile_id.eq(1,2)", "customer_profile_id.eq(1)"]);
  });
  it("the video references' post read reads the rest", async () => {
    env(); vi.stubGlobal("fetch", fakeFetch);
    const out = await discoverVideoReferences(db(), { id: "c1", sprout_customer_id: "9" });
    expect(out.posts).toBe(0);
    expect(asked).toEqual(["customer_profile_id.eq(1,2)", "customer_profile_id.eq(1)"]);
  });
  it("the fields check reads the rest", async () => {
    const out = await onboardingFieldsCheck(db(), "c1", { fetchImpl: fakeFetch as never, token: async () => "t", now: new Date("2026-11-03T10:00:00Z") });
    expect(out).toMatchObject({ posts: { ok: true } });
    expect(asked.some((a) => a === "customer_profile_id.eq(1)")).toBe(true);
  });
});
