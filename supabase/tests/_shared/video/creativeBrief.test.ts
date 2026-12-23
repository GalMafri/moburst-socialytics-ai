// @vitest-environment node
import { describe, expect, it } from "vitest";
import { framePrompt } from "../../../functions/_shared/video/clip.ts";
import { directVideo, planningRules } from "../../../functions/_shared/video/creativeBrief.ts";

const request = { visual_direction: "Illustrated fridge door swinging open on a pile of leftover containers, with bold on-screen text building to 'the thinking is harder than the cooking'." };
const original = {
  headline: ["Full fridge. Zero dinner ideas.", "Thinking beats cooking for hard."],
  footage: "A photorealistic shot of a full fridge opening in a sunlit cream kitchen.",
  picture: "A kitchen.",
  text_style: "Bold type at the top.",
};

describe("the video brief survives the planner", () => {
  it("locks the reveal before the clip and the opening frame are ordered", () => {
    const brief = directVideo(original, request);
    expect(brief.headline).toEqual([original.headline[0], "the thinking is harder than the cooking"]);
    expect(brief.footage).toContain("fridge opening");
    expect(brief.picture).toEqual(brief.footage);
    for (const p of [brief.footage!, framePrompt(brief.footage!, "RULES")]) {
      expect(p).toMatch(/illustrat/i);
      expect(p).not.toMatch(/photorealistic|as one photograph|thinking is harder/i);
    }
    expect(planningRules(request)).toMatch(/illustrat/i);
    expect(directVideo(brief, request)).toEqual(brief);
    expect(original.headline[1]).toBe("Thinking beats cooking for hard.");
  });
  it("preserves exact quoted beats including punctuation, and ignores scene dialogue", () => {
    const visual_direction = "Opening text “We’re out!” then closing line “What’s left?”";
    expect(directVideo(original, { visual_direction }).headline).toEqual(["We’re out!", "What’s left?"]);
    expect(directVideo(original, { visual_direction: 'An actor says "take two" while eating.' }).headline).toEqual(original.headline);
    expect(directVideo(original, { visual_direction: "Text: 'It's your turn.'" }).headline).toEqual(["It's your turn."]);
  });
  it("reads the medium from positive visual directions only", () => {
    for (const visual_direction of ["Live action kitchen. On-screen text “Animation starts here”", "No 3D animation. Use live action."]) {
      expect(directVideo(original, {visual_direction}).footage).toContain("Visual medium: live action.");
    }
  });
  it("honors a regeneration note that replaces or removes a prior quote", () => {
    const visual_direction = "Closing line “Old copy”";
    const replacement = directVideo(original, {visual_direction, note: "Replace the closing line “Old copy” with “New copy”"});
    expect(replacement.headline).toEqual([original.headline[0], "New copy"]);
    expect(directVideo(original, {visual_direction, note: "Remove the title “Old copy”"}).headline).toEqual(original.headline);
    expect(directVideo(original, {visual_direction, note: "No on-screen text"}).headline).toEqual([]);
  });
  it("does not restore copy explicitly removed or force animated captions to animate the scene", () => {
    expect(directVideo(original, { visual_direction: 'Remove the title “Old copy”. Keep the kitchen.' }).headline).toEqual(original.headline);
    expect(directVideo(original, { visual_direction: 'A busy kitchen with animated captions.' }).footage).toBe(original.footage);
    expect(directVideo(original, { visual_direction: 'Animated illustration of a fridge with text “Meal prep”' }).headline).toEqual(["Meal prep"]);
    expect(directVideo(original, { visual_direction: 'An animated fridge swings open.' }).footage).toMatch(/animation/i);
  });
  it("does not add type to a textless plan or restyle uploaded footage", () => {
    expect(directVideo({...original, headline: []}, request).headline).toEqual([]);
    expect(directVideo(original, {...request, footage_path: "camera.mp4"})).toEqual(original);
    expect(directVideo(original, {})).toEqual(original);
  });
  it("does not repeat a payoff already in the hook or break deliberate visual style overrides", () => {
    expect(directVideo({...original, headline: ["The thinking is harder than the cooking."]}, request).headline).toEqual(["the thinking is harder than the cooking"]);
    const changed = directVideo(original, {...request, note: 'Use live action. Closing line: “Dinner, sorted.”'});
    expect(changed.headline.at(-1)).toBe("Dinner, sorted.");
    expect(changed.footage).not.toMatch(/illustrat/i);
    expect(framePrompt(changed.footage!, "")).toMatch(/photograph/);
    expect(directVideo(original, { visual_direction: "No animation. Use a real kitchen." }).footage).toEqual(original.footage);
  });
  it("keeps non-photographic media distinct from photography and preserves quiet defaults", () => {
    for (const [style,expected] of [["Clay stop-motion","stop-motion"],["3D animation","3D"],["Watercolor illustration","watercolor"]]) {
      const b = directVideo(original, {visual_direction: style + " of a busy kitchen"});
      const frame = framePrompt(b.footage!, "RULES");
      expect(frame.toLowerCase()).toContain(expected.toLowerCase());
      expect(frame).not.toContain("as one photograph");
    }
    expect(planningRules({footage_path:"a.mov"})).toBe("");
  });
});
