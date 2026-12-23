# socialytics-server

The picture service (spec: docs/superpowers/specs/2026-11-11-picture-service-design.md). A Node 22 Hono app that runs as one function of the app's own Vercel project, `moburst-socialytics`, and is built and deployed with the site by the `vercel` job of `.github/workflows/deploy.yml`.

## Layout

- `server/` is an npm workspace of the repository (`workspaces` in the root `package.json`). The root `npm ci` installs it from the root `package-lock.json`, sharp's native files for the machine it runs on included, so the CI runner gets the Linux ones.
- `src/` is the app. `src/index.ts` builds it and exports `{ fetch }`. The app imports the product's own picture arithmetic from `../supabase/functions/_shared` and the public database address and anon key from `../public-env.ts`, which is why it is bundled.
- `npm run build --workspace server` bundles `src/index.ts` with esbuild into `dist/app.mjs` (gitignored), with sharp left external.
- `api/picture.mjs` at the repository root is the one Vercel function. It is committed and only re-exports `server/dist/app.mjs`, so Vercel finds the function in the source. The rest of `api/` is a client library, kept out of the deploy by `.vercelignore`.
- The function's build step is the `vercel-build` script of the root `package.json` (`npm run build --workspace server`), the custom build step Vercel documents for a Node.js function (Advanced Node.js usage, "Custom build step"). Vercel's Node.js builder runs it, then traces the entry and ships the bundle with sharp's native files. The site's own build is the project's build command (`npm run build`) and does not change.
- The root `vercel.json` gives the function `maxDuration` 90 and rewrites `/api/health` and `/api/picture/*` to it, ahead of the page fallback. Hono routes by the original path. Every other path, the `/api-keys` page among them, is served as before.
- The root `engines.node` is `22.x`, so Vercel runs the function on Node 22 whatever the project's Node.js setting says (package.json engines override it).

## How a call is checked

There is no shared secret. A worker opens a call in the database before each attempt (`open_picture_call`, service role only) and sends its id in the `x-socialytics-call` header. The service claims that id (`claim_picture_call`) through the project's public REST endpoint with the public anon key before it reads the request (`src/call.ts`). A claim is true once and only within 120 seconds, so an id cannot be used again. No id or a malformed one answers 401 without a database call, an id the database does not claim answers 401, and a database that does not answer gives 503, which the worker waits out. `GET /api/health` is open and says only the service's name. The service reads no environment variable.

A claimed call still cannot send the service anywhere: every link in a request must be in the product's own storage (`PRODUCT_STORAGE` in `src/storage.ts`, from `../public-env.ts`), no redirect is followed, and one call's reads and writes share 30 seconds of time in storage, counted only while storage is read or written. A link anywhere else answers 400 before anything is fetched. A well-formed id the database did not claim leaves one log line, without the id.

## The logo set

Two routes serve the lifecycle's `design_settings` step (spec: docs/superpowers/specs/2026-11-16-logo-tone-design.md). `logo-set` takes a client's stored logo and answers its own ground, the two recolored copies the making rule gives (written to the two links it was handed), and which of the website's logo files is the same logo for the other ground. `post-logos` takes one to four of the client's own posts and says, for each, whether its logo was found and which file it is closest to in color; it reads as many of them as the call's time allows (next section). `locate` also takes one or two templates in place of one logo and names the file to stamp. Everything that decides is in `supabase/functions/_shared/design/logoTone.ts` and `logoCopies.ts`. `scripts/tone-replay.ts <manifest.json>` runs stored designs and posts through the same code against an expected result per row; its manifest is exported read-only and never committed.

## A carousel's PDF

`slides` (23 Dec 2026) takes a LinkedIn carousel's slides in order and writes one PDF, a page a slide in the slide's own shape (`src/picture/slides.ts`). `schedule-sprout-post` asks for it, because LinkedIn's carousel is a document and Sprout takes that document as a PDF.

## A call's time

Three things hold for every call, whatever its pictures cost (`src/picture/routes.ts`, `src/storage.ts`, 17 Nov 2026):

- A call's time in storage is counted only while storage is read or written, so no read or write fails because of how long the work before it took.
- The search for a logo is stepwise work, a row of spots at a time (`supabase/functions/_shared/design/logoMatch.ts`, `findLogoSteps`). After 20 ms of it (`TURN_MS`) the other calls of the instance get a turn, so one long search cannot keep another call from reading its pictures or answering. Every search runs through the one place that does this (`Pace.search` in `routes.ts`): `locate`, `post-logos`, `slot` (each template, in either tone) and the look for the drawing in `slot-file`.
- Those four routes work to the time a call gives them in the `x-socialytics-budget` header, by the service's own clock. When that time is used first the answer is `{ ok: true, unfinished }` with how far the search got and, for `post-logos`, the posts that are finished. The same request with that point in `x-socialytics-from` carries on from there and ends in the same result. A call that sends no budget works to its end and is answered as it always was.

The workers send 20,000 ms (`PICTURE_WORK_BUDGET_MS`), a third of their 60 second limit for a call. How long a client's logo takes to search for therefore decides how many calls a search takes, never how long a call takes. A worker asks for one search with a budget at most 12 times (`PICTURE_MAX_ASKS`); the call after those carries no budget, so the service works it to its end and no search is asked for without end.

A point a search was stopped at belongs to the code that made it: its mark carries `SEARCH_STEPS_VERSION` (`supabase/functions/_shared/design/logoMatch.ts`). Bump that number by hand with any change to what the search tries or in what order (sizes and their step, `coarseFactor`, reach, the finer levels, how templates are ordered), so a point kept from before the deploy restarts cleanly. A `slot-file` call with a first picture composes on every call of a search and stores the composed picture once, with the call that ends the search.

The answers are the ones the search gave before it had steps, number for number: `test/searchSame.test.ts` and `supabase/tests/_shared/design/logoSearchSteps.test.ts` run the search as it was (`supabase/tests/_shared/design/searchBefore.ts`) beside the search as it is.

## Checks

```
npm ci
npm run typecheck --workspace server
npm run build --workspace server
npx vitest run server
```

To check the deploy layout without a token, write `.vercel/project.json` at the repository root (gitignored) with the project and team ids and the project's settings, then run `npx --yes vercel@63.1.2 build --prod`. The output lands in `.vercel/output`: the function is `functions/api/picture.func`, and `config.json` holds the routes.
