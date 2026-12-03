# Plan: TL-only companies

Spec: docs/superpowers/specs/2026-12-03-tl-only-companies-design.md
Branch: feat/tl-only-companies (from origin/main 07437b32 or later)
Tests: one file at a time, `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true <file>`.

## Global constraints
- Never edit `_shared/api` or `_shared/cost` (shared cores).
- No user-facing notes about the tool's own state. Plain English, no em dashes.
- Nothing posts. Spend stays off for new or restored companies.

## Task 1: the flag and the database guards
Files: `supabase/migrations/20261203130000_tl_only_clients.sql`, `supabase/tests/migrations/tlOnlyClients.test.ts`.
- `alter table public.clients add column if not exists tl_only boolean not null default false` with a comment.
- Restate from their latest definitions, changing only `c.archived_at is null` to `c.archived_at is null and not c.tl_only`: `enqueue_scheduled_report_jobs`, `scheduled_report_gaps`, `enqueue_trend_refresh_jobs` (20261201100000), `enqueue_public_feed_jobs` (20261129100000). Keep their grants.
- `create_default_report_schedules` (20260902000002): return early when `new.tl_only`.
- `lifecycle_on_client_change` (20261108120000): return early when `new.tl_only`.
- `calendar_request_week` (20261201100000): refuse a TL-only client.
- Test (text): each restated body equals the earlier body with only those edits; no drop, no table changes besides the column. Test (PGlite): inserting a TL-only client makes no report schedules and no lifecycle call; a social client still does.

## Task 2: the worker's guard
Files: `supabase/functions/_shared/clients/tlOnly.ts`, `supabase/functions/run-scheduled-jobs/index.ts`, `supabase/functions/social-read/plan.ts`, tests in `supabase/tests/_shared/clients/tlOnly.test.ts`.
- `TL_ONLY_JOB_REASON`, `runsForTlOnly(kind)` (true only for `tl_*`), `isTlOnly(db, clientId)`.
- The worker skips any job of a TL-only client whose kind is not `tl_*`, with the reason, before the kind switch.
- `roundClients` in social-read excludes TL-only clients.

## Task 3: find or add a company
Files: `supabase/functions/thought-leadership/access.ts`, `actions/companies.ts`, `actions/table.ts`, tests `supabase/tests/thought-leadership/companies.test.ts`.
- Actions `company.find` and `company.add`, no client in the body, staff only.
- find: matches by website domain, LinkedIn company slug (in `client_public_profiles` handles where present) and name containment; up to 5; archived included.
- add with `client_id`: active client gets TL on; archived client is restored as TL-only with TL on. add without `client_id`: refuse with the matches when any exist; otherwise insert `{ name, website_url, tl_only: true, thought_leadership_enabled: true, created_by }`.
- Returns `{ client_id, created, restored }`.

## Task 4: screens
Files: `src/components/thought-leadership/AddCompanyDialog.tsx`, `src/pages/ThoughtLeadershipIndex.tsx`, `src/lib/activeClients.ts`, `src/components/dashboard/AdminDashboard.tsx`, `src/hooks/useThoughtLeadership.ts` (action names), `src/integrations/supabase/types.ts` (column), tests in `src/test/thoughtLeadership/addCompany.test.tsx`.
- Staff see "Add a company" on the TL page. Typing searches (debounced) and lists matches with "Use this one"; "Add as a new company" when nothing matches. After adding, open the company's TL page.
- `fetchActiveClients`/`useActiveClients` leave out TL-only clients unless asked (`{ includeTlOnly: true }`); the TL page asks. The admin dashboard's own query leaves them out.

## Task 5: release
PR, CI, merge, Lovable: apply 20261203130000 and deploy `thought-leadership`, `run-scheduled-jobs`, `social-read`; publish; verify on socialytics.moburst.ai.

## Task 6: Wendover
Add Wendover through the dialog (restores it as TL-only), add Jonathan Wolf with spend off. Ask Lital before any spend.
