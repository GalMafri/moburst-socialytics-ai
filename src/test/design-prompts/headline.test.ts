import { describe, expect, it } from "vitest";
import { headlineFrom } from "../../../supabase/functions/generate-post-image/design-prompts/headline";

describe("headlineFrom", () => {
  it("stops before a list colon", () => {
    expect(headlineFrom("3 things our attorneys would never do after a car accident:\n\n1. Talk to the insurer")).toBe(
      "3 things our attorneys would never do after a car accident",
    );
  });
  it("keeps a short sentence whole and drops hashtags", () => {
    expect(headlineFrom("Growth doesn't happen by chance. It's engineered. #growth")).toBe("Growth doesn't happen by chance");
  });
  it("never ends on a connective", () => {
    expect(headlineFrom("Here is what to do after a crash when the other driver leaves the scene quietly")).not.toMatch(/\b(after|when|the|a)$/);
  });
  it("is empty for empty copy", () => {
    expect(headlineFrom("")).toBe("");
    expect(headlineFrom(null)).toBe("");
  });
});

describe("headlineFrom keeps the question", () => {
  it("keeps a question mark and drops a full stop", async () => {
    const { headlineFrom } = await import("../../../supabase/functions/generate-post-image/design-prompts/headline");
    expect(headlineFrom("Where does mobile growth stall first?\n\nUsually, not in budget.")).toBe("Where does mobile growth stall first?");
  });
});
