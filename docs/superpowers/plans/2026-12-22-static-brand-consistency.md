# Socialytics design consistency implementation plan

> **For agentic workers** Use superpowers:executing-plans for inline execution.

**Goal** Preserve real logos, copy and readable alignment on new designs.

**Architecture** Filter the files once when queuing a design. Use the existing visual read and bounded retries to check readability and give the next generation targeted feedback. Retain placement, Story safe area, carousel agreement and team reference choices.

**Tech stack** TypeScript, Deno, Vitest, React

**Spec** docs/superpowers/specs/2026-12-22-static-brand-consistency.md

## Global constraints
No changes to client data, raw footage or budgets. Never claim approval of a website logo. Test locally on the four brands.

## Review focus
Generated variants must stay out of every still step. A stale or deleted alternate must disappear. A label must keep units and word order. A malformed layout response must never pass. A retry must never repeat arbitrary OCR output as an instruction.

### Task 1. Restrict new still logo selection
- [x] In supabase/tests/_shared/canva/jobs.test.ts cover generated variants, alternate provenance, carousel and Story placement. Run node_modules/.bin/vitest run supabase/tests/_shared/canva/jobs.test.ts and confirm failures.
- [x] Filter the logo set in supabase/functions/_shared/canva/jobs.ts before stillStart. Preserve settings and the original logo aspect. Update DesignSettingsCard.tsx to identify which variants are used. Re-run tests and commit.

### Task 2. Keep typography readable
- [x] Test complete text pieces in any order with exact wording, duplicate prefixes, bad amounts, layout issues and feedback in supabase/tests/_shared/design/postLayout.test.ts. Run with Vitest and see the new checks fail.
- [x] Update _shared/design/pipeline.ts, _shared/canva/brief.ts, design-worker/index.ts and design-worker/design/modelSteps.ts. Use whole-piece matching, strict full-page reading and fixed correction messages. Re-run tests and commit.

### Task 3. Four-brand rehearsal
- [x] Exercise the real job inputs and picture code locally with the four brand files. Inspect the output and run regressions, type checks and a final review. Save the evidence outside the repo.

### Task 4. Video and release
- [x] Use the same logo files for videos, including Reels and filmed edits. Keep explicit logo-free video styles. Protect small secondary lettering and ensure safe padding around overlays.
- [x] Check title, caption and logo margins in vertical, square and landscape formats. Run the video-worker and shared video suites along with design tests. Verify frontend and edge builds.
- [ ] Push the verified changes to main as requested, redeploy the affected functions through Lovable, publish and check serving state.
