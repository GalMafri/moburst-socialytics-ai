import { describe, expect, it, vi } from "vitest";
import {
  LINKEDIN_CAROUSEL_SIZES, canChooseOrientation, checkSize, cleanOrientation, jobShape, orientedUploadSize, plannerShape,
} from "../../../functions/_shared/design/platformSize";
import { readUploadSize } from "../../../functions/design-request/design/platformSizeDb";
import { rememberOrientation, storedOrientation } from "../../../functions/design-request/design/orientationDb";
import { createDesign } from "../../../functions/design-request/create";
import { fakeDb } from "../../support/lifecycleFakeDb";

// A LinkedIn carousel or document is made vertical or horizontal, as the
// person chooses. The choice is kept on the post (calendar_posts.raw), read
// again by every later design, and a post with no choice is made as before.

describe("the two shapes a LinkedIn carousel can have", () => {
  it("are LinkedIn's document sizes: 1080x1350 vertical and 1920x1080 horizontal, both ones the app can draw", () => {
    expect(LINKEDIN_CAROUSEL_SIZES.vertical).toEqual({ width: 1080, height: 1350 });
    expect(LINKEDIN_CAROUSEL_SIZES.horizontal).toEqual({ width: 1920, height: 1080 });
    for (const size of Object.values(LINKEDIN_CAROUSEL_SIZES)) expect(checkSize(size, "carousel").ok).toBe(true);
  });

  it("reads a choice only when it is one of the two", () => {
    expect(cleanOrientation("vertical")).toBe("vertical");
    expect(cleanOrientation("horizontal")).toBe("horizontal");
    for (const v of ["Vertical", "square", "", null, undefined, 4]) expect(cleanOrientation(v)).toBeNull();
  });

  it("is offered on a LinkedIn carousel or document, and nowhere else", () => {
    expect(canChooseOrientation({ platform: "LinkedIn", format: "Carousel" })).toBe(true);
    expect(canChooseOrientation({ platform: "linkedin", format: "Document/PDF" })).toBe(true);
    for (const post of [
      { platform: "LinkedIn", format: "Single image" }, { platform: "LinkedIn", format: "Story" }, { platform: "LinkedIn", format: "Video" },
      { platform: "Instagram", format: "Carousel" }, { platform: "Facebook", format: "Carousel" }, { platform: null, format: "Carousel" },
    ]) expect(canChooseOrientation(post)).toBe(false);
  });

  it("makes the request's size from the choice, as a carousel row, and nothing for a post that cannot choose", () => {
    expect(orientedUploadSize({ platform: "LinkedIn", format: "Carousel" }, "horizontal")).toEqual({ platform: "linkedin", format: "carousel", orientation: "horizontal", width: 1920, height: 1080 });
    expect(orientedUploadSize({ platform: "LinkedIn", format: "PDF" }, "vertical")).toEqual({ platform: "linkedin", format: "carousel", orientation: "vertical", width: 1080, height: 1350 });
    expect(orientedUploadSize({ platform: "Instagram", format: "Carousel" }, "horizontal")).toBeNull();
    expect(orientedUploadSize({ platform: "LinkedIn", format: "Carousel" }, null)).toBeNull();
  });

  it("gives the job its page and delivered size, and keeps the size out of the platform_sizes record", () => {
    const wide = jobShape(orientedUploadSize({ platform: "LinkedIn", format: "Carousel" }, "horizontal"), false);
    expect(wide?.page).toEqual({ width: 1536, height: 864 });
    expect(wide?.deliver).toEqual({ width: 1920, height: 1080, format: "carousel" });
    const tall = jobShape(orientedUploadSize({ platform: "LinkedIn", format: "Carousel" }, "vertical"), false);
    expect(tall?.page).toEqual({ width: 1088, height: 1360 });
    expect(tall?.deliver).not.toHaveProperty("platform");
  });

  it("tells the planner a horizontal carousel is wide, and a vertical one nothing (4:5 is its usual page)", () => {
    expect(plannerShape(orientedUploadSize({ platform: "LinkedIn", format: "Carousel" }, "horizontal"), false)).toBe("wide frame (16:9)");
    expect(plannerShape(orientedUploadSize({ platform: "LinkedIn", format: "Carousel" }, "vertical"), false)).toBeNull();
  });
});

describe("the size a new request reads", () => {
  const table = [{ platform: "linkedin", format: "image", width: 1200, height: 1200 }];
  const read = (post: { platform: string; format: string }, o?: "vertical" | "horizontal" | null) => readUploadSize(fakeDb({ platform_sizes: table }), post, o);

  it("is the chosen shape for a LinkedIn carousel, whatever the table holds", async () => {
    expect(await read({ platform: "LinkedIn", format: "Carousel" }, "horizontal")).toMatchObject({ orientation: "horizontal", width: 1920, height: 1080 });
    expect(await read({ platform: "LinkedIn", format: "Document/PDF" }, "vertical")).toMatchObject({ orientation: "vertical", width: 1080, height: 1350 });
  });

  it("is what it always was when nothing was chosen, or the post cannot choose", async () => {
    expect(await read({ platform: "LinkedIn", format: "Carousel" })).toEqual({ platform: "linkedin", format: "image", width: 1200, height: 1200 });
    expect(await read({ platform: "LinkedIn", format: "Document/PDF" }, null)).toBeNull();
    expect(await read({ platform: "LinkedIn", format: "Single image" }, "horizontal")).toEqual({ platform: "linkedin", format: "image", width: 1200, height: 1200 });
  });
});

describe("the choice kept on the post", () => {
  const rows = () => ({ calendar_posts: [
    { client_id: "c1", post_key: "post:1", raw: { article: { title: "x" } } },
    { client_id: "c1", post_key: "post:2", raw: null },
  ] });

  it("is written beside what the post's raw already holds, and read back", async () => {
    const db = fakeDb(rows());
    await rememberOrientation(db, "c1", "post:1", "horizontal");
    expect(db.tables.calendar_posts[0].raw).toEqual({ article: { title: "x" }, carousel_orientation: "horizontal" });
    expect(await storedOrientation(db, "c1", "post:1")).toBe("horizontal");
    await rememberOrientation(db, "c1", "post:2", "vertical");
    expect(await storedOrientation(db, "c1", "post:2")).toBe("vertical");
  });

  it("reads nothing for a post with no choice, a post with no row, or a read that fails", async () => {
    const db = fakeDb(rows());
    expect(await storedOrientation(db, "c1", "post:1")).toBeNull();
    expect(await storedOrientation(db, "c1", "report-post-9")).toBeNull();
    await expect(rememberOrientation(db, "c1", "report-post-9", "vertical")).resolves.toBeUndefined();
    expect(await storedOrientation({ from: () => { throw new Error("down"); } }, "c1", "post:1")).toBeNull();
  });
});

describe("the create action", () => {
  const deps = () => ({
    db: fakeDb({ clients: [{ id: "c1", archived_at: null, satellite_site_id: null }], design_brand_settings: [{ client_id: "c1", confirmed_at: "2026-10-01T00:00:00Z" }], calendar_posts: [] }),
    requireMember: vi.fn(async () => "person-1"), now: () => new Date("2026-12-17T10:00:00Z"),
    filmedReason: vi.fn(async () => null), recordFilming: vi.fn(), start: vi.fn(async (_s: unknown, p: Record<string, unknown>) => ({ id: "req-1", ...p })),
  });
  const body = (extra: Record<string, unknown> = {}) => ({ client_id: "c1", calendar_post_key: "post:1", post_copy: "Hello", platform: "LinkedIn", format: "Carousel", ...extra });

  it("hands the choice on to the start, and nothing when there is none or it is not one of the two", async () => {
    const d = deps();
    await createDesign(d as never, body({ orientation: "horizontal" }));
    expect(d.start.mock.calls[0][1]).toMatchObject({ orientation: "horizontal" });
    for (const orientation of [undefined, "", "diagonal"]) {
      const s = deps();
      await createDesign(s as never, body({ orientation }));
      expect(s.start.mock.calls[0][1].orientation).toBeNull();
    }
  });
});
