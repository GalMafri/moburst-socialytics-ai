# Thought leadership performance: plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** One page with every person's LinkedIn results, refreshed weekly and fed into the next plan and drafts.

**Architecture:** The weekly read is the existing `tl_read` then `tl_learn` pair with `only: "results"`, queued by a Monday sweep. The page reads `tl_people`, `tl_person_posts` and `tl_pieces` through row access; its sums live in one pure module.

**Tech Stack:** Supabase (Postgres, Deno functions), React, React Query, Recharts, Vitest, PGlite.

**Spec:** `docs/superpowers/specs/2026-12-23-tl-performance-design.md`

## Global constraints
- Commit to main. Tests run in CI, never on the laptop.
- Shared components and tokens only (`Section`, `StatCard`, `Table`, `Segmented`, `StatusBadge`, `CompareBars`).
- A results read never changes the person's status, read dates, voice, topics, look or photo.

## Review focus
- The page is served before the migration is applied: `piece_id` is missing and nothing breaks.
- A person asks for a full read while a weekly read runs: it becomes the full read.
- Two pieces with nearly the same words: one post links to one piece.
- A person with no posts in the period, or too few to judge.
- A client user never sees another company's people.

## Tasks
- [ ] 1. Migration `20261223150000_tl_weekly_results.sql`: `tl_person_posts.piece_id`, `enqueue_tl_result_reads()`, cron `tl-weekly-results` at `20 4 * * 1`. Test: `supabase/tests/migrations/tlWeeklyResults.test.ts`.
- [ ] 2. `thought-leadership-jobs/results.ts`: `linkedInPostId(url)`, `sameWords(a, b)`, `matchPieces(db, personId, now)`. Test: `results.test.ts`.
- [ ] 3. `readJob.ts` and `learnJob.ts` take `only: "results"`; `performance.ts` gains `changeSince(before, now, at)`; `startRead` takes over a weekly read. Tests: `readJob`, `learn`, `actions`.
- [ ] 4. `src/lib/tlPerformance.ts` (sums) and hooks `useTlResults`, `useTlPersonResults`. Test: `performance.lib.test.ts`.
- [ ] 5. The page, route and menu link. Tests: `performancePage.test.tsx`, `sidebar.test.tsx`, `thoughtLeadershipPerformance.buttons.test.tsx`.
- [ ] 6. Links from people, person, company, section and Analytics pages. Tests: `clientPage.test.tsx`.
