// @vitest-environment node
// Finding or adding a company for thought leadership (3 Dec 2026). Lital: "it
// should be able to identify an existing client TL if it exists and if not,
// set it up with that guardrail". Staff type a company on the Thought
// leadership page: an existing client (active or archived) is found by its
// website, its LinkedIn page or its name and used; otherwise a new client is
// made that buys only thought leadership (clients.tl_only), so nothing social
// runs for it. Spend stays off. Spec: docs/superpowers/specs/2026-12-03-tl-only-companies-design.md.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { allowed, standing, type TlAction, type TlCaller, targetOf } from "../../functions/thought-leadership/access.ts";
import { HttpError, Reply } from "../../functions/thought-leadership/http.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import { linkedinSlugOf } from "../../functions/thought-leadership/actions/companies.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

const NOW = new Date("2026-12-03T09:00:00.000Z");
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SOCIAL = u(1), WENDOVER = u(2), DEMO = u(3), TL_ALREADY = u(4), OTHER = u(5);
const ADMIN_C: TlCaller = { userId: u(10), staff: true, admin: true };
const STAFF_C: TlCaller = { userId: u(11), staff: true, admin: false };
const USER_C: TlCaller = { userId: u(12), staff: false, admin: false };

type Row = Record<string, unknown>;
const client = (id: string, name: string, website_url: string | null, extra: Row = {}): Row => ({
  id, name, website_url, archived_at: null, demo_job_id: null, tl_only: false, thought_leadership_enabled: false, tl_spend_allowed: false, logo_url: null, ...extra,
});

function world(extra: Row[] = []) {
  return memDb({
    clients: [
      client(SOCIAL, "Harbor Lane", "https://www.harborlane.com/"),
      client(WENDOVER, "Wendover Housing Partners", "https://wendovergroup.com/", { archived_at: "2026-10-01T00:00:00Z", tl_spend_allowed: true }),
      client(DEMO, "Wendover Demo", "https://wendovergroup.com/", { demo_job_id: u(90) }),
      client(TL_ALREADY, "Pine Street Labs", "pinestreet.io", { tl_only: true, thought_leadership_enabled: true }),
      client(OTHER, "Quiet Mill", null),
      ...extra,
    ],
    client_public_profiles: [
      { client_id: OTHER, platform: "linkedin", handle: "quiet-mill-co", url: "https://www.linkedin.com/company/quiet-mill-co/", source: "search" },
      { client_id: SOCIAL, platform: "linkedin", handle: "gone-page", url: null, source: "removed" },
      { client_id: SOCIAL, platform: "instagram", handle: "harborlane", url: null, source: "search" },
    ],
    tl_people: [],
    scheduled_jobs: [],
  }, { now: () => NOW, rpc: { user_can_access_client: () => true } });
}

const actions = tlActions({ now: () => NOW });

async function act(m: ReturnType<typeof world>, action: TlAction, caller: TlCaller, body: Row): Promise<{ status: number; body: Row }> {
  try {
    const target = await targetOf(m.db, action, body);
    if (!allowed(action, caller, { ...target, ...standing(caller) })) return { status: 403, body: {} };
    const out = await actions[action]!(m.db, caller, target, body);
    return out instanceof Reply ? { status: out.status, body: out.body as Row } : { status: 200, body: out as Row };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    throw e;
  }
}
const ids = (r: { body: Row }) => ((r.body.matches ?? []) as Array<{ client_id: string }>).map((x) => x.client_id);
const row = (m: ReturnType<typeof world>, id: string) => m.rows("clients").find((c) => c.id === id)!;

describe("who may find or add a company", () => {
  it("has no client to start from: the company is what is being looked for", async () => {
    const m = world();
    for (const action of ["company.find", "company.add"] as TlAction[]) {
      expect(await targetOf(m.db, action, { name: "Wendover" })).toEqual({ clientId: null, linkedUserId: null, switchOn: false });
      expect(await targetOf(m.db, action, { name: "Wendover", client_id: WENDOVER })).toEqual({ clientId: null, linkedUserId: null, switchOn: false });
    }
  });

  it("is staff only", async () => {
    const t = { clientId: null, linkedUserId: null, switchOn: false };
    for (const action of ["company.find", "company.add"] as TlAction[]) {
      expect(allowed(action, ADMIN_C, { ...t, ...standing(ADMIN_C) })).toBe(true);
      expect(allowed(action, STAFF_C, { ...t, ...standing(STAFF_C) })).toBe(true);
      expect(allowed(action, USER_C, { ...t, ...standing(USER_C) })).toBe(false);
    }
    expect((await act(world(), "company.find", USER_C, { name: "Wendover" })).status).toBe(403);
  });
});

describe("company.find", () => {
  it("finds an archived client by its website, whatever way the address is typed, and never a demo copy", async () => {
    for (const website of ["wendovergroup.com", "https://www.wendovergroup.com/about-us", "http://WendoverGroup.com"]) {
      const r = await act(world(), "company.find", STAFF_C, { website });
      expect(ids(r)).toEqual([WENDOVER]);
      expect((r.body.matches as Row[])[0]).toMatchObject({ name: "Wendover Housing Partners", archived: true, tl_only: false, tl_on: false, by: ["website"] });
    }
  });

  it("finds a client by its LinkedIn company page, and never by a removed one", async () => {
    expect(ids(await act(world(), "company.find", STAFF_C, { linkedin: "https://www.linkedin.com/company/quiet-mill-co/posts/?feedView=all" }))).toEqual([OTHER]);
    expect(ids(await act(world(), "company.find", STAFF_C, { linkedin: "quiet-mill-co" }))).toEqual([OTHER]);
    expect(ids(await act(world(), "company.find", STAFF_C, { linkedin: "gone-page" }))).toEqual([]);
  });

  it("finds a client whose name contains the typed name, or the other way round, case and punctuation aside", async () => {
    expect(ids(await act(world(), "company.find", STAFF_C, { name: "wendover" }))).toEqual([WENDOVER]);
    expect(ids(await act(world(), "company.find", STAFF_C, { name: "Wendover Housing Partners, LLC" }))).toEqual([WENDOVER]);
    expect(ids(await act(world(), "company.find", STAFF_C, { name: "Pine-Street Labs" }))).toEqual([TL_ALREADY]);
    // Two letters match too much to mean anything.
    expect(ids(await act(world(), "company.find", STAFF_C, { name: "Wi" }))).toEqual([]);
  });

  it("puts a website or LinkedIn match before a name match, says how each matched, and lists at most five", async () => {
    const extra = Array.from({ length: 6 }, (_, i) => client(u(50 + i), `Wendover Branch ${i}`, null));
    const r = await act(world(extra), "company.find", STAFF_C, { name: "Wendover", website: "wendovergroup.com" });
    const matches = r.body.matches as Array<{ client_id: string; by: string[] }>;
    expect(matches).toHaveLength(5);
    expect(matches[0]).toMatchObject({ client_id: WENDOVER, by: ["website", "name"] });
  });

  it("asks for something to look for", async () => {
    expect((await act(world(), "company.find", STAFF_C, {})).status).toBe(400);
    expect((await act(world(), "company.find", STAFF_C, { name: "  ", website: "not a site", linkedin: "https://example.com/x" })).status).toBe(400);
  });

  it("writes nothing", async () => {
    const m = world();
    await act(m, "company.find", STAFF_C, { name: "Wendover" });
    expect(m.writes).toEqual([]);
  });
});

describe("company.add with a client picked", () => {
  it("restores an archived client as TL-only, with the tab on and its spend off", async () => {
    const m = world();
    const r = await act(m, "company.add", STAFF_C, { client_id: WENDOVER });
    expect(r).toEqual({ status: 200, body: { client_id: WENDOVER, created: false, restored: true } });
    expect(row(m, WENDOVER)).toMatchObject({ archived_at: null, tl_only: true, thought_leadership_enabled: true, tl_spend_allowed: false, name: "Wendover Housing Partners", website_url: "https://wendovergroup.com/" });
  });

  it("switches the tab on for an active client when an admin asks, and leaves the rest alone: a social client stays social, its spend as it was", async () => {
    const m = world();
    row(m, SOCIAL).tl_spend_allowed = true;
    expect((await act(m, "company.add", ADMIN_C, { client_id: SOCIAL })).body).toEqual({ client_id: SOCIAL, created: false, restored: false });
    expect(row(m, SOCIAL)).toMatchObject({ tl_only: false, thought_leadership_enabled: true, tl_spend_allowed: true, archived_at: null });
    // A client that already has it changes nothing.
    const before = m.writes.length;
    expect((await act(m, "company.add", STAFF_C, { client_id: TL_ALREADY })).body).toEqual({ client_id: TL_ALREADY, created: false, restored: false });
    expect(m.writes.length).toBe(before);
  });

  it("leaves switching the tab on for an active client to an admin, as the client's own switch does", async () => {
    const m = world();
    const r = await act(m, "company.add", STAFF_C, { client_id: SOCIAL });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/admin/);
    expect(m.writes).toEqual([]);
    expect(row(m, SOCIAL).thought_leadership_enabled).toBe(false);
  });

  it("answers plainly when the archived client's brand is already an active client", async () => {
    const m = world();
    const refused = { data: null, error: { code: "23505", message: "Wendover Housing is already a client." } };
    // The one-client-per-brand rule (20261202100000) refuses the restore in the database.
    const db = new Proxy(m.db, {
      get(target, key) {
        if (key !== "from") return Reflect.get(target, key);
        return (name: string) => {
          const q = target.from(name);
          if (name !== "clients") return q;
          return new Proxy(q, { get: (b, k) => (k === "update" ? () => ({ eq: async () => refused }) : Reflect.get(b, k)) });
        };
      },
    });
    const r = await act({ ...m, db } as typeof m, "company.add", STAFF_C, { client_id: WENDOVER });
    expect(r).toEqual({ status: 409, body: { error: "Wendover Housing is already a client." } });
  });

  it("never uses a demo copy or a client that is not there", async () => {
    expect((await act(world(), "company.add", STAFF_C, { client_id: DEMO })).status).toBe(404);
    expect((await act(world(), "company.add", STAFF_C, { client_id: u(99) })).status).toBe(404);
    expect((await act(world(), "company.add", STAFF_C, { client_id: "wendover" })).status).toBe(404);
  });
});

describe("company.add with nothing picked", () => {
  it("makes a TL-only client with the tab on and spend off when nothing matches", async () => {
    const m = world();
    const r = await act(m, "company.add", ADMIN_C, { name: "  Northgate Homes ", website: "www.northgatehomes.org/about", linkedin: "https://www.linkedin.com/company/northgate-homes/" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ created: true, restored: false });
    const made = row(m, String(r.body.client_id));
    expect(made).toMatchObject({ name: "Northgate Homes", website_url: "https://northgatehomes.org", tl_only: true, thought_leadership_enabled: true, tl_spend_allowed: false, created_by: ADMIN_C.userId });
    // Its LinkedIn page is kept with it, so the next search finds it there too.
    expect(m.rows("client_public_profiles").filter((p) => p.client_id === made.id)).toEqual([
      expect.objectContaining({ platform: "linkedin", handle: "northgate-homes", url: "https://www.linkedin.com/company/northgate-homes", source: "person", updated_by: ADMIN_C.userId }),
    ]);
    expect(ids(await act(m, "company.find", STAFF_C, { linkedin: "northgate-homes" }))).toEqual([made.id]);
  });

  it("refuses, with the matches, when the company may already be a client", async () => {
    const m = world();
    const r = await act(m, "company.add", STAFF_C, { name: "Wendover Housing", website: "wendovergroup.com" });
    expect(r.status).toBe(409);
    expect(ids(r)).toEqual([WENDOVER]);
    expect(r.body.error).toMatch(/already/);
    expect(m.writes).toEqual([]);
  });

  it("adds a new company when only names matched and the person says it is another company; never when its website or page matched", async () => {
    const m = world();
    const named = await act(m, "company.add", STAFF_C, { name: "Wendover", new_anyway: true });
    expect(named.body).toMatchObject({ created: true });
    const sited = await act(m, "company.add", STAFF_C, { name: "Another Name", website: "wendovergroup.com", new_anyway: true });
    expect(sited.status).toBe(409);
  });

  it("never takes a page on a shared platform for a company's website, and reads a LinkedIn company page typed as the website as its page", async () => {
    const m = world([client(u(6), "Linden Row", "https://www.instagram.com/lindenrow/")]);
    // Another company's Instagram page is not this company.
    expect(ids(await act(m, "company.find", STAFF_C, { website: "instagram.com/wendover_hp" }))).toEqual([]);
    const made = await act(m, "company.add", STAFF_C, { name: "Northgate Homes", website: "https://www.instagram.com/northgate_homes/?hl=en" });
    expect(made.status).toBe(200);
    expect(row(m, String(made.body.client_id)).website_url).toBe("https://instagram.com/northgate_homes");
    // A LinkedIn company page in the website box is the LinkedIn page.
    expect(ids(await act(m, "company.find", STAFF_C, { website: "https://www.linkedin.com/company/quiet-mill-co/about/" }))).toEqual([OTHER]);
    const paged = await act(m, "company.add", STAFF_C, { name: "Fairway Partners", website: "linkedin.com/company/fairway-partners" });
    expect(row(m, String(paged.body.client_id)).website_url).toBeNull();
    expect(m.rows("client_public_profiles").filter((p) => p.client_id === paged.body.client_id)).toEqual([expect.objectContaining({ handle: "fairway-partners" })]);
  });

  it("needs a name", async () => {
    expect((await act(world(), "company.add", STAFF_C, { website: "northgatehomes.org" })).status).toBe(400);
  });
});

describe("linkedinSlugOf", () => {
  it("reads a company page's slug from its address or the slug alone", () => {
    expect(linkedinSlugOf("https://www.linkedin.com/company/wendover-housing-partners/posts/?feedView=all")).toBe("wendover-housing-partners");
    expect(linkedinSlugOf("linkedin.com/company/Wendover-Housing-Partners")).toBe("wendover-housing-partners");
    expect(linkedinSlugOf("wendover-housing-partners")).toBe("wendover-housing-partners");
    expect(linkedinSlugOf("https://www.linkedin.com/in/jonathan-wolf-47919785/")).toBeNull();
    expect(linkedinSlugOf("https://example.com/company/x")).toBeNull();
    expect(linkedinSlugOf("")).toBeNull();
  });
});
