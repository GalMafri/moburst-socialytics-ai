// The approval link's rules (docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md):
// making a link, showing it to anyone who holds it, and taking the client's
// answers. Run against an in-memory store that keeps what the database keeps.
import { beforeEach, describe, expect, it } from "vitest";
import {
  ApprovalRefused,
  CLOSED_LINE,
  FULL_LINE,
  MAX_ENTRIES,
  closeLink,
  createLink,
  decide,
  linkOpen,
  newToken,
  snapshotPosts,
  viewLink,
  type ApprovalSnapshot,
  type ApprovalStore,
  type EntryRecord,
  type LinkRecord,
  type SnapshotPost,
} from "../../../functions/_shared/calendar/approval.ts";

const CLIENT = "c1";
const PREFIX = "https://p.supabase.co/storage/v1/object/public/generated-media/";
const NOW = new Date("2026-12-20T10:00:00Z");

const post = (key: string, over: Partial<SnapshotPost> = {}): SnapshotPost => ({
  key, date: "2026-12-21", time: "9:00 AM EST", platform: "Instagram", platformKey: "instagram", format: "Single image",
  isStory: false, textOnly: false, copy: `Copy of ${key}`, hashtags: [], cta: "", media: [{ url: `${PREFIX}c1/${key}.png`, kind: "image" }], stories: [], ...over,
});

const snapshot = (posts: SnapshotPost[]): ApprovalSnapshot => ({
  days: [{ date: "2026-12-21", label: "Monday, Dec 21", posts }],
  counts: { posts: posts.length, stories: 0 },
  platforms: ["Instagram"],
});

interface Design { id: string; client_id: string; calendar_post_key: string; media_urls: string[]; variant_group_id: string | null; is_selected: boolean; variant_angle?: string | null; created_at?: string; is_approved: boolean; approved_at: string | null; approved_by: string | null }

function memoryStore() {
  const s = {
    posts: [] as Array<{ client_id: string; post_key: string }>,
    links: [] as LinkRecord[],
    entries: [] as EntryRecord[],
    designs: [] as Design[],
    patches: [] as Array<Record<string, unknown>>,
  };
  const store: ApprovalStore = {
    async postKeysOf(clientId, keys) { return new Set(s.posts.filter((p) => p.client_id === clientId && keys.includes(p.post_key)).map((p) => p.post_key)); },
    async insertLink(row) {
      const link: LinkRecord = { id: `l${s.links.length + 1}`, closed_at: null, ...row };
      s.links.push(link);
      return link;
    },
    async closeLink(id, userId, at) { const l = s.links.find((x) => x.id === id); if (l) { l.closed_at = at; l.closed_by = userId; } },
    async linkByToken(token) { return s.links.find((l) => l.token === token) ?? null; },
    async clientFace() { return { name: "Kitcaster", logo_url: null, logo_background: null }; },
    async entries(linkId) { return s.entries.filter((e) => e.link_id === linkId); },
    async countEntries(linkId) { return s.entries.filter((e) => e.link_id === linkId).length; },
    async insertEntry(row) { const e: EntryRecord = { id: `e${s.entries.length + 1}`, ...row }; s.entries.push(e); return e; },
    async liveDesigns(clientId, postKey) { return s.designs.filter((d) => d.client_id === clientId && d.calendar_post_key === postKey && d.media_urls.length > 0).map((d) => ({ id: d.id, media_urls: d.media_urls, variant_group_id: d.variant_group_id, is_selected: d.is_selected, variant_angle: d.variant_angle ?? null, created_at: d.created_at ?? "2026-12-01T00:00:00Z" })); },
    async setApproval(clientId, ids, groups, patch) {
      s.patches.push(patch);
      for (const d of s.designs) if (d.client_id === clientId && (ids.includes(d.id) || (d.variant_group_id && groups.includes(d.variant_group_id)))) Object.assign(d, patch);
    },
  };
  return { s, store };
}

let s: ReturnType<typeof memoryStore>["s"];
let store: ApprovalStore;
beforeEach(() => {
  ({ s, store } = memoryStore());
  s.posts = [{ client_id: CLIENT, post_key: "k1" }, { client_id: CLIENT, post_key: "k2" }, { client_id: CLIENT, post_key: "st1" }, { client_id: "c2", post_key: "other" }];
});

const make = (snap = snapshot([post("k1"), post("k2")])) => createLink(store, { clientId: CLIENT, userId: "u1", dateFrom: "2026-12-21", dateTo: "2026-12-27", platforms: null, snapshot: snap, mediaPrefix: PREFIX, now: NOW });

const refusal = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { if (e instanceof ApprovalRefused) return { status: e.status, line: e.message }; throw e; }
  throw new Error("expected a refusal");
};

describe("newToken", () => {
  it("is 43 URL-safe characters, different every time", () => {
    const a = newToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(a);
  });
});

describe("linkOpen", () => {
  it("is closed once closed, and once its time is up", () => {
    expect(linkOpen({ closed_at: null, expires_at: "2026-12-21T00:00:00Z" }, NOW)).toBe(true);
    expect(linkOpen({ closed_at: "2026-12-19T00:00:00Z", expires_at: "2027-01-01T00:00:00Z" }, NOW)).toBe(false);
    expect(linkOpen({ closed_at: null, expires_at: NOW.toISOString() }, NOW)).toBe(false);
  });
});

describe("snapshotPosts", () => {
  it("holds every post and every Story inside one", () => {
    const snap = snapshot([post("k1", { stories: [post("st1", { isStory: true })] }), post("k2")]);
    expect(snapshotPosts(snap).map((p) => p.key)).toEqual(["k1", "st1", "k2"]);
  });
});

describe("createLink", () => {
  it("keeps the link thirty days and answers its token", async () => {
    const link = await make();
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.expires_at).toBe("2027-01-19T10:00:00.000Z");
    expect(s.links[0]).toMatchObject({ client_id: CLIENT, created_by: "u1", date_from: "2026-12-21", date_to: "2026-12-27", platforms: null });
  });

  it("refuses a post of another client", async () => {
    expect((await refusal(make(snapshot([post("k1"), post("other")])))).status).toBe(400);
    expect(s.links).toEqual([]);
  });

  it("refuses a picture that is not one of this project's public files", async () => {
    const r = await refusal(make(snapshot([post("k1", { media: [{ url: "https://elsewhere.test/a.png", kind: "image" }] })])));
    expect(r.status).toBe(400);
    expect(s.links).toEqual([]);
  });

  it("refuses a link with no posts", async () => {
    expect((await refusal(make(snapshot([])))).status).toBe(400);
  });
});

describe("closeLink", () => {
  it("closes the link and says who did", async () => {
    await make();
    await closeLink(store, "l1", "u2", NOW);
    expect(s.links[0]).toMatchObject({ closed_at: NOW.toISOString(), closed_by: "u2" });
  });
});

describe("viewLink", () => {
  it("answers the client, the dates, the posts and this link's answers", async () => {
    const { token } = await make();
    await decide(store, token, { postKey: "k1", kind: "comment", comment: "Nice", authorName: "Dana" }, NOW);
    const v = await viewLink(store, token, NOW);
    expect(v.client.name).toBe("Kitcaster");
    expect(v.link).toMatchObject({ date_from: "2026-12-21", date_to: "2026-12-27" });
    expect(snapshotPosts(v.snapshot).map((p) => p.key)).toEqual(["k1", "k2"]);
    expect(v.entries).toMatchObject([{ post_key: "k1", kind: "comment", comment: "Nice", author_name: "Dana" }]);
  });

  it("gives an unknown, a closed and an expired link the same refusal", async () => {
    const { token } = await make();
    expect(await refusal(viewLink(store, "nope", NOW))).toEqual({ status: 404, line: CLOSED_LINE });
    expect(await refusal(viewLink(store, token, new Date("2027-01-20T00:00:00Z")))).toEqual({ status: 404, line: CLOSED_LINE });
    await closeLink(store, "l1", "u1", NOW);
    expect(await refusal(viewLink(store, token, NOW))).toEqual({ status: 404, line: CLOSED_LINE });
  });
});

describe("decide", () => {
  const design = (over: Partial<Design> = {}): Design => ({ id: "d1", client_id: CLIENT, calendar_post_key: "k1", media_urls: [`${PREFIX}c1/k1.png`], variant_group_id: "g1", is_selected: true, is_approved: false, approved_at: null, approved_by: null, ...over });

  it("refuses a post that is not on the link, and writes nothing", async () => {
    const { token } = await make();
    s.posts.push({ client_id: CLIENT, post_key: "k3" });
    expect((await refusal(decide(store, token, { postKey: "k3", kind: "approve", authorName: "Dana" }, NOW))).status).toBe(400);
    expect(s.entries).toEqual([]);
  });

  it("refuses an answer on a closed link with the closed line", async () => {
    const { token } = await make();
    await closeLink(store, "l1", "u1", NOW);
    expect(await refusal(decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW))).toEqual({ status: 404, line: CLOSED_LINE });
  });

  it("needs a name, and a comment to ask for changes or to comment", async () => {
    const { token } = await make();
    expect((await refusal(decide(store, token, { postKey: "k1", kind: "approve", authorName: "  " }, NOW))).status).toBe(400);
    expect((await refusal(decide(store, token, { postKey: "k1", kind: "changes", comment: " ", authorName: "Dana" }, NOW))).status).toBe(400);
    expect((await refusal(decide(store, token, { postKey: "k1", kind: "comment", comment: "", authorName: "Dana" }, NOW))).status).toBe(400);
    expect((await refusal(decide(store, token, { postKey: "k1", kind: "comment", comment: "x".repeat(2001), authorName: "Dana" }, NOW))).status).toBe(400);
    expect((await refusal(decide(store, token, { postKey: "k1", kind: "approve", authorName: "x".repeat(81) }, NOW))).status).toBe(400);
    expect(s.entries).toEqual([]);
  });

  it("takes no more than 500 answers on one link", async () => {
    const { token } = await make();
    for (let i = 0; i < MAX_ENTRIES; i++) s.entries.push({ id: `x${i}`, link_id: "l1", client_id: CLIENT, post_key: "k1", kind: "comment", comment: "hi", author_name: "Dana", created_at: NOW.toISOString() });
    expect(await refusal(decide(store, token, { postKey: "k1", kind: "comment", comment: "more", authorName: "Dana" }, NOW))).toEqual({ status: 429, line: FULL_LINE });
  });

  it("approves the design the client saw, with its variant group, as no staff member", async () => {
    s.designs = [design(), design({ id: "d2", is_selected: false, media_urls: [`${PREFIX}c1/k1-b.png`] })];
    const { token } = await make();
    const r = await decide(store, token, { postKey: "k1", kind: "approve", authorName: " Dana " }, NOW);
    expect(r.approval).toBe("set");
    expect(r.entry).toMatchObject({ post_key: "k1", kind: "approve", author_name: "Dana", comment: null });
    expect(s.designs.map((d) => [d.id, d.is_approved, d.approved_by])).toEqual([["d1", true, null], ["d2", true, null]]);
    expect(s.designs[0].approved_at).toBe(NOW.toISOString());
  });

  it("keeps the answer but leaves the approval alone when the design changed after the link was sent", async () => {
    s.designs = [design({ media_urls: [`${PREFIX}c1/k1-new.png`] })];
    const { token } = await make();
    const r = await decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW);
    expect(r.approval).toBe("design_changed");
    expect(s.entries).toHaveLength(1);
    expect(s.patches).toEqual([]);
  });

  // Review 17 Dec 2026: the server checks the same design the link showed (mediaInUse), and the whole of it.
  it("approves the newest design option when none is in use, as the link showed it", async () => {
    s.designs = [
      design({ id: "d0", is_selected: false, variant_group_id: null, variant_angle: "Design option 1", created_at: "2026-12-01T00:00:00Z", media_urls: [`${PREFIX}c1/k1-old.png`] }),
      design({ id: "d1", is_selected: false, variant_group_id: null, variant_angle: "Design option 2", created_at: "2026-12-02T00:00:00Z" }),
    ];
    const { token } = await make();
    const r = await decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW);
    expect(r.approval).toBe("set");
    expect(s.designs.map((d) => [d.id, d.is_approved])).toEqual([["d0", false], ["d1", true]]);
  });

  it("calls a design in use that gained media the client never saw a changed design", async () => {
    s.designs = [design({ variant_group_id: null }), design({ id: "d2", variant_group_id: null, created_at: "2026-12-05T00:00:00Z", media_urls: [`${PREFIX}c1/k1-extra.png`] })];
    const { token } = await make();
    const r = await decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW);
    expect(r.approval).toBe("design_changed");
    expect(s.patches).toEqual([]);
  });

  it("keeps the answer on a post with no design in use", async () => {
    const { token } = await make(snapshot([post("k1", { textOnly: true, media: [] })]));
    const r = await decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW);
    expect(r.approval).toBe("no_design");
    expect(s.entries).toHaveLength(1);
  });

  it("calls a design made after a text-only link was sent a changed design", async () => {
    s.designs = [design()];
    const { token } = await make(snapshot([post("k1", { media: [] })]));
    expect((await decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW)).approval).toBe("design_changed");
    expect(s.patches).toEqual([]);
  });

  it("takes the approval back when the client asks for changes", async () => {
    s.designs = [design({ is_approved: true, approved_at: "2026-12-19T00:00:00Z", approved_by: "u1" })];
    const { token } = await make();
    const r = await decide(store, token, { postKey: "k1", kind: "changes", comment: "Shorter please", authorName: "Dana" }, NOW);
    expect(r.approval).toBe("cleared");
    expect(s.designs[0]).toMatchObject({ is_approved: false, approved_at: null, approved_by: null });
  });

  it("changes nothing on the post for a comment", async () => {
    s.designs = [design()];
    const { token } = await make();
    expect((await decide(store, token, { postKey: "k1", kind: "comment", comment: "Love it", authorName: "Dana" }, NOW)).approval).toBe("unchanged");
    expect(s.patches).toEqual([]);
  });

  it("takes an answer on a Story by its own key", async () => {
    const { token } = await make(snapshot([post("k1", { stories: [post("st1", { isStory: true, media: [] })] })]));
    const r = await decide(store, token, { postKey: "st1", kind: "comment", comment: "Good", authorName: "Dana" }, NOW);
    expect(r.entry.post_key).toBe("st1");
  });

  it("never writes a design's rejected fields", async () => {
    s.designs = [design({ is_approved: true })];
    const { token } = await make();
    await decide(store, token, { postKey: "k1", kind: "approve", authorName: "Dana" }, NOW);
    await decide(store, token, { postKey: "k1", kind: "changes", comment: "No", authorName: "Dana" }, NOW);
    for (const p of s.patches) expect(Object.keys(p).sort()).toEqual(["approved_at", "approved_by", "is_approved"]);
  });
});
