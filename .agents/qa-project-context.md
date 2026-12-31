# Socialytics QA project context

Read by the QA skills before any assessment. Rewritten on 2026-12-31 from the code on main and the live cron list; the
version of 2026-10-01 described the n8n and RivalIQ setup that no longer runs. Update it after a production incident.

## Product

Socialytics is Moburst's organic social tool. For a client it holds the brand, writes a content strategy, runs a monthly
report and a competitive report, plans a content calendar with copy, designs and videos, sends posts to Sprout Social as
drafts, and follows thought leadership posts of a client's people. Staff and client users work in the same app; a client
never reads a vendor's name, a developer word or another client's data.

## Stack

- Frontend: React 18, Vite, TypeScript, shadcn/ui, Tailwind, TanStack Query. Design system: Moburst Intercept.
- Backend: Lovable Cloud (Supabase ref `rwouwxqggjjacbpbhqsn`): Postgres with pg_cron and pg_net, Deno edge functions,
  Storage. Reached only through Lovable (see CLAUDE.md).
- Sign-in: `tools.moburst.com` through `hub-auth-bridge`, `moburst.ai` through `gos-auth-bridge`. Roles `admin`,
  `moburst_user`, `client`; a client user reaches the clients of its company (`is_client_member`).
- Reports, strategies, calendars and trends are written by pipelines inside the app (`run-scheduled-jobs`). `n8n/` is kept
  as the record the parity tests compare with; nothing there runs for Socialytics. The internal server secret is still
  called `SOCIALYTICS_N8N_SECRET` (header `x-socialytics-secret`).

## Where work runs

- `scheduled-jobs-worker` (every minute) runs the job queue: reports, strategies, calendars, competitor feeds, onboarding.
- `design-worker` and `video-worker` (every minute) make designs and videos.
- Daily and weekly enqueues put work on the queue: reports, trends, public feeds, Sprout onboarding, thought leadership.
- `cost-reconcile-daily` checks bills, `live-checks` checks the live data, `gos-usage-push` reports usage to moburst.ai.

## Tests and release

- GitHub runs the type check, the whole Vitest suite and the build on every push to main (`deploy`) and on request
  (`checks`). Do not run them on the owner's laptop.
- A push to main updates socialytics.moburst.com once its tests pass. The Lovable address changes only when the project is
  published. Edge functions and migrations go live through the Lovable agent.
- `src/test/buttons/*` press every button of a page; `src/test/displayGuard.test.ts` holds the words rules;
  `supabase/tests/paid/cost-guard.test.ts` holds the cost rules; `scripts/qa-*.mjs` read production and are run by hand.

## Data model

The tables and columns are typed in `src/integrations/supabase/types.ts`, and each change is a file in
`supabase/migrations/`. What the public API reads of them is in `docs/api/REFERENCE.md`.

## What to watch

- A report, a strategy or a design that keeps failing must back off, never repeat a paid step every hour.
- Two report runs of one client at a time are refused while the first is under 90 minutes old.
- Social networks' picture links expire within days: reports copy their pictures when they are made.
- A client not in Sprout is measured from its public pages, which carry no impressions or link clicks.
- Figures shown to a client are counted in code; the text is checked against them before it is stored.
- Demo clients (`demo_job_id`), thought leadership only companies (`tl_only`) and Satellite sites (`satellite_site_id`)
  are left out of the agency's lists and counts.
