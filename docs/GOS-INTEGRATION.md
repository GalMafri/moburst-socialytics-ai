# gOS (moburst.ai) integration — Socialytics

This tool now supports **two** portals at once:

| Hub | Trigger | Bridge | Status |
|-----|---------|--------|--------|
| Legacy `tools.moburst.com` | `?hubToken=…` | `hub-auth-bridge` | **unchanged** |
| New `moburst.ai` (gOS) | `/auth/handoff?token=…` | `gos-auth-bridge` | **added** |

Both bridges converge on the same Supabase session (shadow user + `user_roles` +
`profiles`), so all downstream RLS, role gates, and company scoping are identical
regardless of which portal the user came from. The legacy path was not modified.

## What was added

- `supabase/functions/gos-auth-bridge/index.ts` — server-side exchange of the gOS
  single-use handoff token; role + company-slug translation; provisions the session.
- `src/utils/gosAuth.ts`, `src/pages/AuthHandoff.tsx`, `src/pages/GosPortal.tsx` —
  the `/auth/handoff`, `/login`, `/logout`, `/portal` routes.
- `src/hooks/useAuth.tsx` — gOS handoff detection (step 0) + session reconstruction
  on reload (step 2). Legacy path untouched.
- `public/health`, `public/auth/sdk-info` — static portal probe endpoints.
- `supabase/migrations/20260720000000_gos_company_slugs.sql` — adds
  `clients.company_slug` + `profiles.allowed_company_slugs`, and an **isolated** slug
  branch in `is_client_member()` (added alongside the existing name + `client_users`
  branches; inert for legacy users, so no behavior change).

## Role mapping (gOS 5 → Socialytics 3)

| gOS role | Socialytics role |
|----------|------------------|
| `super_admin`, `admin`, `account_manager` | `admin` |
| any other role, with a `moburst.com` address | `moburst_user`: every client, with full staff features, whatever companies the Hub lists (migration `20261111110000`) |
| `user`, `staff`, `moburst_user`, `client`, `viewer`, any other address | `client` |

The same rule holds for tools.moburst.com (`hub-auth-bridge/role.ts`): its Socialytics tool entry decides as before, and any `moburst.com` address is raised to at least `moburst_user`; admins stay admins. Lital, 9 Nov 2026: "make any @moburst email address automatically be granted a moburst user role, not client in both hubs" (`_shared/auth/moburstPeople.ts`). The gOS mapping is `supabase/functions/gos-auth-bridge/role.ts`. Until 9 Nov 2026 a gOS `user` with companies became a `client`, so Moburst people with assigned companies could not make designs; each gets the new role at their next sign-in. Company scoping applies to clients only: `allowed_company_slugs` limits a client, never a Moburst user.

## Company scoping

gOS sends `allowed_company_slugs` (canonical slugs, e.g. `bader-law`). The bridge
stores them on `profiles.allowed_company_slugs`; `is_client_member()` matches them
against `clients.company_slug`. `company_slug` is backfilled by slugifying the
company name — verify/adjust per client if a name doesn't slugify to the catalog
slug. Admins and Moburst users are never limited by company (`can_access_client`, 20261111110000); `allowed_company_slugs` limits clients only.

## Deploy checklist

1. **Register** on the portal — slug `socialytics`, origin = the Lovable app URL.
   Test on dev (`mobtools.ai`) first.
2. **Migration** — apply `20260720000000_gos_company_slugs.sql`.
3. **Edge function** — deploy `gos-auth-bridge` (config already sets
   `verify_jwt = false`).
4. **Secrets** (Supabase edge env):
   - `AUTH_SERVICE_URL` = `https://auth.dev-mobtools.com` (dev) /
     `https://auth.prod-mobtools.com` (prod)
   - `TOOL_ID` = `socialytics`
   - (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` already present)
5. **Frontend env** (optional): `VITE_PORTAL_URL` — defaults to `mobtools.ai` in dev
   and `moburst.ai` in prod, so usually no need to set it.
6. **Verify**: click the tool in the portal grid → lands logged in; reload stays
   logged in; a legacy `tools.moburst.com` login still works unchanged.

## Security notes (from adversarial review)

- **No dev bypass in either bridge.** `gos-auth-bridge` only ever accepted a real
  handoff token, because an `Origin`-gated `devEmail` path is spoofable when
  `verify_jwt=false`. UI-only preview still uses the frontend dev user.
  The legacy `hub-auth-bridge` carried that path until 2026-09-17, where it minted
  an admin session for any email to anyone who sent `Origin: http://localhost`.
  It has been removed; `devEmail` is now refused outright. If a preview
  convenience is ever wanted again, gate it on a server-only secret, never on a
  request header.
- **Company-scope isolation.** The gOS slug branch of `is_client_member()` fires only
  when `profiles.hub_company_name IS NULL` (a gOS session). Since the legacy bridge
  always sets `hub_company_name`, a later legacy login makes the slug branch inert —
  no cross-hub company leakage — without modifying the legacy bridge.
- **Pre-existing `client_users` branch.** Socialytics' `is_client_member()` keeps its
  legacy `client_users` override (AdVisor dropped it to fix the "Bader Law leak").
  This migration preserves that existing behavior; the gOS bridge clears
  `client_users` for gOS users so it can't affect a gOS session.
- **Dual-hub = last login wins.** gOS and legacy share one Supabase shadow user, and
  each login rewrites the single role row. A user who switches hubs takes the most
  recent hub's role/company; a still-open session from the other hub may need a
  reload. This is the "moburst.ai wins / last-write-wins" behavior to confirm as policy.

## Usage reporting (guide §15)

`supabase/functions/gos-usage-push` sends the executions in `public.gos_events`
to `POST {AUTH_SERVICE_URL}/usage/events`, every 15 minutes from pg_cron
(`20261124150000_gos_usage_push.sql`). Rules are in `gos-usage-push/usage.ts`,
the same text as AdVisor's `_shared/gos-usage.ts`:

- Sent: `execution_start`, `execution_complete` (success or failed),
  `output_delivered`. Never `tool_open`: the Auth Service records it at handoff.
- Executions: `reports.id` (kind `content_calendar`), the only executions
  `gos_events` has. Competitive reports and trend weeks are not in the view, so
  they are not sent.
- `event_id` is `socialytics-<start|complete|output>-<report id>`, so a resend
  is a no-op. `gos_usage_outbox` keeps every event the service answered for; an
  outage records nothing and the next run sends the same events again.
- A 401/403 stops the push for that token (`gos_usage_push_state`) until the
  token changes or the function is called with `?force=1`.
- Clients with `exclude_from_reporting` are left out by `gos_usage_pending()`
  (here `gos_events` itself does not filter them), so nothing of theirs is sent.
- Secrets: `MOBTOOLS_TOOL_TOKEN` (nothing is sent while it is unset) and
  optionally `AUTH_SERVICE_URL` (defaults to production, the bridge's rule).
- Tool tokens, one per Auth Service, because one backend serves both portals:
  `MOBTOOLS_TOOL_TOKEN` for production (moburst.ai) and
  `MOBTOOLS_TOOL_TOKEN_STAGING` for dev (mobtools.ai). Sign-in and the usage push
  send each service only its own token; with the matching one unset they send none.
  A token the Auth Service refuses at sign-in is logged as `GOS_TOOL_TOKEN_REFUSED`
  and the sign-in is retried without it.
- One-off history: `POST /functions/v1/gos-usage-push?backfill_from=YYYY-MM-DD`
  with `x-socialytics-secret`; `?dry_run=1` shows what would be sent.

## Known follow-ups / things to verify

- **company_slug accuracy & uniqueness.** Slugs are backfilled by slugifying the
  company name and are **not** unique-constrained. Verify each client's `company_slug`
  matches the portal's canonical slug, and that two clients don't collapse to the same
  slug (which would cross-grant). Correct by hand where needed.
- **gOS client-role UX.** Staff (admin/moburst_user) is the fully-exercised path.
  Client-role company visibility now defers to RLS via `isGosSession`; validate the
  client dashboard / reports / analytics views with a real gOS client account.
- **Handoff-token tool binding.** The exchange sends `tool_id` advisorily. Confirm with
  Growth Labs that handoff tokens are tool-scoped server-side, so a token minted for
  one tool can't be replayed against the other tool's bridge.
