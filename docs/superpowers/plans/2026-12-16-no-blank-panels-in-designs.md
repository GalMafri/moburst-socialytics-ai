# No blank panels in designs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A design never ships with an empty panel, card, box, chat bubble or screen that was meant to hold words.

**Architecture:** The design planner (`supabase/functions/_shared/canva/options.ts`) writes a `picture` sentence per option; the image model draws it as written. Its picture rule forbids writing in the picture, so when a concept needs a chat thread or an interface card the planner asks for the same shapes "blank" (Moburst LinkedIn documents, 9 Dec 2026: "a blank glossy frosted-glass panel"; Pay The Pyper, 9 Dec 2026: "one large blank lime-green chat bubble ... with no text"). Nothing later fills them. Fix at the source (the picture rule says no empty text-holding surfaces, as the video rules already do) and guard it (the parser drops an option whose picture asks for one, so it is never drawn).

**Tech Stack:** Deno edge functions (TypeScript), vitest on CI.

**Spec:** this file (owner's request, 16 Dec 2026: "FIX WITH THE SUPERPOWERS SUITE ONLY", after the QA finding above).

## Global Constraints

- Nothing runs on the owner's laptop: tests run on GitHub CI only.
- Do not change the look, the layouts or any other prompt rule; add only the blank-surface rule.
- Works for every client, never one.
- A picture that keeps open space for the headline card ("a wide, calm, dark area ... left open for an opaque headline card") stays allowed: that space is filled by the finish step.

## Review Focus

1. A picture with "empty space", "blank sky", "clean empty area" for the headline must NOT be dropped (false positive would cost a design).
2. A carousel option where one slide asks for a blank module drops the whole option (slides must stay a series).
3. All options dropped: the plan fails as "could not be planned" and is planned again (existing D2 path), never a design with an empty box.
4. "empty of text" / "with no text" after a chat bubble or card is caught even without "blank" before it.
5. Video footage pictures go through the same guard via `cleanSlide`.

---

### Task 1: Guard and rule

**Files:**
- Modify: `supabase/functions/_shared/canva/options.ts`
- Test: `supabase/tests/_shared/canva/options.test.ts`

**Interfaces:**
- Produces: `export function asksForBlankSurface(picture: string): boolean`; `export const NO_BLANK_SURFACES: string` (the sentence added to both picture rules).

- [ ] **Step 1: Failing tests** in `describe("asksForBlankSurface")`: true for the three 9 Dec pictures (Moburst panel, Moburst module, Pay The Pyper bubbles "empty of text"); false for "a wide, calm, dark starfield across the upper left left open for an opaque headline card", "clean empty space above them", "a blank wall of fog". `parseBriefs` drops the blank-bubble option and keeps the other; `parseCarouselBriefs` drops an option with one blank-module slide; `plannerPrompt` and `carouselPlannerPrompt` contain `NO_BLANK_SURFACES`.
- [ ] **Step 2: Push, CI shows them failing** (`asksForBlankSurface` not exported).
- [ ] **Step 3: Implement**: a "blank/empty/plain/textless/unmarked/unlabeled" word followed, within 4 words and no punctuation, by a surface noun (panel, card, box, frame, rectangle, bubble, screen, display, sign, board, placard, label, banner, page, sheet, document, module, tablet, window, tile, slate, tag, note, sticker, badge, pill, button), with no space/area/sky/background/room word in between; or a surface noun followed within 6 words by "no text|no words|no writing|empty of text|without text|without words". Call it in `cleanSlide` and `parseBriefs`. Add `NO_BLANK_SURFACES` to both picture rules.
- [ ] **Step 4: Push, CI green** (`npx vitest run`).
- [ ] **Step 5: Independent review, PR, merge; release (design functions via Lovable) only on the owner's go-ahead.**
