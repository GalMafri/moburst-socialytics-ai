# Thought leadership: set-aside pieces leave the plan, drafts stop overusing contrasts, image words keep whole names

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix three thought leadership (TL) faults found live on 16 Dec 2026: the plan board leads with pieces set aside weeks ago, drafts use an "X, not Y" contrast far more than the people they write for, and an image headline can be cut at a "!" inside a name.

**Architecture:** The person page splits pieces the plan job set aside (`date_passed = true`) from the board into a closed "Set aside" list at its end. The draft job's measured style (`style.ts`) gains a contrast habit, measured from the person's own posts, that feeds the existing rules rewrite. `imageHeadline` ends a sentence at `.`, `!` or `?` only when a new sentence follows.

**Tech Stack:** React, TypeScript, Vitest (all tests run on GitHub CI only, never on the owner's laptop), Deno edge functions.

**Spec:** `docs/superpowers/specs/2026-11-29-thought-leadership-design.md` (8.5: "Ideas and drafts whose date has passed without being sent or approved are moved out of the plan to Drafts after 7 days, marked 'date passed', so the plan never fills with stale items."). Findings: `/Users/lital/Library/Application Support/Claude/side-session-notes/local_0894f0ca-1694-4f39-afd6-8e86093e1864/tl-findings-2026-12-16.md`.

## Global Constraints

- Never edit `supabase/functions/_shared/api`, `_shared/cost`, or `_shared/canva/options.ts`.
- Every paid call goes through `paid.fetch` (no new paid call is added here).
- No change to the shared design pipeline (`generate-post-image`, design prompts).
- Client-facing copy: plain words, no em dashes, no developer words.
- A held `Button` carries `why`.

## Review Focus

1. A set-aside piece given a new date (`piece.redate` clears `date_passed`) must come back to the board in its week, not stay in Set aside.
2. A client user sees the Set aside list but no New date button (as Date passed today).
3. The filter chips and the Drafts figure must agree (TLS-03): both leave set-aside pieces out.
4. A person with fewer than 8 measurable posts gets no contrast problem (no style, as for length and hedges).
5. A hook such as "It works. Really." or "Why? Because..." still splits at the first sentence.

---

### Task 1: Set-aside pieces leave the plan board

**Files:**
- Modify: `src/pages/ThoughtLeadershipPerson.tsx`
- Test: `src/test/thoughtLeadership/personPage.datePassed.test.tsx`

**Interfaces:** none new.

- [ ] **Step 1: Write the failing tests** in `personPage.datePassed.test.tsx`:
  - Change `counts only pieces still ahead as Planned...`: the "Date passed" region holds `Late article` only (one heading, one pill: `getAllByText("Date passed").length === 2`); `Stale set-aside idea` is not in it.
  - New `it("moves pieces the plan job set aside out of the plan, into a closed Set aside list at the end")`: region "Set aside" exists, shows "1 piece", hides the card until `Show` (`button` named `/Show the set-aside pieces/`) is pressed, then shows `Open Stale set-aside idea`; staff see `Give a new date to Stale set-aside idea` inside it.
  - New `it("leaves set-aside pieces out of the filter counts and the Drafts figure")`: seed a set-aside draft (`status: "draft", date_passed: true`) plus `live`; `figure("Drafts") === "0"` and the Drafts chip shows 0.
  - New `it("shows a client user the Set aside list without New date")`.
- [ ] **Step 2: Push the branch; CI fails on these tests** (Checks workflow, `npx vitest run`).
- [ ] **Step 3: Implement** in `ThoughtLeadershipPerson.tsx`: `setAside = planned.filter((x) => x.date_passed === true)`; `onBoard = planned.filter((x) => x.date_passed !== true)`; `shown`, `count`, `nextStep` and the figures read `onBoard`; a `<section aria-label="Set aside">` after the weeks, heading "Set aside" with the count, the line "Their date passed over a week ago. Give one a new date to bring it back to the plan." (staff) or "Their date passed over a week ago." (client), and a ghost `Button` toggling `Show the set-aside pieces` / `Hide the set-aside pieces`; open, it lists `PieceCard ... late canRedate={!!isMoburstStaff}`. Update the file's top comment.
- [ ] **Step 4: Push; the Checks workflow passes.**
- [ ] **Step 5: Commit** `Thought leadership: pieces set aside a week after their date leave the plan`.

### Task 2: Drafts use a contrast only as often as the person does

**Files:**
- Modify: `supabase/functions/thought-leadership-jobs/draft/style.ts`
- Test: `supabase/tests/thought-leadership/style.test.ts`

**Interfaces:**
- Produces: `StyleReading.contrasts: number`; `Style.contrastShare: number` (0 to 1, two decimals); `CONTRAST` patterns counted by `countContrasts(text: string): number` (exported).

- [ ] **Step 1: Write the failing tests:**
  - `countContrasts("That person is the real audience. Not the user. The user's boss.") === 1`
  - `countContrasts("Support should increase after move-in, not taper off once the lease is signed.") === 1`
  - `countContrasts("Whether or not it works, we ship. Nothing here is not fine.") === 0`
  - `measureStyle` of 10 posts, 1 with a contrast: `contrastShare === 0.1`.
  - `styleProblems` for a person at `contrastShare` 0.1 and a post with 1 contrast: one problem matching `/contrast/` and naming "X, not Y"; at `contrastShare` 0.6 the same post gives none; a post with 0 contrasts gives none; an article gives none.
  - `readStyle` keeps its old fields: update the hedges test to `{ words: 6, hedges: 2, ends_on_question: false, contrasts: 0 }`.
- [ ] **Step 2: Push; CI fails.**
- [ ] **Step 3: Implement.** `countContrasts`: count `/,\s+not\s+\p{L}/giu` plus short "Not ..." fragment sentences `/(?:^|[.!?]\s+|\n)Not(?:\s+[^\s.!?]+){1,5}[.!?]/gu`. Allowed per post: 2 when `contrastShare >= 0.5`, 1 when `>= 0.25`, else 0. The problem text: `It sets up ${n} "X, not Y" contrast(s); ${who} uses that turn ${often(share)}. State the point directly, as ${who} would, and keep at most ${allowed}.` `styleBlock` gains a line: `- They use an "X, not Y" contrast ${often(share)}. Do not reach for one more often.`
- [ ] **Step 4: Push; CI passes** (also `draft.test.ts`, which snapshots prompt text, if affected).
- [ ] **Step 5: Commit** `Thought leadership drafts: an "X, not Y" contrast only as often as the person uses one`.

### Task 3: An image headline is never cut at a "!" inside a name

**Files:**
- Modify: `supabase/functions/thought-leadership-jobs/imageJob.ts` (`imageHeadline`)
- Test: `supabase/tests/thought-leadership/personImagePrompt.test.ts`

- [ ] **Step 1: Write the failing test:** `imageHeadline(p({ hook: "Scaling Monopoly GO! from under 1 million to over 15 million followers convinced me that growth lives in the community." }))` is `null`; `imageHeadline(p({ hook: "It works. Really." }))` is `"It works"`; `imageHeadline(p({ hook: "Why? Because nobody asked." }))` stays null (one word).
- [ ] **Step 2: Push; CI fails.**
- [ ] **Step 3: Implement:** split on `/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"“'‘(\p{Extended_Pictographic}])|\n+/u`.
- [ ] **Step 4: Push; CI passes.**
- [ ] **Step 5: Commit** `Thought leadership images: a headline is never cut at a "!" inside a name`.

### Task 4: Review, merge, release

- [ ] Independent review of the branch (a fresh reviewer).
- [ ] Open the PR, CI green, merge.
- [ ] Ask the Lovable agent to deploy `thought-leadership-jobs` (no migration). Publish with `deploy_project`; confirm socialytics.moburst.com, socialytics.moburst.ai and the lovable.app address serve the new `index-*.js`.
- [ ] Live check: the four people's pages show Set aside closed at the end and Date passed holding only last week's pieces.
