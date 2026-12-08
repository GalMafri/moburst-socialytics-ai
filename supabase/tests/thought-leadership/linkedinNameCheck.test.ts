// @vitest-environment node
// B8-06: the name check is the only proof the member who signed in is the person, so a member whose name is a single
// word (no family name) must not pass for every person who has that word in their name.
import { describe, expect, it } from "vitest";
import { nameMatches } from "../../functions/_shared/linkedin/oauth.ts";

const dana = { full_name: "Dana Levi", linkedin_slug: "dana-levi-4a1b2c" };

describe("nameMatches with a one-word member name", () => {
  it("does not match a member with only a first name", () => {
    expect(nameMatches(dana, { name: "Dana", givenName: "Dana", familyName: "" })).toBe(false);
    expect(nameMatches(dana, { name: "Levi", givenName: "", familyName: "Levi" })).toBe(false);
    expect(nameMatches(dana, { name: "Dana", givenName: "", familyName: "" })).toBe(false);
  });
  it("still matches a member with both names", () => {
    expect(nameMatches(dana, { name: "Dana Levi", givenName: "Dana", familyName: "Levi" })).toBe(true);
  });
});
