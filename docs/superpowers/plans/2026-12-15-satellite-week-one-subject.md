# Satellite week one subject Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `pickArticles` keeps a week's articles on different subjects, and off recently posted subjects, when the site has enough articles.

**Architecture:** Two pure helpers in `_shared/satellite/articles.ts` (`subjectOf`, `sameSubject`) and a diversity pass inside `pickArticles` after the existing sort. `gather.ts` passes the recent titles it already reads.

**Tech Stack:** Deno edge functions (TypeScript), vitest.

**Spec:** docs/superpowers/specs/2026-12-15-satellite-week-one-subject-design.md

## Global Constraints
- Tests run on GitHub CI only. Nothing runs on the owner's laptop.
- No change to the API, the prompt or `_shared/api` / `_shared/cost`.
- The result never has fewer articles than today's picker returns for the same input.
- Same input, same output.

## Review Focus
- All candidates share one lead phrase: the week still fills to n in rank order.
- A site-wide word ("social" in every title) alone never makes two titles the same subject.
- Years and short tokens ("2026", "8x") never count as key words.
- Titles with no colon still compare by key words.
- A recent title's subject demotes a candidate but never removes it when it is needed to fill n.

---

### Task 1: Subject check in the picker

**Files:**
- Modify: `supabase/functions/_shared/satellite/articles.ts`
- Modify: `supabase/functions/_shared/satellite/gather.ts` (pass `used.titles`)
- Test: `supabase/tests/_shared/satellite/articles.test.ts`

**Interfaces:**
- Produces: `subjectOf(title: string, common?: Set<string>): { lead: string | null; words: Set<string> }`, `sameSubject(a: Subject, b: Subject): boolean`, `pickArticles(articles, sessions, usedIds, n, today, recentTitles: string[] = [])`.

- [ ] **Step 1: Write the failing tests** in `articles.test.ts`, describe "pickArticles subjects":
  - the pilot titles: ranked [Reels storytelling, Reels metrics, December marketing], n=2, returns storytelling then December marketing.
  - all candidates "Instagram Reels: ..." with n=3: returns all three in rank order.
  - titles sharing only a word in half or more of 4+ candidates are different subjects.
  - "Best 2026 tips" and "Top 2026 tricks" are different subjects (years do not count).
  - two titles without a colon sharing "email" and "newsletter" are the same subject.
  - a candidate whose subject matches a recent title comes after a distinct one, and still fills n.
- [ ] **Step 2: Push and see them fail on GitHub CI** (`checks` job, vitest).
- [ ] **Step 3: Implement** the helpers and the diversity pass; `gather.ts` passes `used.titles`.
- [ ] **Step 4: Push and see `checks` and `core-peer` pass on GitHub CI.**
- [ ] **Step 5: Independent review, merge, ask Lovable to deploy `calendar-posts`, `run-scheduled-jobs` and `satellite`.**
