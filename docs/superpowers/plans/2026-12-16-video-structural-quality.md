# Videos that come out right: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every finished video has a headline set as real type, a visible logo, the right shape and length, and is measured before it is marked done.

**Architecture:** A format table says what each platform and format needs. A pure layout function sets the headline with the existing renderer (`_shared/render/layers.ts`). Footage grounds under the headline and the logo are read before assembly and decide a backing or a plate. A `review` step measures the finished file. A rejected opening frame is drawn again with its reasons.

**Tech Stack:** Deno edge functions (TypeScript), vitest in CI, resvg-wasm and opentype via `_shared/render`, ffmpeg in the sandbox scripts.

**Spec:** `docs/superpowers/specs/2026-12-16-video-structural-quality-design.md`

## Global Constraints

- Nothing runs on the laptop. Every red and green check is a push of the branch and a read of the `checks` workflow in CI.
- Paid calls only through `paid.fetch`; never edit `_shared/api` or `_shared/cost`.
- No client named in code; every value works for every client.
- No headline drawn by an image model; no extra paid clip ordered by a retry.
- Org writing rules apply to every user-facing string (no em dashes, plain words).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A headline whose copy is one very long word (a URL or a hashtag) wider than the safe area at the floor size: it is set at the floor, broken at characters, and never runs off the frame. Test in Task 2.
2. A Hebrew or Arabic headline: right-to-left lines set and measured like the cards. Test in Task 2.
3. A copy with an emoji the font cannot draw: the emoji is left out and the words stay exact. Test in Task 2.
4. A client with one logo file on a light ground: today never read; now read and plated. Test in Task 4.
5. A job that was mid-way on the old path at deploy (drawn layer at `assemble`): it finishes with the old placement. Test in Task 3.

---

### Task 1: Format table

**Files:**
- Create: `supabase/functions/_shared/video/formats.ts`
- Modify: `supabase/functions/_shared/video/videoSize.ts` (`isLongVideoFormat`, `LONG_VIDEO_NOT_YET` read the table), `supabase/functions/_shared/video/compose.ts` (`captionsAss` size from the table), `supabase/functions/design-request/week.ts` and `src/lib/designWeek.ts` (leave a `made: false` post out with its reason), `src/components/reports/calendar/PostDesign.tsx` (button `why`)
- Test: `supabase/tests/_shared/video/formats.test.ts`, existing `videoSize.test.ts`, `compose.test.ts`, `supabase/tests/design-request/week.test.ts`

**Interfaces:**
- Produces: `type Orientation = "vertical" | "square" | "landscape"`; `interface VideoFormatSpec { made: boolean; why: string | null; seconds: number; safe: { top: number; bottom: number; left: number; right: number }; title: { size: number; floor: number; rows: number }; captions: { lines: number; words: number } }`; `videoFormat(post: { platform?: string | null; format?: string | null }, orientation: Orientation): VideoFormatSpec`; `orientationOf(frame: { width: number; height: number }): Orientation` (square within 5%).
- Values: seconds 8; safe vertical default `{ top: 0.12, bottom: 0.22, left: 0.06, right: 0.14 }`, square and landscape `0.06` all sides; title vertical `{ size: 0.055, floor: 0.042, rows: 4 }`, square `{ 0.06, 0.045, 4 }`, landscape `{ 0.075, 0.06, 3 }`; captions `{ lines: 0.042, words: 0.052 }` of the frame height. Long format: `made: false`, `why: LONG_VIDEO_NOT_YET`.

- [ ] Step 1: Tests `"a vertical Reel is made, 8 seconds, with the bottom 22% kept clear"`, `"a YouTube long_video is not made and says why"`, `"a LinkedIn square video takes the square sizes"`, `"captions on a 1920 frame are 80 and 100 px"` (from the table, not a constant), `"the week leaves a long video out with its reason and prices only the rest"`.
- [ ] Step 2: Push; expect those tests red in CI.
- [ ] Step 3: Implement; `isLongVideoFormat` keeps its signature and answers `!videoFormat(post, "vertical").made`.
- [ ] Step 4: Push; expect green.
- [ ] Step 5: Commit.

### Task 2: Headline layout

**Files:**
- Create: `supabase/functions/_shared/video/titleLayer.ts`
- Test: `supabase/tests/_shared/video/titleLayer.test.ts`

**Interfaces:**
- Consumes: `VideoFormatSpec`, `Orientation` (Task 1); `Faces`, `Spec`, `Span`, `Weight` (`_shared/render/layers.ts`); `balancedLines`, `palette`, `fontFamily` (`_shared/satellite/cards/layout.ts`).
- Produces: `interface TitleStyle { place: "top" | "middle" | "lower"; upper: boolean; weight: Weight }`; `titleStyleOf(textStyle: string): TitleStyle` (placement words as `hookPlacement`; weight 700 unless "regular" or "light"); `layTitle(args: { copy: string[]; frame: { width: number; height: number }; spec: VideoFormatSpec; style: TitleStyle; faces: Faces; family: string; logo: { x: number; y: number; width: number; height: number } | null; backing: { color: string } | null }): { spec: Spec; box: { x: number; y: number; width: number; height: number }; size: number; rows: number; atFloor: boolean }`.
- Rules: size `spec.title.size * H` stepping down by 2% to `floor * H` until rows ≤ `spec.title.rows`; width = frame width minus left and right safe; box inside the safe area; clear of the logo box by `0.03 * H`; white text with a dark outline `0.06 * size` and soft shadow; with backing, a rounded panel `radius 0.25 * size`, padding `0.35 * size`, fill `backing.color` at 0.85.

- [ ] Step 1: Tests: `"a 38-character line on a vertical frame wraps rather than shrinks below the floor"` (size ≥ 0.042 × 1920); `"the box stays inside the safe area"`; `"a top headline sits below the logo with a 3% gap"`; `"upper case only when the style says so"`; `"a backing panel is drawn behind the rows"`; Review Focus 1 to 3 (long word, right-to-left, undrawable emoji). Faces built from a font file in the test fixtures (the satellite card tests' font).
- [ ] Step 2: Push; expect red.
- [ ] Step 3: Implement.
- [ ] Step 4: Push; expect green.
- [ ] Step 5: Commit.

### Task 3: The title step sets real type

**Files:**
- Modify: `supabase/functions/video-worker/video/titleStep.ts` (draw becomes render; read-back removed), `supabase/functions/video-worker/video/steps.ts` (`titleDeps`, the `title_check` case, assembly placement), `supabase/functions/video-worker/video/hook.ts` (drawn-title prompt removed; `hookBoxOf` stays for old jobs)
- Test: `supabase/tests/video-worker/video/titleStep.test.ts`, `steps.sandbox.test.ts`

**Interfaces:**
- Consumes: `layTitle`, `titleStyleOf` (Task 2), `videoFormat`, `orientationOf` (Task 1), `renderLayers` and `fontBytes`.
- Produces: `TitleDeps { faces(): Promise<{ faces: Faces; family: string; asked: string }>; store(path, png): Promise<void>; render(spec: Spec, faces: Faces): Promise<Uint8Array>; save(): Promise<void> }`; state after the step: `hook_kind: "type"`, `hook_path`, `hook_box` (frame pixels), `hook_layer` (frame size), `title_ok: true`, `title_font: { asked, used }`, `title_size`, `title_at_floor`, `title_backing` (boolean, from Task 4).
- Assembly: `hook_kind === "type"` passes `hook: { crop: hook_box, at: { x: hook_box.x, y: hook_box.y, width: hook_box.width } }`; otherwise `hookPlacement` as today.

- [ ] Step 1: Tests: `"the title is set from the copy with no image model and no read-back"` (deps have no draw); `"a job at title_check with a drawn layer is set again as type"`; `"a drawn layer at assemble keeps the old placement"` (Review Focus 5); `"a font Google cannot serve is set in Inter and recorded"`.
- [ ] Step 2: Push; red.
- [ ] Step 3: Implement. Faces load weights 400 and 700 of the family; Inter on failure.
- [ ] Step 4: Push; green.
- [ ] Step 5: Commit.

### Task 4: Grounds read before assembly: headline backing and logo plate

**Files:**
- Modify: `supabase/functions/_shared/video/logoGround.ts` (factor `readGrounds` out of `pickVideoLogo`; read the one-file case), `supabase/functions/video-worker/video/steps.ts` (assembly reads the headline ground, sets again with backing, makes the plate)
- Create: `supabase/functions/_shared/video/readable.ts`
- Test: `supabase/tests/_shared/video/logoGround.test.ts`, `supabase/tests/_shared/video/readable.test.ts`

**Interfaces:**
- Produces: `readGrounds(deps: GroundDeps, state: Record<string, any>, key: string, rect: Rect, frame: FrameSize, end: boolean): Promise<Raster[] | "unread" | null>` (null: still reading); `brightShare(raster: Raster): number` (share of every-second sampled pixels whose contrast with white is under 3); `headlineNeedsBacking(rasters: Raster[] | "unread"): boolean` (`"unread"` or any share over `BRIGHT_LIMIT = 0.15`); `logoNeedsPlate(pick: VideoLogoPick): boolean` (by `none`, `unread` or `timeout`, or `one` with a ground where `showsWhole` fails); `plateSpec(logo: { href: string; width: number; height: number }, color: string): Spec`.
- Backing and plate color: `palette(brand).background`; the plate is white when the logo's inks are dark (`sideOf`).

- [ ] Step 1: Tests: `"a white headline over a bright sky gets its backing"` (raster 80% at luminance 230); `"over dark footage it does not"`; `"an unread ground gets the backing"`; `"a one-file client on a light ground gets a plate"` (Review Focus 4); `"the logo pick's choice is unchanged by the refactor"` (existing logoGround tests stay green).
- [ ] Step 2: Push; red.
- [ ] Step 3: Implement.
- [ ] Step 4: Push; green.
- [ ] Step 5: Commit.

### Task 5: The review step

**Files:**
- Create: `supabase/functions/_shared/video/review.ts`
- Modify: `supabase/functions/_shared/video/compose.ts` (`FRAME <w> <h>` line from ffprobe; `parseFrameLine(reply): { width: number; height: number } | null`), `supabase/functions/video-worker/video/steps.ts` (`assemble_wait` goes to `review`; stray-writing check moves there)
- Test: `supabase/tests/_shared/video/review.test.ts`, `compose.test.ts`

**Interfaces:**
- Produces: `reviewVideo(m: { frame: { width: number; height: number } | null; seconds: number; filmed: boolean; writing: boolean }, want: { frame: { width: number; height: number }; seconds: number }, state: { hook_kind?: string; copy: boolean; title_backing_needed?: boolean; title_backing?: boolean; logo_plate_needed?: boolean; logo_plate?: boolean }): { ok: true } | { ok: false; reason: string }`.
- Reasons (staff-facing, plain): "The finished video is not the platform's size.", "The finished video is not the length it was made to be.", "The clip has writing a viewer could read.", "The headline was not set as type.", "The headline needed a backing it did not get.", "The logo needed a plate it did not get." Each ends the job with `FINAL: <reason>`.

- [ ] Step 1: Tests for each pass and each reason; `"a filmed clip's length is not checked"`; `"a 7.968 s clip passes 8 seconds"`; `"parseComposed still reads the COMPOSED line"`.
- [ ] Step 2: Push; red.
- [ ] Step 3: Implement.
- [ ] Step 4: Push; green.
- [ ] Step 5: Commit.

### Task 6: Opening frames that learn

**Files:**
- Modify: `supabase/functions/_shared/video/clip.ts` (`framePrompt(brief, rules, frame, rejected: string[] = [])`), `supabase/functions/video-worker/video/steps.ts` (`frame_check` keeps reasons in `frame_rejections`; `frame` passes them)
- Test: `supabase/tests/_shared/video/clip.test.ts`, `videoSize.test.ts` (pinned vertical prompt unchanged when no rejections)

- [ ] Step 1: Tests: `"a frame drawn after a rejection names the reason and asks for another setting"` (contains `"Earlier opening frames were rejected: overhead highway signs with garbled lettering."`); `"with no rejection the prompt is the pinned one"`.
- [ ] Step 2: Push; red.
- [ ] Step 3: Implement.
- [ ] Step 4: Push; green.
- [ ] Step 5: Commit.

### Task 7: Release

- [ ] Full CI run green on the branch; open the PR; merge.
- [ ] Ask the Lovable agent to deploy video-worker, design-request, run-scheduled-jobs, design-worker and satellite from the merge commit; confirm the commit per function.
- [ ] Publish the site (`deploy_project`) for the button reason; confirm the live bundle changed on all three addresses.
- [ ] Ask the owner before making one live video (a paid clip); inspect it at full size.
