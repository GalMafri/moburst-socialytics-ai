# Videos that come out right: design

Date: 16 Dec 2026. Approved by the owner in chat ("Yes, build it").

## Why

The 16 Dec review of every recent video (Moburst, Bader Law, USIMS) found faults that the same day's fixes (PR #215) only patched one by one: tiny headlines, a grey wash over a whole video, a headline with the wrong words, white words on a bright sky, a logo that barely shows, LinkedIn videos in the wrong shape, a "long" video that was 8 seconds, and an opening shot rejected three times for the same reason. The owner asked for the structural fix, so that a finished video is right without case-by-case rules.

Three causes sit under all of them:

1. **The headline is a picture the image model draws** (`video-worker/video/titleStep.ts`, `hook.ts`). The model chooses the letter size, the spelling and whatever it leaves around the words. A picture service then finds the lettering and a vision model reads the words back, and a wrong one is drawn again, paid each time, up to three times.
2. **Nothing checks the finished video.** The steps check pieces (the headline's words, the opening frame, stray writing in the footage), then `assemble_wait` marks the job finished. Size, length, headline readability and logo visibility on the finished video are never measured.
3. **A retry repeats the same request.** A rejected opening frame is drawn again from the same prompt (`video-worker/video/frame.ts`, `steps.ts` frame_check), so a scene that invites writing fails the same way every time.

A fourth, smaller cause: what a platform and format needs (shape, length, safe area, caption size) is spread over constants in several files (`clip.ts` CLIP, `compose.ts` caption sizes and `hookPlacement`, `videoSize.ts` NAMES_LONG and `isLongVideoFormat`, the planner prompt's "8-second shot").

## Goals

- Every word on a generated or filmed video is set by code as real type, in the client's font, exactly the post's copy, at a size readable on a phone, inside the platform's safe area, readable over the footage behind it.
- One format definition per platform and format says the shape, the length the tool makes, the safe area and the type sizes. Every step reads it. A format the tool cannot make is marked so, and the design button says why before it is pressed.
- Every finished video is measured before it is marked done. A fault that code can repair at no cost (headline backing, logo file or plate) is repaired and the video is put together again. A fault that would need a new paid clip ends the video with a plain reason for staff; no extra credits are spent without approval.
- A rejected opening frame is drawn again with the reason it was rejected.
- Works for every client, with no client named in code.

## Non-goals

- Long videos (several clips joined). The owner has not decided on the credits (about 128 per 8-second clip). The format definition marks them "not made yet", which replaces the refusal added in #215 with the same outcome, raised earlier (at the button).
- A vision model's general taste review of the finished video. Every check here is a measurement with a clear pass mark.
- Changing how footage is planned or ordered, or its price.
- Changing the still-image or carousel design paths.

## Anti-goals (a failure even if it works)

- Any headline drawn by an image model.
- Any finished video delivered with a check that failed.
- Extra paid clips ordered by a retry the owner did not approve.
- A client's font or colors hard-coded anywhere.

## Constraints

- Paid calls through `paid.fetch` (project rules). This design removes the paid title draw and the paid title read-back; it adds no new paid provider.
- Never edit `_shared/api` or `_shared/cost`.
- Nothing runs on the owner's laptop: tests run in CI.
- In-flight jobs at the old steps (`title`, `title_check` with a drawn layer) finish on the new path without a paid retry.
- Filmed clips (`footage_upload`) keep their captions and end card; their headline is set the same new way.

## Approaches considered

1. **Real type and a final check (chosen).** Code sets the headline and logo; the AI makes footage only; the finished video is measured. This removes the faults at their source and catches what remains. It gives up headlines that are hand-lettered or illustrated by the image model.
2. **Keep drawn headlines, add the final check and learning retries.** Keeps the drawn look, still pays for redraws, and readable output depends on retries succeeding.
3. **Set the headline in the assembly script as subtitles (ASS), like captions.** No new renderer in the worker, but the headline's exact box is unknown to the code, so its contrast and its distance from the logo cannot be measured or placed by rule.

The owner chose 1 after the trade-offs were laid out in chat.

## The design

### 1. Format definitions (`_shared/video/formats.ts`)

One table keyed by the publish path's platform key and the video format key that `videoSizeKey` already produces (`short_video` or `video`), plus a long-video flag from the format words (the logic of `isLongVideoFormat`, moved here).

Each entry gives:

- `made`: whether the tool makes it. Long videos: `false`, with the reason shown to staff.
- `seconds`: the length the tool makes (8, from `CLIP`).
- `safe`: the area kept clear of the platform's own buttons and captions, as fractions of the frame (top, bottom, left, right). Defaults: vertical short video top 0.12, bottom 0.22, left 0.06, right 0.14; square and landscape 0.06 on every side. These are my calls from the platforms' published safe-zone guides and are kept in this one table.
- `title`: font size as a fraction of the frame's height (vertical 0.055, square 0.06, landscape 0.075), its floor (vertical 0.042, square 0.045, landscape 0.06), at most 4 rows.
- `captions`: lines 0.042, words 0.052 of the frame's height (80 and 100 px on a 1920 frame, as #215 set them).

The frame's pixel size stays where it is (`platform_sizes`, read by `videoSize.ts`); the table adds what the size row does not say. `isLongVideoFormat` and `LONG_VIDEO_NOT_YET` read from the table; the design request refuses a `made: false` format as now; the week's design press and preview leave such a post out with its reason (`design-request/week.ts`, `src/lib/designWeek.ts`); the post's design button carries `why` with the reason (`PostDesign.tsx` heldWhy).

### 2. The headline set as real type (`_shared/video/titleLayer.ts`, title step)

A pure layout function: given the copy's lines, the frame size, the format entry, measured font metrics, the style words (`text_style`: placement words, upper case, weight words), the logo's box and whether a backing is wanted, it returns a layered spec (`_shared/render/layers.ts` Spec) the size of the frame, and the headline's box.

Rules:

- Font: the first family of `clients.brand_identity.font_family` (as `satellite/cards/layout.ts` `fontFamily`), loaded by `render/fonts.ts`; Inter when the family cannot be loaded. Weight 700 unless the style says regular or light. Upper case only when the style says so.
- Size: the format's title size; lines wrap balanced (`balancedLines`) inside the safe area's width; when more than 4 rows would be needed, the size steps down to the floor; a copy that still needs more than 4 rows at the floor is set at the floor on as many rows as it needs, and the final check reports it.
- Place: top, middle or lower third by the style words (the rules of `hookPlacement`), always inside the safe area and clear of the logo's box with a gap of 3% of the frame's height.
- Color and readability: white type with a dark outline of 6% of the size and a soft shadow by default. With a backing (asked by the final check), a rounded panel behind the rows in the brand's darkest color that white reads on at 7:1 (`satellite/cards/layout.ts` `palette`), at 85% opacity.
- Words: exactly the copy's characters; emoji the font cannot draw are left out (`Faces.drawable`), as the cards do.

The title step renders the spec to a transparent PNG (`renderLayers`), stores it, and sets `hook_box` to the headline's box and `hook_layer` to the frame size. Assembly lays it over the footage as today, at its box, with no rescaling. The image-model draw, the picture service's title read and the vision read-back go. A job found at `title_check` is moved to `title` and set again (free).

### 3. Readable by measurement, then a final check

Headline and logo readability are measured on the footage **before** assembly, so a repair never needs a second assembly (`MAX_COMPOSE` is untouched).

- **Ground reads.** The session handling in `pickVideoLogo` (`logoGround.ts`) is factored into a shared `readGrounds(deps, key, rect, frame, end)` that returns the PNG crops of the footage, fitted to the frame, under one rectangle (`groundsScript`, unchanged). The logo pick keeps its behavior on it. The headline's box gets its own read under `state.title_ground`.
- **Headline.** On each crop, the share of sampled pixels (every second pixel of every second row, as `groundUnder`) whose contrast with white is under 3:1 (WCAG's mark for large text; a headline is large text). If that share is over 15% on any crop, the headline is set again with its backing before assembly. A read that fails after its tries sets the backing (the safe side). These thresholds are my calls, kept as named constants.
- **Logo.** A pick that found a file showing at 3:1 (`SHOWS`) passes. A client with one logo file (`by: "one"`, today never read) now has its ground read too. When no file shows on every ground, or the ground could not be read, the logo is laid on a plate: one PNG made with `renderLayers`, a rounded panel in the backing color (white when the logo's own inks are dark) with the logo on it, used as the logo file. The assembly script does not change.
- **Final check (`review` step, `_shared/video/review.ts`).** After assembly, before `finished`: the finished file's width and height (a new `FRAME <w> <h>` line from ffprobe in the assembly script, parsed apart from the `COMPOSED` line, which stays as it is) equal the job's frame; a generated video's seconds are the format's seconds within 0.5 s (a filmed clip's length is the filming and is not checked); the existing stray-writing check (`footageWriting`) moves here unchanged; and the state shows the headline and logo decisions above were applied (headline set as type, backing when its ground asked for it, plate when the logo asked for it). One pure function decides: `reviewVideo(measures, state) → { ok: true } | { ok: false, reason }`. A failure ends the video with the reason for staff; no paid clip is ordered again.
- **Not checked**: blank or washed footage. The wash came from the drawn title layer, which is gone; a blank clip has had no case.

### 4. Retries that learn (`frame` step)

Each rejected opening frame's reason (`frame_check.writing.where`, `frame_check.marks.where`) is kept in `frame_rejections`. The next draw's prompt adds: "Earlier opening frames were rejected: <reasons>. Choose a setting and framing where that cannot appear." `framePrompt` takes the list. The no-signs planner rule from #215 stays as the first line of defence.

### What changes from PR #215

- The redraw of a washed title layer and the bigger-title prompt line go with the drawn headline.
- Caption sizes come from the format table (same values).
- The long-video refusal reads the format table (same outcome) and is shown at the button.
- The LinkedIn 1080x1080 size row stays (it was wrong data).
- The no-signs planner rule stays.

## Decisions after the builder check

- Format table keys: made and seconds by the format key (`short_video`, `video`, long flag); safe area by platform and the frame's orientation (`VideoFrame.word`: vertical, square, landscape); type sizes by orientation. The pixel size stays in `platform_sizes`.
- In-flight jobs: the new title step sets `hook_kind: "type"`. Assembly places a `type` layer at its box with no rescaling and keeps `hookPlacement`'s crop and scale for a layer drawn before the change. A job found at `title_check` with a drawn layer and no `title_ok` goes back to `title` (free).
- Font: a brand family Google Fonts cannot serve is set in Inter, and the job keeps `title_font: { asked, used }` so staff can see it.
- The renderer (`renderLayers`, resvg from esm.sh, fonts cached in brand-assets) runs in video-worker as it runs in satellite and render-design. A render error is an ordinary step error (the job tries again); it never falls back to a drawn headline.

## Left to the builder

- File and function names beyond those above, and test layout.
- How the assembly script reports width and height (ffprobe in the existing script is the expected route).
- The exact outline and shadow rendering in the SVG (stroke with `paint-order`, or a duplicated text layer).
- Whether `title_check` is kept as a pass-through step name or removed after in-flight jobs drain.

## Release

Edge functions: video-worker, design-request, run-scheduled-jobs (and any other function the changed shared files reach). Site publish for the button's reason. One live video afterwards needs the owner's yes (it costs a clip).
