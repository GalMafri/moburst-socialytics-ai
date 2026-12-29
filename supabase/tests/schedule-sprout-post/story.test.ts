import { describe, expect, it } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";
import { STORY_NOT_SCHEDULABLE } from "../../functions/_shared/sprout/publishRules";
import { pageProblem, sentPlatform, storedPost, storyProblem } from "../../functions/schedule-sprout-post/story";

// schedule-sprout-post refuses a Story by the format the calendar holds for
// the post, whatever the request says.

const posts = [
  { client_id: "c1", post_key: "post:feed", platform: "Instagram", format: "Single image" },
  { client_id: "c1", post_key: "post:story", platform: "Instagram", format: "Story", story_of: "post:feed" },
  { client_id: "c1", post_key: "post:fb-story", platform: "Facebook", format: "Story" },
  { client_id: "c2", post_key: "post:other-client", platform: "Instagram", format: "Story" },
];

const storedStoryProblem = async (db: unknown, clientId: string, key: string | null) => storyProblem(await storedPost(db, clientId, key));

describe("the calendar's own format decides", () => {
  it("refuses a post the calendar holds as a Story", async () => {
    const db = fakeDb({ calendar_posts: posts });
    expect(await storedStoryProblem(db, "c1", "post:story")).toBe(STORY_NOT_SCHEDULABLE);
    expect(await storedStoryProblem(db, "c1", "post:fb-story")).toBe(STORY_NOT_SCHEDULABLE);
  });

  it("lets a feed post, a post the calendar doesn't hold, and another client's post through", async () => {
    const db = fakeDb({ calendar_posts: posts });
    expect(await storedStoryProblem(db, "c1", "post:feed")).toBeNull();
    expect(await storedStoryProblem(db, "c1", "post:missing")).toBeNull();
    expect(await storedStoryProblem(db, "c1", "post:other-client")).toBeNull();
    expect(await storedStoryProblem(db, "c1", null)).toBeNull();
  });
});

describe("the page a shared post is sent to", () => {
  const shared = { platform: "Instagram", format: "Carousel", also_on: "Facebook" };

  it("names the send after the page's own network", () => {
    expect(sentPlatform(shared, "facebook", "Instagram")).toBe("Facebook");
    expect(sentPlatform(shared, "fb_instagram_account", "Facebook")).toBe("Instagram");
  });

  it("keeps what the request says for every other post", () => {
    expect(sentPlatform({ platform: "LinkedIn", format: "Carousel" }, "linkedin_company", "LinkedIn")).toBe("LinkedIn");
    expect(sentPlatform(null, "facebook", "Facebook")).toBe("Facebook");
    expect(sentPlatform(null, "facebook", null)).toBeNull();
  });

  it("refuses a page the post is not for", () => {
    expect(pageProblem(shared, "linkedin_company")).toBe("This post is for Instagram and Facebook.");
    expect(pageProblem(shared, "facebook", true)).toBeNull();
    expect(pageProblem(shared, "facebook")).toBeNull();
    expect(pageProblem({ platform: "LinkedIn", format: "Carousel" }, "linkedin_company")).toBeNull();
  });

  it("refuses the page a post was taken off, when it is sent as one of its two pages", () => {
    const takenOff = { platform: "Instagram", format: "Carousel", also_on: null };
    expect(pageProblem(takenOff, "facebook", true)).toBe("This post is for Instagram.");
    expect(pageProblem(takenOff, "fb_instagram_account", true)).toBeNull();
    // Every other send of a post on one platform is as it was.
    expect(pageProblem(takenOff, "facebook")).toBeNull();
  });
});
