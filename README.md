# Socialytics

Moburst's organic social tool: client brand and strategy, monthly and competitive reports, a content calendar with copy, designs and videos, drafts to Sprout Social, and thought leadership.

- Site: https://socialytics.moburst.com. A push to main tests, builds and releases it (`.github/workflows/deploy.yml`).
- The Lovable copy of the site changes when the project is published in Lovable. Edge functions and database migrations go live through Lovable.
- Stack: Vite, React, TypeScript, shadcn/ui and Tailwind in `src/`; Postgres and Deno edge functions in `supabase/`.
- Rules for working here: `CLAUDE.md`. Stack, background jobs and what to watch: `.agents/qa-project-context.md`. The API: `docs/api/REFERENCE.md`.

```sh
npm ci
npm run dev
npx vitest run
```

## The picture service (`server/`)

The picture service is a Node 22 function that does all picture work for the design and video workers. It runs in the app's own Vercel project, `moburst-socialytics`, at `https://moburst-socialytics.vercel.app/api/picture/*`, and `GET /api/health` there says it is up.

`server/` is an npm workspace of this repository, so `npm ci` at the root installs it. To work on it, run `npm run typecheck --workspace server` and `npm run build --workspace server`. Its tests run with the rest (`npx vitest run server`), and `npx tsc -b --force` type-checks it.

It deploys with the site, through the `vercel` job in `.github/workflows/deploy.yml` on every push to main. Layout: `server/README.md`.

It has no secret and no environment variable. A worker opens a call in the database before each attempt and the service claims it once (`supabase/migrations/20261116100000_picture_calls.sql`).
