// @vitest-environment node
// A Satellite post's status (spec 2026-12-09-satellite-publisher-design.md, section 5): worked out from what is
// stored, never stored. One case per row of the spec's table, in its order, then Review Focus 3: an approval is for
// the design and copy it saw, and only a copy edit or a new design sets it aside.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { copyHash, satellitePostStatus, type StatusInput } from "../../../functions/_shared/satellite/status";

const SEEN = "hash-of-the-copy-seen";
const design = { id: "it-1", media_urls: ["https://cdn.example.com/1.png"] };
const base: StatusInput = { copyHash: SEEN, selected: design, openRequest: false, review: null, result: null, reviewRequired: true };
const approved = { decision: "approved" as const, iteration_id: "it-1", copy_hash: SEEN };
const rejected = { decision: "rejected" as const, iteration_id: "it-1", copy_hash: SEEN };
const status = (over: Partial<StatusInput>) => satellitePostStatus({ ...base, ...over });

describe("satellitePostStatus", () => {
  it("is posted, post_failed or skipped once Satellites reported that result, whatever else is true", () => {
    expect(status({ result: { status: "posted" } })).toBe("posted");
    expect(status({ result: { status: "failed" } })).toBe("post_failed");
    expect(status({ result: { status: "skipped" }, review: rejected, selected: null, openRequest: true })).toBe("skipped");
  });

  it("is rejected when rejected and neither the copy nor the design changed since", () => {
    expect(status({ review: rejected })).toBe("rejected");
    // A rejection of a post that had no design and still has none stands too.
    expect(status({ selected: null, review: { ...rejected, iteration_id: null } })).toBe("rejected");
  });

  it("is designing with no design yet and a design request open", () => {
    expect(status({ selected: null, openRequest: true })).toBe("designing");
  });

  it("is no_design with no design and no open request", () => {
    expect(status({ selected: null })).toBe("no_design");
    // A selected design with no picture is no design.
    expect(status({ selected: { id: "it-1", media_urls: [] } })).toBe("no_design");
  });

  it("is needs_review with a design, review on, and the current copy and design not approved", () => {
    expect(status({})).toBe("needs_review");
    // A new design request for a post that has a design leaves it as it stands.
    expect(status({ openRequest: true })).toBe("needs_review");
  });

  it("is ready with a design and review off, or the current copy and design approved", () => {
    expect(status({ reviewRequired: false })).toBe("ready");
    expect(status({ review: approved })).toBe("ready");
  });

  it("puts an approved post back to needs_review after a copy edit", () => {
    expect(status({ review: approved, copyHash: "hash-of-the-edited-copy" })).toBe("needs_review");
  });

  it("puts an approved post back to needs_review after a new design", () => {
    expect(status({ review: approved, selected: { id: "it-2", media_urls: ["https://cdn.example.com/2.png"] } })).toBe("needs_review");
  });

  it("drops a rejection once the copy or the design changed, and goes by the design and review rules", () => {
    expect(status({ review: rejected, copyHash: "hash-of-the-edited-copy" })).toBe("needs_review");
    expect(status({ review: rejected, selected: { id: "it-2", media_urls: ["https://cdn.example.com/2.png"] }, reviewRequired: false })).toBe("ready");
    expect(status({ review: { ...rejected, iteration_id: null }, selected: null, openRequest: true, copyHash: "hash-of-the-edited-copy" })).toBe("designing");
  });

  it("counts a review made with no copy hash for nothing", () => {
    expect(status({ review: { ...approved, copy_hash: null } })).toBe("needs_review");
  });
});

describe("copyHash", () => {
  const copy = { copy: "Five benefits veterans miss.", hashtags: ["#veterans"], cta: "Read the article" };

  it("is the SHA-256 hex of the copy, hashtags and CTA", async () => {
    const expected = createHash("sha256").update(JSON.stringify([copy.copy, copy.hashtags, copy.cta])).digest("hex");
    expect(await copyHash(copy)).toBe(expected);
    expect(await copyHash({ copy: null, hashtags: null, cta: null })).toBe(await copyHash({ copy: "", hashtags: [], cta: "" }));
  });

  it("changes with any of the three and nothing else", async () => {
    const seen = await copyHash(copy);
    expect(await copyHash({ ...copy })).toBe(seen);
    expect(await copyHash({ ...copy, copy: "Six benefits veterans miss." })).not.toBe(seen);
    expect(await copyHash({ ...copy, hashtags: ["#veterans", "#va"] })).not.toBe(seen);
    expect(await copyHash({ ...copy, cta: null })).not.toBe(seen);
  });
});
