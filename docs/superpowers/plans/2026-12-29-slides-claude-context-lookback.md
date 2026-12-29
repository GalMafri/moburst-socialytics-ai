# Slides decks, Claude context, look-back: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Executed natively in the session of 29 Dec 2026.

**Goal:** Google Slides decks on the 2026 template for strategies and both report types with Gamma retired; one message that sends a Claude project's context; a per-client look-back period.

**Architecture:** a new edge function `deck-jobs` owns Google, the drawn template and three deck planners; the scheduler hands it `strategy_deck` and `report_slides` jobs. The other two parts extend existing screens and learners.

**Tech stack:** Deno edge functions, Google Slides and Drive REST, Postgres (Lovable Cloud), React, vitest.

**Spec:** docs/superpowers/specs/2026-12-29-slides-claude-context-lookback-design.md

## Global constraints

- Commit on main, no branches. Tests run on GitHub only.
- A function's upload stays under 3,850,000 bytes; code one function uses lives in its folder.
- No change to API routes, schemas or `mcp/catalog.ts`; `_shared/api` and `_shared/cost` are not edited.
- Type sizes 30, 22, 18, 12, 11, 10, 9.5, 8 pt Geist. No bullet characters. No em dashes in any copy.
- Held buttons carry `why`; a page with new buttons is covered by a button test.

## Review focus

- A report with no figures, no insights or no trends: those slides are absent and the deck still makes.
- A gap or insight longer than any card: split over cards, nothing overflows or is cut.
- A company or post text with `{{` or line breaks: never read as a token, never leaves a token on a slide.
- A deck asked for twice, or whose worker died: one deck under way per report, the slot is freed.
- A client with a 12 month period and hundreds of posts: 25 per platform, oldest and newest both present.

---

### Task 1: `deck-jobs` and the drawn template

**Files:** create `supabase/functions/deck-jobs/{index.ts,google/*,deck/{layout,template,fill,charts,job,live}.ts,decks/strategy.ts}`, `public/deck/*`; move from `run-scheduled-jobs/{google,strategy}`; `run-scheduled-jobs/decks/stalled.ts` keeps `closeStalledDecks`, `closeAbandonedAll`; `supabase/config.toml`; delete `assets/strategy-deck/`.

**Interfaces:**
- `type Frame = "strategy" | "organic"`; archetypes `cover`, `section-<frame>`, `<frame>-cards-<1..5>`, `<frame>-stats-<1..5>`, `<frame>-chart`, `close`.
- `templateRequests(art: (file: string) => string): Any[]` draws all of them.
- `deckBuilder(frame, measure)` returns `{ cover, section, cards, stats, chart, close, plan }`; `Card = { label: string; body: string; link?: string | null }`, `Stat = { label: string; value: string; note: string }`.
- `deckRequests(plan, archetypes, images)`, `findArchetypes`, `unfilled`.
- `runDeck(db, job, deps, source: DeckSource)`; `DeckSource = { table: string; plan(db, row, measure): Promise<{ name: string; plan: DeckPlan } | null> }`.

- [ ] Tests first (`supabase/tests/deck-jobs/{template,fill,strategy,job,door,charts}.test.ts`): every archetype marked once; every element inside 720 x 405; only the allowed type sizes; the artwork files exist in `public/deck`; long text is split and every part fits; no bullets; tokens in content neutralized; template drawn once and reused; a copy that did not fill is trashed; Google not connected ends quietly; the door refuses a wrong secret.
- [ ] Implement, wire `runElsewhere("deck-jobs", job)`, commit.

### Task 2: report decks

**Files:** create `deck-jobs/decks/{social,competitive}.ts`, migration `20261229120000_report_slides.sql`, `src/components/reports/ReportSlidesButton.tsx`; modify `ReportView.tsx`, `CompetitiveReportView.tsx`, `src/integrations/supabase/types.ts`, `_shared/scheduled-jobs/types.ts`, `run-scheduled-jobs/index.ts`.

**Interfaces:** table `report_slides(id, client_id, report_id, competitive_report_id, status, requested_by, requester_name, file_id, url, made_at, created_at, updated_at)`; `report_slides_request(p_table text, p_report uuid) returns jsonb`; job kind `report_slides`, payload `{ export_id }`; `planSocialDeck(input, measure)`, `planCompetitiveDeck(input, measure)`.

- [ ] Tests first: planners (`social.test.ts`, `competitive.test.ts`) on full, bare and hostile reports; the migration (staff only, one open deck per report, unfinished report refused, OAuth refused); the button (states, busy, staff only, refused request).
- [ ] Implement, commit.

### Task 3: retire Gamma

**Files:** `definitions/social.ts` (insights goes to summary), `social/{nodes,providers,replay}.ts`, `secrets.ts`, `shownWarnings.ts`, `_shared/reports/deck.ts` (deleted), `run-scheduled-jobs/{index.ts,reports/rebuildDeck.ts (deleted)}`, `_shared/paid/index.ts` credentials stay with the registry; their tests.

- [ ] Tests first: a run goes insights, summary, write with no Gamma request; the report has no `gamma_url`, `gamma_status` or deck warning; a stored deck warning no longer shows; a guard that no function code calls Gamma.
- [ ] Implement, commit.

### Task 4: context from Claude projects

**Files:** `src/lib/claudeProject.ts`, `src/components/onboarding/ClaudeProject.tsx`, the team guide, tests.

- [ ] Tests first: `contextMessage()` is the same for every client and names the tools it uses; it sets up the weekly send; the panel shows "Last sent by X on D" and nothing when nothing arrived.
- [ ] Implement, commit.

### Task 5: how far back

**Files:** migration `20261229130000_client_lookback.sql` (`clients.posts_lookback_months smallint default 3 check in (1,2,3,6,12)`, `client_lookback_set(p_client, p_months)` queues the re-reads), `_shared/voice/{voice,load}.ts`, `runWeek.ts`, `learnStyle.ts`, `src/components/onboarding/PostsLookback.tsx`, tests.

**Interfaces:** `lookbackDays(months: unknown): number`; `voiceSample(posts, now, days)` spreads 25 per platform.

- [ ] Tests first, implement, commit.

### Task 6: review, push, release

- [ ] Fresh reviewer over the whole range, fix what is confirmed, push, CI green.
- [ ] Migrations and functions through Lovable, publish, make one deck of each kind on a client that is not Moburst, look at every slide.
