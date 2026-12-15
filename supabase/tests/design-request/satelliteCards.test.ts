import { describe, expect, it, vi } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";
import { CARD_REQUEST, designedAsCards, isAdminUser, makeRequestCards } from "../../functions/design-request/satelliteCards";

// A Satellite site's design button in Socialytics makes the same text cards Satellites gets (15 Dec 2026).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

/** Records every update and the filters it was sent with. */
function recordingDb() {
  const updates: Array<{ table: string; values: Row; filters: Array<[string, unknown]> }> = [];
  const db = {
    from(table: string) {
      return {
        update(values: Row) {
          const entry = { table, values, filters: [] as Array<[string, unknown]> };
          updates.push(entry);
          const chain = { eq(col: string, v: unknown) { entry.filters.push([col, v]); return chain; }, then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok) };
          return chain;
        },
      };
    },
  };
  return { db, updates };
}

const NOW = new Date("2026-12-15T08:00:00Z");
const request: Row = { id: "req-1", client_id: "ssh", calendar_post_key: "post:22", platform: "LinkedIn", format: "Single image", post_copy: "Reels that tell one story.", requested_by: "person-1", note: "Bigger headline" };

describe("designedAsCards", () => {
  it("is a Satellite site's still or carousel", () => {
    expect(designedAsCards({ satellite_site_id: 26 }, "Single image", "LinkedIn")).toBe(true);
    expect(designedAsCards({ satellite_site_id: 26 }, "Carousel", "LinkedIn")).toBe(true);
    expect(designedAsCards({ satellite_site_id: 26 }, "Document", "LinkedIn")).toBe(true);
  });

  it("is never a video, filmed footage, or a client that is not a Satellite site", () => {
    expect(designedAsCards({ satellite_site_id: 26 }, "Reel", "Instagram")).toBe(false);
    expect(designedAsCards({ satellite_site_id: 26 }, "Video", "TikTok")).toBe(false);
    expect(designedAsCards({ satellite_site_id: 26 }, "Single image", "LinkedIn", "ssh/post.mp4")).toBe(false);
    expect(designedAsCards({ satellite_site_id: null }, "Single image", "LinkedIn")).toBe(false);
    expect(designedAsCards(null, "Single image", "LinkedIn")).toBe(false);
  });

  it("starts the request past planning, so the picture planner never takes it", () => {
    expect(CARD_REQUEST).toEqual({ options_wanted: 1, stage: "designing" });
  });
});

describe("isAdminUser", () => {
  it("is a person with the admin role, and nobody else", async () => {
    const db = fakeDb({ user_roles: [{ user_id: "a", role: "admin" }, { user_id: "m", role: "moburst_user" }] });
    expect(await isAdminUser(db, "a")).toBe(true);
    expect(await isAdminUser(db, "m")).toBe(false);
    expect(await isAdminUser(db, "nobody")).toBe(false);
    expect(await isAdminUser(db, null)).toBe(false);
  });
});

describe("makeRequestCards", () => {
  it("makes the post's cards for the person who pressed, with the note, and ends the request ready", async () => {
    const { db, updates } = recordingDb();
    const make = vi.fn(async () => ({ iterationId: "it-1", slides: 1 }));
    await makeRequestCards({ db, make, now: () => NOW }, request);
    expect(make).toHaveBeenCalledWith(
      { id: "req-1", client_id: "ssh", post_key: "post:22", platform: "LinkedIn", format: "Single image", copy: "Reels that tell one story." },
      { actAs: "person-1", actor: "user", executionId: "req-1", note: "Bigger headline" },
    );
    expect(updates).toEqual([{
      table: "design_requests",
      values: { status: "ready", stage: "ready", options_ready: 1, ended_at: NOW.toISOString(), updated_at: NOW.toISOString() },
      filters: [["id", "req-1"], ["status", "preparing"]],
    }]);
  });

  it("ends the request as not made, with the reason, when the cards cannot be made", async () => {
    const { db, updates } = recordingDb();
    const make = vi.fn(async () => { throw new Error("The card figures do not match the post."); });
    await makeRequestCards({ db, make, now: () => NOW }, request);
    expect(updates).toHaveLength(1);
    expect(updates[0].values).toMatchObject({ status: "closed", end_reason: "no_design", error: "The card figures do not match the post." });
    // A request cancelled meanwhile stays cancelled.
    expect(updates[0].filters).toContainEqual(["status", "preparing"]);
  });
});
