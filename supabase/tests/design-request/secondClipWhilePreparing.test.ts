/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles of the database and of Deno. */
// @vitest-environment node
// QA 2 Dec 2026, C3-03: a person uploads clip A for a filmed video, then clip B (a better take) while A's video is
// still being made (the compact "Upload clip" stays on screen while a request is preparing). The video is made
// from clip B: A's open request stops, the way Stop stops it, and a new one starts from B.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "../support/lifecycleFakeDb";

const g = globalThis as any;
let db: FakeDb;

async function load() {
  vi.resetModules();
  vi.doMock("../../../supabase/functions/_shared/supabase.ts", () => ({ createClient: () => db }));
  vi.doMock("../../../supabase/functions/_shared/auth/requireMember.ts", () => ({ requireMember: async () => "person-1" }));
  let handler: (req: Request) => Promise<Response> = async () => new Response("no handler", { status: 500 });
  g.Deno = { env: { get: () => "x" }, serve: (h: typeof handler) => { handler = h; } };
  await import("../../../supabase/functions/design-request/index.ts");
  return handler;
}

beforeEach(() => {
  db = fakeDb({
    design_brand_settings: [{ client_id: "c1", confirmed_at: "2026-10-20T10:00:00Z", reference_paths: [] }],
    design_requests: [
      // Clip A's video, still being made.
      { id: "clip-a", client_id: "c1", calendar_post_key: "post:9", status: "preparing", stage: "designing", kind: "video", footage_path: "c1/post-9-1-1.mp4", on_camera: "the founder" },
    ],
    calendar_posts: [{ client_id: "c1", post_key: "post:9", format: "Reel", platform: "Instagram" }],
  });
  const from = db.storage.from.bind(db.storage);
  db.storage.from = (bucket: string) => ({ ...from(bucket), list: async () => ({ data: [{ name: "post-9-2-2.mp4" }], error: null }) });
  g.EdgeRuntime = { waitUntil: (p: Promise<unknown>) => { p.catch(() => {}); } };
  g.fetch = async () => { throw new Error("offline in tests"); };
});
afterEach(() => { delete g.Deno; delete g.EdgeRuntime; delete g.fetch; vi.doUnmock("../../../supabase/functions/_shared/supabase.ts"); vi.doUnmock("../../../supabase/functions/_shared/auth/requireMember.ts"); });

it("a second clip uploaded while the first clip's video is being made is the one the video is made from", async () => {
  const h = await load();
  const res = await h(new Request("http://x/design-request", { method: "POST", body: JSON.stringify({
    action: "footage", client_id: "c1", calendar_post_key: "post:9", post_copy: "Meet our founder.", format: "Reel", platform: "Instagram", path: "c1/post-9-2-2.mp4",
  }) }));
  const out = await res.json();
  expect(res.status).toBe(200);
  expect(out.request?.footage_path).toBe("c1/post-9-2-2.mp4");
});

it("the first clip's video stops when the second clip starts", async () => {
  const h = await load();
  await h(new Request("http://x/design-request", { method: "POST", body: JSON.stringify({
    action: "footage", client_id: "c1", calendar_post_key: "post:9", post_copy: "Meet our founder.", format: "Reel", platform: "Instagram", path: "c1/post-9-2-2.mp4",
  }) }));
  expect(db.tables.design_requests.find((r) => r.id === "clip-a")?.status).toBe("canceled");
});

it("the same clip sent again keeps the video being made from it", async () => {
  const from = db.storage.from.bind(db.storage);
  db.storage.from = (bucket: string) => ({ ...from(bucket), list: async () => ({ data: [{ name: "post-9-1-1.mp4" }], error: null }) });
  const h = await load();
  const res = await h(new Request("http://x/design-request", { method: "POST", body: JSON.stringify({
    action: "footage", client_id: "c1", calendar_post_key: "post:9", post_copy: "Meet our founder.", format: "Reel", platform: "Instagram", path: "c1/post-9-1-1.mp4",
  }) }));
  const out = await res.json();
  expect(out.request?.id).toBe("clip-a");
  expect(db.tables.design_requests.find((r) => r.id === "clip-a")?.status).toBe("preparing");
});
