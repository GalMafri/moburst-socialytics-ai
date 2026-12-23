// @vitest-environment node
// The finished video checked before it reaches a post (16 Dec 2026).
import { describe, expect, it } from "vitest";
import { REVIEW_REASONS, reviewVideo } from "../../../functions/video-worker/video/review";
import { parseComposed } from "../../../functions/_shared/video/compose";
import { REASONS } from "../../../functions/_shared/video/clip";

const want = { width: 1080, height: 1920, seconds: 8 };
const made = { seconds: 8.02, audio: 1, width: 1080, height: 1920 };
const input = { copy: ["Fresh every morning"], show_logo: true };
const typed = { hook_kind: "type", hook_path: "c1/canva-finish/job-1/title-1.png", hook_box: { x: 100, y: 1200, width: 800, height: 200 }, title_backing_read: true, repairs: true, logo_pick: { file: "other", path: "c/logo-dark.png", size: [600, 200], by: "grounds", shows: { other: 5.1 } } };

describe("the frame the join reports", () => {
  it("is read from the last line alone, as the sandbox hands it back", () => {
    const got = parseComposed("COMPOSED 500000 8.02 1 1088x1936")!;
    expect(reviewVideo(got, want, typed, input)).toEqual({ ok: false, reason: REVIEW_REASONS.size });
    expect(reviewVideo(parseComposed("COMPOSED 500000 8.02 1 1080x1920")!, want, typed, input)).toEqual({ ok: true });
  });
});

describe("the final check", () => {
  it("a video at its size and length, with its headline and logo as decided, goes to its post", () => {
    expect(reviewVideo(made, want, typed, input)).toEqual({ ok: true });
  });
  it("a video at another size is not used", () => {
    expect(reviewVideo({ ...made, width: 1088, height: 1936 }, want, typed, input)).toEqual({ ok: false, reason: REVIEW_REASONS.size });
  });
  it("a join from before the frame line is not held to a size it did not report", () => {
    expect(reviewVideo({ seconds: 8, audio: 1 }, want, typed, input)).toEqual({ ok: true });
  });
  it("a generated video more than half a second from 8 seconds is not used; a filmed one is its own length", () => {
    expect(reviewVideo({ ...made, seconds: 5.2 }, want, typed, input)).toEqual({ ok: false, reason: REVIEW_REASONS.length });
    expect(reviewVideo({ ...made, seconds: 34 }, { ...want, seconds: null }, typed, { ...input, footage_upload: "f.mp4" })).toEqual({ ok: true });
  });
  it("a silent clip, or one with writing of its own, is not used", () => {
    expect(reviewVideo({ ...made, audio: 0 }, want, typed, input)).toEqual({ ok: false, reason: REASONS.silent });
    expect(reviewVideo(made, want, { ...typed, footage_writing: { writing: true, where: "a shop sign" } }, input)).toEqual({ ok: false, reason: REASONS.writing });
  });
  it("a headline that was not set is not used", () => {
    const { hook_path: _p, ...unset } = typed;
    expect(reviewVideo(made, want, unset, input)).toEqual({ ok: false, reason: REVIEW_REASONS.type });
  });
  it("a headline whose letters no font could draw is not used", () => {
    expect(reviewVideo(made, want, { ...typed, title_missing_letters: true }, input)).toEqual({ ok: false, reason: REVIEW_REASONS.letters });
  });
  it("a headline that needed a backing and has none is not used", () => {
    expect(reviewVideo(made, want, { ...typed, title_needs_backing: true, title_backing: false }, input)).toEqual({ ok: false, reason: REVIEW_REASONS.backing });
    expect(reviewVideo(made, want, { ...typed, title_needs_backing: true, title_backing: true }, input)).toEqual({ ok: true });
  });
  it("a logo that needed a plate and has none is not used", () => {
    const weak = { ...typed, logo_pick: { file: null, path: "c/logo.png", size: [600, 200], by: "one", shows: { stored: 1.96 } } };
    expect(reviewVideo(made, want, weak, input)).toEqual({ ok: false, reason: REVIEW_REASONS.plate });
    expect(reviewVideo(made, want, { ...weak, logo_plate: { path: "c1/canva-finish/job-1/logo-plate.png", pad: 36, size: [672, 272] } }, input)).toEqual({ ok: true });
  });
  it("a video joined before the repairs existed keeps its logo as it was", () => {
    const old = { logo_pick: { file: null, path: "c/logo.png", size: [600, 200], by: "none" } };
    expect(reviewVideo(made, want, old, input)).toEqual({ ok: true });
  });
});

it("rejects a missing or duplicated payoff only on a generated sequence", () => {
  const pair = { copy: ["Hook", "Payoff"], title_sequence: true };
  expect(reviewVideo(made, want, typed, pair)).toEqual({ ok: false, reason: REVIEW_REASONS.type });
  const complete = { ...typed, payoff_box: typed.hook_box, payoff_path: "payoff.png" };
  expect(reviewVideo(made, want, complete, pair)).toEqual({ ok: true });
  expect(reviewVideo(made, want, { ...complete, payoff_path: typed.hook_path }, pair).ok).toBe(false);
  expect(reviewVideo(made, want, typed, { ...pair, footage_upload: "clip.mp4" }).ok).toBe(true);
  expect(reviewVideo(made, want, typed, { copy: pair.copy }).ok).toBe(true);
});
