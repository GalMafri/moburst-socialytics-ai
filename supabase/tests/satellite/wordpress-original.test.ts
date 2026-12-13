import { describe, expect, it } from "vitest";
import { wpOriginalUpload } from "../../functions/_shared/satellite/wordpress";

describe("wpOriginalUpload", () => {
  it.each([
    ["https://socialstrategyhub.com/wp-content/uploads/sites/20/2026/04/socialstrategyhub-com-favicon-20260420-300x300.png", "https://socialstrategyhub.com/wp-content/uploads/sites/20/2026/04/socialstrategyhub-com-favicon-20260420.png"],
    ["https://a.example/wp-content/uploads/2026/01/logo-1024x256.jpg?ver=2", "https://a.example/wp-content/uploads/2026/01/logo.jpg"],
    ["https://a.example/wp-content/uploads/2026/01/logo.png", null],
    ["https://a.example/images/logo-300x300.png", null],
    ["https://a.example/wp-content/uploads/2026/01/logo-300x300.svg", null],
    ["not a url", null],
  ])("%s", (given, want) => {
    expect(wpOriginalUpload(given)).toBe(want);
  });
});
