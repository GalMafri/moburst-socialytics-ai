// @vitest-environment node
// A post sent to Sprout is marked published once it shows among the profile's published posts (P61-03, QA 22 Nov
// 2026: nothing read Sprout back, so a sent post read "scheduled" forever; Moburst's LinkedIn post of 10 Nov still
// did on 29 Nov). Sprout's own read of a publishing post always answers PENDING (Publishing Post Limitations), so the
// profile's published posts are read and the post found by its words.
import { describe, expect, it } from "vitest";
import { sameText, sentSweepDue, settleSentPosts } from "../../functions/run-scheduled-jobs/sentPosts";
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
