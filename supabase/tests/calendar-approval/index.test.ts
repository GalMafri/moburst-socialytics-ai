// calendar-approval: who may do what. Anyone holding a link may view it and
// answer it; only staff who can write the client may make or close one. A
// failure the caller did not cause never shows its raw text to an anonymous
// visitor.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  staff: true,
  canWrite: true,
  calls: [] as Array<{ fn: string; args: unknown[] }>,
  viewThrows: null as Error | null,
  linkClient: "c1" as string | null,
}));

vi.mock("../../functions/_shared/auth/requireStaff.ts", async () => {
  const authz = await import("../../functions/_shared/auth/authz");
  return {
    AuthzError: authz.AuthzError,
    requireStaff: async () => {
      if (!st.staff) throw new authz.AuthzError(401, "Sign in first.");
      return { userId: "u1", asCaller: { rpc: async () => ({ data: st.canWrite, error: null }) } };
    },
  };
});

vi.mock("../../functions/_shared/supabase.ts", () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: st.linkClient ? { client_id: st.linkClient } : null, error: null }) }) }) }),
    storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://p/${p}` } }) }) },
  }),
}));

vi.mock("../../functions/_shared/calendar/approval.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../functions/_shared/calendar/approval.ts")>();
  const record = (fn: string, answer: unknown) => async (...args: unknown[]) => { st.calls.push({ fn, args }); return answer; };
  return {
    ...real,
    supabaseApprovalStore: () => ({}),
    createLink: record("createLink", { id: "l1", token: "tok", expires_at: "2027-01-19T00:00:00Z" }),
    closeLink: record("closeLink", undefined),
    viewLink: async (...args: unknown[]) => {
      st.calls.push({ fn: "viewLink", args });
      if (st.viewThrows) throw st.viewThrows;
      return { client: { name: "Kitcaster" }, link: {}, snapshot: { days: [] }, entries: [] };
    },
    decide: record("decide", { entry: { id: "e1" }, approval: "unchanged" }),
  };
});

let handler: (req: Request) => Promise<Response>;
beforeEach(async () => {
  st.staff = true; st.canWrite = true; st.calls = []; st.viewThrows = null; st.linkClient = "c1";
  vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "SUPABASE_URL" ? "https://p.supabase.co" : "x") }, serve: (h: typeof handler) => { handler = h; } });
  vi.resetModules();
  await import("../../functions/calendar-approval/index.ts");
});
afterEach(() => vi.unstubAllGlobals());

const call = async (body: unknown) => {
  const r = await handler(new Request("https://f/calendar-approval", { method: "POST", body: JSON.stringify(body) }));
  return { status: r.status, body: await r.json() };
};

describe("calendar-approval", () => {
  it("shows a link to anyone holding it", async () => {
    st.staff = false;
    const r = await call({ action: "view", token: "tok" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, client: { name: "Kitcaster" } });
    expect(st.calls[0].args[1]).toBe("tok");
  });

  it("takes an answer from anyone holding the link", async () => {
    st.staff = false;
    const r = await call({ action: "decide", token: "tok", post_key: "k1", kind: "approve", author_name: "Dana" });
    expect(r.status).toBe(200);
    expect(st.calls[0]).toMatchObject({ fn: "decide", args: [{}, "tok", { postKey: "k1", kind: "approve", comment: null, authorName: "Dana" }, expect.any(Date)] });
  });

  it("makes a link only for staff who can write the client", async () => {
    const body = { action: "create", client_id: "c1", date_from: "2026-12-21", date_to: "2026-12-27", platforms: null, snapshot: { days: [] } };
    const made = await call(body);
    expect(made).toMatchObject({ status: 200, body: { ok: true, link: { token: "tok" } } });
    expect(st.calls[0].args[1]).toMatchObject({ clientId: "c1", userId: "u1", mediaPrefix: "https://p.supabase.co/storage/v1/object/public/generated-media/" });

    st.calls = []; st.canWrite = false;
    expect((await call(body)).status).toBe(403);
    st.staff = false;
    expect((await call(body)).status).toBe(401);
    expect(st.calls).toEqual([]);
  });

  it("closes a link only for staff who can write its client", async () => {
    expect((await call({ action: "close", link_id: "l1" })).status).toBe(200);
    expect(st.calls[0]).toMatchObject({ fn: "closeLink", args: [{}, "l1", "u1", expect.any(Date)] });
    st.calls = []; st.canWrite = false;
    expect((await call({ action: "close", link_id: "l1" })).status).toBe(403);
    st.staff = false;
    expect((await call({ action: "close", link_id: "l1" })).status).toBe(401);
    st.staff = true; st.canWrite = true; st.linkClient = null;
    expect((await call({ action: "close", link_id: "nope" })).status).toBe(404);
    expect(st.calls).toEqual([]);
  });

  it("answers a refusal with its own line and status", async () => {
    const { ApprovalRefused, CLOSED_LINE } = await import("../../functions/_shared/calendar/approval.ts");
    st.viewThrows = new ApprovalRefused(404, CLOSED_LINE);
    expect(await call({ action: "view", token: "x" })).toEqual({ status: 404, body: { error: CLOSED_LINE } });
  });

  it("never shows an anonymous visitor the raw text of a failure", async () => {
    st.viewThrows = new Error("relation calendar_approval_links does not exist");
    const r = await call({ action: "view", token: "x" });
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain("relation");
  });

  it("refuses an action it does not know", async () => {
    expect((await call({ action: "delete" })).status).toBe(400);
  });
});
