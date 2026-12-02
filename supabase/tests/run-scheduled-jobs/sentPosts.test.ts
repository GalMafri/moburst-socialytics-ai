// @vitest-environment node
// A post sent to Sprout is marked published once it shows among the profile's published posts (P61-03, QA 22 Nov
// 2026: nothing read Sprout back, so a sent post read "scheduled" forever; Moburst's LinkedIn post of 10 Nov still
// did on 29 Nov). Sprout's own read of a publishing post always answers PENDING (Publishing Post Limitations), so the
// profile's published posts are read and the post found by its words.
import { describe, expect, it } from "vitest";
import { SWEEP_BUDGET_MS, sameText, sentSweepDue, settleSentPosts } from "../../functions/run-scheduled-jobs/sentPosts";
import { listRecentPosts, type SproutPost } from "../../functions/_shared/sprout/posts";
import { fakeDb } from "../support/lifecycleFakeDb";

const NOW = new Date("2026-11-29T10:00:00Z");
const COPY = "If your organic installs dropped 20% tomorrow, could your team tell you why within an hour?\n\nMost teams can't separate these four, so they react to all of them at once. #ASO #MobileGrowth";

function world(rows: Array<Record<string, unknown>>) {
  return fakeDb({
    scheduled_posts: rows,
    sprout_profiles: [{ id: "prof-row", client_id: "c1", sprout_profile_id: 7001 }],
    clients: [{ id: "c1", sprout_customer_id: "cust-1" }],
  });
}
const sent = (over: Record<string, unknown> = {}) => ({
  id: "s1", client_id: "c1", profile_id: "prof-row", platform: "LinkedIn", post_content: COPY, status: "scheduled",
  scheduled_time: "2026-11-10T23:45:00Z", created_at: "2026-11-03T16:03:18Z", ...over,
});

describe("posts sent to Sprout", () => {
  it("are marked published when the profile published them, even with Sprout's link added and the hashtags moved", async () => {
    const db = world([sent()]);
    const asked: Array<{ ids: string[]; customerId?: string }> = [];
    const out = await settleSentPosts(db, {
      now: () => NOW,
      listPosts: async (ids, o) => {
        asked.push({ ids, customerId: o.customerId });
        return [
          { text: "Something else entirely about retention cohorts and holiday installs.", created_time: "2026-11-10T09:00:00Z", perma_link: "x", profile_id: "7001" },
          { text: `#ASO #MobileGrowth ${COPY.replace(" #ASO #MobileGrowth", "")} https://lnkd.in/abc`, created_time: "2026-11-11T08:00:00Z", perma_link: "https://linkedin.com/p/1", profile_id: "7001" },
        ];
      },
    });
    expect(asked).toEqual([{ ids: ["7001"], customerId: "cust-1" }]);
    expect(out.published).toEqual(["s1"]);
    expect(db.tables.scheduled_posts[0].status).toBe("published");
  });

  it("stay as they are while the profile has not published them, or another profile did", async () => {
    const db = world([sent()]);
    const out = await settleSentPosts(db, {
      now: () => NOW,
      listPosts: async () => [{ text: COPY, created_time: "2026-11-11T08:00:00Z", perma_link: "y", profile_id: "9999" }],
    });
    expect(out.published).toEqual([]);
    expect(db.tables.scheduled_posts[0].status).toBe("scheduled");
  });

  it("are not looked for before their time, 30 days after it, or once failed or published", async () => {
    const db = world([
      sent({ id: "early", scheduled_time: "2026-11-29T09:55:00Z" }),
      sent({ id: "old", created_at: "2026-10-20T00:00:00Z", scheduled_time: "2026-10-25T00:00:00Z" }),
      sent({ id: "failed", status: "failed" }),
    ]);
    let read = 0;
    await settleSentPosts(db, { now: () => NOW, listPosts: async () => { read++; return []; } });
    expect(read).toBe(0);
  });

  it("match one published post to one sent post", async () => {
    const db = world([sent({ id: "a" }), sent({ id: "b", created_at: "2026-11-04T10:00:00Z" })]);
    const out = await settleSentPosts(db, {
      now: () => NOW,
      listPosts: async () => [{ text: COPY, created_time: "2026-11-11T08:00:00Z", perma_link: "z", profile_id: "7001" }],
    });
    expect(out.published).toEqual(["a"]);
  });

  it("are checked every 30 minutes", () => {
    expect(sentSweepDue(new Date("2026-11-29T10:30:00Z"))).toBe(true);
    expect(sentSweepDue(new Date("2026-11-29T10:31:00Z"))).toBe(false);
  });

  it("read a post as the same when most of its words are, never a short or different one", () => {
    expect(sameText(COPY, `${COPY} https://lnkd.in/x`)).toBe(true);
    expect(sameText("Join us Friday!", "Join us Friday!")).toBe(true);
    expect(sameText(COPY, "Holiday installs are the easy part. Keeping them is where the real growth is.")).toBe(false);
    expect(sameText("", COPY)).toBe(false);
  });

});

// The QA hunt of 29 Nov 2026 on this sweep's first version (qa-bug-hunt/bug-report-20261129-093139-older-three.md).
describe("the sent-posts sweep, after the QA hunt", () => {
  const W = (rows: Array<Record<string, unknown>>, extra: Record<string, Array<Record<string, unknown>>> = {}) => fakeDb({
    scheduled_posts: rows,
    sprout_profiles: [{ id: "prof-row", client_id: "c1", sprout_profile_id: 7001 }, ...(extra.sprout_profiles ?? [])],
    clients: [{ id: "c1", sprout_customer_id: "cust-1" }, ...(extra.clients ?? [])],
  });
  const pub = (text: string, at: string, profile = "7001"): SproutPost => ({ text, created_time: at, perma_link: `https://x/${at}`, profile_id: profile });
  const row = (over: Record<string, unknown> = {}) => sent({ scheduled_time: "2026-11-10T12:00:00Z", created_at: "2026-11-03T09:00:00Z", ...over });

  it("SP-1: never gives a published post to a second sent post in a later sweep", async () => {
    const db = W([row({ id: "week1" }), row({ id: "week2", scheduled_time: "2026-11-17T12:00:00Z" })]);
    const sprout = async () => [pub(COPY, "2026-11-10T12:00:00Z")];
    await settleSentPosts(db, { now: () => new Date("2026-11-10T13:00:00Z"), listPosts: sprout });
    expect((await settleSentPosts(db, { now: () => new Date("2026-11-17T13:00:00Z"), listPosts: sprout })).published).toEqual([]);
    expect(db.tables.scheduled_posts.find((r: { id: string }) => r.id === "week1")).toMatchObject({ status: "published", published_post: "https://x/2026-11-10T12:00:00Z", published_at: "2026-11-10T12:00:00Z" });
  });

  it("SP-2: gives a published post to the sent post whose time is nearest", async () => {
    const db = W([row({ id: "nov10" }), row({ id: "nov17", scheduled_time: "2026-11-17T12:00:00Z" })]);
    const out = await settleSentPosts(db, { now: () => new Date("2026-11-18T10:00:00Z"), listPosts: async () => [pub(COPY, "2026-11-17T12:00:00Z")] });
    expect(out.published).toEqual(["nov17"]);
  });

  it("SP-3: a profile whose read fails is skipped, and the others are still marked", async () => {
    const db = W(
      [row({ id: "c1-post" }), row({ id: "c2-post", client_id: "c2", profile_id: "prof-2" })],
      { sprout_profiles: [{ id: "prof-2", client_id: "c2", sprout_profile_id: 8002 }], clients: [{ id: "c2", sprout_customer_id: "cust-2" }] },
    );
    const out = await settleSentPosts(db, {
      now: () => new Date("2026-11-11T10:00:00Z"),
      listPosts: async (_ids, o) => { if (o.customerId === "cust-1") throw new Error("Sprout's post list did not answer (403)."); return [pub(COPY, "2026-11-10T12:00:00Z", "8002")]; },
    });
    expect(out).toMatchObject({ published: ["c2-post"], skipped: ["7001"] });
  });

  it("SP-4: reads Sprout newest first, so a post just published is never cut by the page limit", async () => {
    let sort: unknown = null;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sort = JSON.parse(String(init.body)).sort;
      return new Response(JSON.stringify({ data: [{ text: COPY, created_time: "2026-11-28T12:00:00Z", customer_profile_id: 7001 }], paging: { total_pages: 1 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const posts = await listRecentPosts(["7001"], { since: new Date("2026-11-20T00:00:00Z"), until: new Date("2026-11-28T14:00:00Z"), fetchImpl, token: async () => "t", sleep: async () => {} });
    expect(sort).toEqual(["created_time:desc"]);
    expect(posts[0]).toMatchObject({ profile_id: "7001", created_time: "2026-11-28T12:00:00Z" });
  });

  it("SP-5: a longer, different post holding most of a short post's words is not the same post", () => {
    expect(sameText("Our webinar on mobile growth starts tomorrow, register now", "Missed our webinar on mobile growth? The recording is up now, and the follow-up starts tomorrow.")).toBe(false);
  });

  it("reads Unicode text in either form as the same words", () => {
    expect(sameText("Café crème brûlée launch is live today", "Cafe\u0301 cre\u0300me bru\u0302le\u0301e launch is live today".normalize("NFD"))).toBe(true);
  });

  it("stops reading new profiles once the minute's budget is spent", async () => {
    const db = W(
      [row({ id: "a" }), row({ id: "b", client_id: "c2", profile_id: "prof-2" })],
      { sprout_profiles: [{ id: "prof-2", client_id: "c2", sprout_profile_id: 8002 }], clients: [{ id: "c2", sprout_customer_id: "cust-2" }] },
    );
    let t = Date.parse("2026-11-11T10:00:00Z");
    const out = await settleSentPosts(db, { now: () => new Date(t), listPosts: async () => { t += SWEEP_BUDGET_MS + 1; return []; } });
    expect(out.skipped).toHaveLength(1);
  });

  it("also finds a send Sprout never confirmed, once the profile published it", async () => {
    const db = W([row({ id: "u", status: "unconfirmed" })]);
    expect((await settleSentPosts(db, { now: () => new Date("2026-11-11T10:00:00Z"), listPosts: async () => [pub(COPY, "2026-11-10T12:00:00Z")] })).published).toEqual(["u"]);
  });
});
