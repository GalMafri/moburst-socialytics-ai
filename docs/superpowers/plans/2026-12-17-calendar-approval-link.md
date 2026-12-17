# Calendar Approval Link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff send a client's calendar week as a private link; anyone with the link approves, asks for changes on, or comments on each post without signing in; the answers show on the posts in Socialytics.

**Architecture:** Two new tables hold the links (with a frozen snapshot of the posts, built in the staff browser by the PDF export's `buildCalendarExport`) and the client's answers. One edge function, `calendar-approval`, does every write and every read the public page needs, with the service role and its own caller checks. The staff side adds a "Send for approval" dialog beside Export PDF and a client line on each post card and panel; the client side is a new public route `/approve/:token`.

**Tech Stack:** React 18 + Vite + TypeScript, TanStack Query, shadcn/ui; Supabase (Postgres RLS, Deno edge functions); Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-calendar-approval-link-design.md`

## Global Constraints

- Nothing runs on the owner's laptop: no local tests, typechecks, builds or `npm run api:gen`. Tests and typecheck run on GitHub CI (`.github/workflows/checks.yml`) for the PR. "Run" steps below mean: push the branch and read the CI result (`gh pr checks`, `gh run view --log-failed`). Push the failing-test commit of Tasks 2 and 4 on its own first, so CI shows red before green; other tasks may push test and code together.
- Branch: `feat/calendar-approval-link` from `main`. One PR.
- No paid call anywhere on this path. No new secret.
- Writing rules for every word a person reads (UI copy, comments, PR text): no em dashes, no "not X but Y", plain words.
- Buttons rules from `CLAUDE.md`: `Button` returns its promise or takes `busy`; a held button carries `why`; a refused press says so (`useNotYet` / `NOT_YET`, or `useCopy` for Copy). Every clickable control carries `data-track` with a fixed name, prefix `approval.` (`src/test/telemetry/namedControls.test.tsx` rule).
- Never write `rejected_at`, `rejection_reason` or `rejection_note`. Approval writes set only `is_approved`, `approved_at`, `approved_by` (always `null` from a client).
- Limits (verbatim from the spec): token 32 random bytes, base64url; link lives 30 days; comment up to 2000 characters; name up to 80; at most 500 feedback entries per link.
- Client users never see another client's data.
- Usage counts: `user_activity` (`20260820000000_user_attribution_and_analytics.sql`) already carries rows with a null person (from `scheduled_posts`), so a client approval with `approved_by = null` needs no view change.

## Review Focus

1. **A closed, expired or made-up token** must get the same one-line refusal from `view` and `decide`, and the page shows only that line. Test in Task 2 (`view`/`decide` for each of the three) and Task 7 (page).
2. **A post key not in the link's snapshot** sent to `decide` (someone editing the request) must be refused and write nothing. Test in Task 2.
3. **The design was swapped after the link was sent:** `decide` approve keeps the entry, leaves `is_approved` alone, answers `design_changed`. Test in Task 2.
4. **Two staff members' clients:** `create` with a post key that belongs to another client, or a media URL outside this project's public `generated-media` storage, is refused. Test in Task 2.
5. **A client answers twice, or changes their mind:** the newest approve/changes entry is the one the page and the card show; older ones stay in the panel's history. Test in Task 4 (`clientLine`) and Task 7 (page shows the newest).

---

### Task 1: Tables and access rules

**Files:**
- Create: `supabase/migrations/20261217100000_calendar_approval_links.sql`
- Test: `supabase/tests/calendar-approval/migration.test.ts`

**Interfaces:**
- Produces: tables `public.calendar_approval_links` and `public.calendar_approval_feedback` with the columns of the spec's Data section. `kind` has a check constraint `kind in ('approve','changes','comment')`; `comment` `char_length <= 2000`; `author_name` `char_length between 1 and 80`; `token` unique not null; `expires_at` default `now() + interval '30 days'`; `platforms text[]` null means all. Indexes: links `(client_id, created_at desc)`; feedback `(link_id, created_at)` and `(client_id, post_key, created_at desc)`. `feedback.link_id` references links `on delete cascade`; both `client_id` reference `clients(id) on delete cascade`.
- RLS on both. Links: one `select` policy `using (public.is_moburst_staff())`. Feedback: one `select` policy `using (public.is_moburst_staff() or public.is_client_member(client_id))`. No insert, update or delete policy on either (the function writes with the service role). `revoke all ... from anon`.

- [ ] **Step 1: Write the failing test** `migration.test.ts` reads the SQL file text and asserts: both `enable row level security`; the two select policies with the exact `using` expressions above; no `for insert|update|delete|all` policy; `token text not null unique` (or a unique index on token); the three-value kind check; the 2000 and 80 limits; `interval '30 days'`; `revoke all on public.calendar_approval_links from anon` and the same for feedback; the string `rejected_at` does not appear.
- [ ] **Step 2: Write the migration** to make it pass.
- [ ] **Step 3: Commit** `git add -- supabase/migrations/20261217100000_calendar_approval_links.sql supabase/tests/calendar-approval/migration.test.ts && git commit -m "Approval links: tables and access rules"`

### Task 2: The approval logic (shared, testable)

**Files:**
- Create: `supabase/functions/_shared/calendar/approval.ts`
- Test: `supabase/tests/calendar-approval/approval.test.ts`

**Interfaces:**
- Produces (all exported from `approval.ts`):
  - Types: `SnapshotMedia { url: string; kind: "image" | "video" }`; `SnapshotPost { key; date; time; platform; platformKey; format; isStory; textOnly; copy; hashtags: string[]; cta; media: SnapshotMedia[]; stories: SnapshotPost[] }`; `ApprovalSnapshot { days: Array<{ date; label; posts: SnapshotPost[] }>; counts: { posts: number; stories: number }; platforms: string[] }` (structurally the same as `CalendarExport` in `src/lib/calendarExport.ts`, which must stay assignable to it); `FeedbackKind = "approve" | "changes" | "comment"`; `ApprovalOutcome = "set" | "cleared" | "unchanged" | "no_design" | "design_changed"`.
  - Constants: `LINK_DAYS = 30`, `MAX_COMMENT = 2000`, `MAX_NAME = 80`, `MAX_ENTRIES = 500`, `CLOSED_LINE = "This link is closed or has expired. Ask your Moburst team for a new one."`, `FULL_LINE = "This link has taken all the answers it can. Ask your Moburst team for a new one."`.
  - `newToken(): string` (32 bytes from `crypto.getRandomValues`, base64url, no padding: 43 chars).
  - `snapshotPosts(s: ApprovalSnapshot): SnapshotPost[]` (every post and every Story inside, flat).
  - `linkOpen(link: { closed_at: string | null; expires_at: string }, now: Date): boolean`.
  - `createLink(db, a: { clientId; userId; dateFrom; dateTo; platforms: string[] | null; snapshot: ApprovalSnapshot; mediaPrefix: string }): Promise<{ id; token; expires_at }>`: refuses (throws `ApprovalRefused(status 400, line)`) when the snapshot has no posts, when any `snapshotPosts` key is not a `calendar_posts.post_key` of `clientId`, or any media URL does not start with `mediaPrefix` (`${SUPABASE_URL}/storage/v1/object/public/generated-media/`).
  - `closeLink(db, linkId: string, userId: string): Promise<void>` (sets `closed_at`, `closed_by`; a link of a client the caller cannot write is refused by the caller check in Task 3, not here).
  - `viewLink(db, token: string, now: Date): Promise<ViewAnswer>` where `ViewAnswer = { client: { name: string; logo_url: string | null; logo_background: string | null }; link: { date_from; date_to; expires_at }; snapshot: ApprovalSnapshot; entries: Array<{ post_key; kind: FeedbackKind; comment: string | null; author_name; created_at }> }` (entries of this link, oldest first). Unknown, closed or expired token: throws `ApprovalRefused(404, CLOSED_LINE)`.
  - `decide(db, token: string, d: { postKey; kind: FeedbackKind; comment?: string | null; authorName: string }, now: Date): Promise<{ entry; approval: ApprovalOutcome }>`.
  - `class ApprovalRefused extends Error { status: number }`.
- Logo: same rule as `logoOf` in `CalendarExportButton.tsx` (design_brand_settings.logo_path in `generated-media`, else `clients.logo_url`; background only when it matches the hex `COLOR` pattern there).

`decide` rules, in order:
1. Link open, else `ApprovalRefused(404, CLOSED_LINE)`.
2. `postKey` in `snapshotPosts(link.snapshot)`, else `ApprovalRefused(400, "This post is not on this link.")`.
3. `authorName` trimmed 1..80; `comment` trimmed up to 2000; `changes` and `comment` need a non-empty comment ("Say what to change." / "Write a comment first."). Else 400.
4. Count of this link's entries `>= MAX_ENTRIES` → `ApprovalRefused(429, FULL_LINE)`.
5. Insert the entry.
6. `comment` → `unchanged`. For `approve`/`changes`: rows = `post_iterations` of the link's client with `calendar_post_key = postKey`, `is_selected = true`, `rejected_at is null`, `archived_at is null`, non-empty `media_urls`. None → `no_design`. If the seen post's media URLs are not all in those rows' `media_urls` (or the seen post had none) → `design_changed`. Else update those rows' ids and every row sharing their `variant_group_id`: approve → `{ is_approved: true, approved_at: now, approved_by: null }` → `set`; changes → `{ is_approved: false, approved_at: null, approved_by: null }` → `cleared`.

- [ ] **Step 1: Write the failing tests** with a small in-memory fake db (the style of `supabase/tests/delete-client/index.test.ts`): `newToken` is 43 base64url chars and two calls differ; `linkOpen` false when closed and when `expires_at <= now`; `createLink` refuses another client's post key, a media URL outside the prefix, and an empty snapshot, and stores `expires_at` 30 days on; `viewLink` refuses unknown, closed and expired tokens with `CLOSED_LINE` and status 404; `decide` refuses a post key not in the snapshot and writes nothing; refuses `changes` with a blank comment; refuses at 500 entries with 429 and `FULL_LINE`; approve with the seen design in use → `set` and the group rows get `is_approved: true, approved_by: null`; approve after the design changed → `design_changed` and no `post_iterations` write; approve on a text-only post → `no_design`; changes on an approved post → `cleared`; `comment` → `unchanged`; no update payload ever contains `rejected_at`; a Story's own key (inside a post's `stories`) is accepted.
- [ ] **Step 2: Push and confirm CI fails** on the missing module.
- [ ] **Step 3: Implement `approval.ts`** to the interfaces above.
- [ ] **Step 4: Push and confirm these tests pass on CI.**
- [ ] **Step 5: Commit** (test commit, then code commit).

### Task 3: The edge function

**Files:**
- Create: `supabase/functions/calendar-approval/index.ts`
- Modify: `supabase/config.toml` (add `[functions.calendar-approval]` `verify_jwt = false`)
- Modify: `supabase/functions/api/internal-only.ts` (add `"calendar-approval": "Approval links: staff make and close them on the calendar, and the client's approval page reads and answers them by the link's token; not work on a client's behalf."`)
- Test: `supabase/tests/calendar-approval/index.test.ts`

**Interfaces:**
- Consumes: Task 2's `createLink`, `closeLink`, `viewLink`, `decide`, `ApprovalRefused`; `requireStaff`, `AuthzError` from `_shared/auth/requireStaff.ts`; `createClient` from `_shared/supabase.ts`.
- Produces: `POST` body `{ action: "create" | "close" | "view" | "decide", ... }`.
  - `create` `{ client_id, date_from, date_to, platforms, snapshot }` → `requireStaff(req)`, then `asCaller.rpc("can_write_client", { _client_id })` true (as `record-design-feedback` does) → `{ ok: true, link: { id, token, expires_at } }`.
  - `close` `{ link_id }` → staff, reads the link's client, `can_write_client` → `{ ok: true }`.
  - `view` `{ token }` → no caller check → `{ ok: true, ...ViewAnswer }`.
  - `decide` `{ token, post_key, kind, comment, author_name }` → no caller check → `{ ok: true, entry, approval }`.
  - `ApprovalRefused` → `{ error: line }` with its status; `AuthzError` → its status; anything else → 500 `{ error: "Something went wrong. Try again in a minute." }` (the raw message goes to `console.log`, never to the anonymous caller).
  - CORS headers as `record-design-feedback`.

- [ ] **Step 1: Write the failing test** mocking `requireStaff` and `createClient` (pattern: `supabase/tests/delete-client/index.test.ts`): `view` and `decide` work with no Authorization header; `create` and `close` without staff answer the `AuthzError` status and touch nothing; `create` for a client `can_write_client` refuses answers 403; a thrown database error on `view` answers 500 with the generic line and not the raw message; an unknown `action` answers 400.
- [ ] **Step 2: Implement `index.ts`, the config entry and the `INTERNAL_ONLY` line.** `supabase/tests/api/actions-coverage.test.ts` must stay green once Task 6 and 7 call the function.
- [ ] **Step 3: Push; CI green for `supabase/tests/calendar-approval` and `supabase/tests/api`.**
- [ ] **Step 4: Commit.**

### Task 4: Staff-side reading rules

**Files:**
- Create: `src/lib/calendarApproval.ts`
- Test: `src/test/calendar/calendarApproval.test.ts`

**Interfaces:**
- Consumes: types from Task 2 (import from `../../supabase/functions/_shared/calendar/approval`, as `calendarExport.ts` imports from `_shared`).
- Produces:
  - `type FeedbackRow = { id; link_id; client_id; post_key; kind: FeedbackKind; comment: string | null; author_name: string; created_at: string }`; `type LinkRow = { id; client_id; token; date_from; date_to; platforms: string[] | null; snapshot: ApprovalSnapshot; created_by: string | null; created_at; expires_at; closed_at: string | null }`.
  - `approvalUrl(origin: string, token: string): string` → `${origin}/approve/${token}`.
  - `clientLine(entries: FeedbackRow[], postKey: string): { kind: "approve" | "changes"; at: string; text: string } | null` — the newest `approve`/`changes` entry for the post across all links; text `"Client approved, Dec 22"` / `"Client asked for changes, Dec 22"` (date by `shortDate` from `calendarPosts.ts`).
  - `seenPost(links: LinkRow[], postKey: string): SnapshotPost | null` — from the newest link (by `created_at`) whose snapshot holds the post.
  - `changedSinceSeen(seen: SnapshotPost | null, now: { copy: string; media: string[] }): boolean` — false with no `seen`; true when trimmed copy differs, or the seen media URLs are not all in `now.media`, or seen had none and now has some.
  - `linkSummary(link: LinkRow, entries: FeedbackRow[], now: Date): { state: "open" | "closed" | "expired"; approved: number; changes: number; waiting: number; lastAnswer: string | null }` — per post of the snapshot, by that post's newest approve/changes entry on this link; `waiting` is posts with none.

- [ ] **Step 1: Write the failing tests** for each function, including: two entries for one post, the newer `changes` wins over an older `approve`; a `comment` entry never sets the line; an older link's approval still shows when a newer link has no answer; `changedSinceSeen` true after a copy edit, false for the same copy with different surrounding whitespace; `linkSummary` counts a Story as its own post.
- [ ] **Step 2: Push; confirm CI fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Push; CI green. Commit.**

### Task 5: Share the export dialog's selection

**Files:**
- Create: `src/components/calendar/export/useExportSelection.ts`, `src/components/calendar/export/ExportSelectionFields.tsx`
- Modify: `src/components/calendar/export/CalendarExportButton.tsx`
- Test: existing `src/test/calendar/calendarExportDialog.test.tsx` and `calendarExportPlacement.test.tsx` stay green unchanged.

**Interfaces:**
- Produces: `useExportSelection({ clientId, week, timeZone, posts, open }): { mode; setMode; dates; setDates; from; to; networks; left; toggle; reset(): void; doc: CalendarExport | null; held: string | null; client: { name: string | null; logoUrl: string | null; logoBackground: string | null } | null }` — the queries, `datesProblem`, networks, `doc` and `held` moved verbatim from `CalendarExportButton` (the last `held` line reads "Check at least one network." so both dialogs can use it). `ExportSelectionFields({ selection, idPrefix })` renders the Dates segment, date inputs and network checkboxes exactly as today, with ids from `idPrefix` (`export` for the PDF, `approval` for the link).
- [ ] **Step 1: Move the code; `CalendarExportButton` uses the hook and the fields.** No behaviour change.
- [ ] **Step 2: Push; CI green for `src/test/calendar`. Commit.**

### Task 6: Send for approval dialog

**Files:**
- Create: `src/components/calendar/export/SendForApprovalButton.tsx`
- Modify: `src/pages/ClientCalendar.tsx` (render it right after `CalendarExportButton`, same `isMoburstStaff && !!client.data` condition and props)
- Test: `src/test/calendar/sendForApproval.test.tsx`; `src/test/buttons/clientCalendar.buttons.test.tsx` stays green (add `calendar_approval_links: []` and `calendar_approval_feedback: []` to its tables if needed).

**Interfaces:**
- Consumes: Task 5 hook and fields; Task 4 `approvalUrl`, `linkSummary`, `LinkRow`, `FeedbackRow`; `useCopy`; `useNotYet`.
- Behaviour: trigger `Button` "Send for approval" (`data-track="approval.open"`, icon `Send`). Dialog title "Send for client approval", description "A private link to the posts. Anyone with it can approve them or ask for changes, without signing in." Fields from Task 5. "Create link" (`approval.create`) returns the `supabase.functions.invoke("calendar-approval", { body: { action: "create", client_id, date_from, date_to, platforms: chosen, snapshot: doc } })` promise; held with `why` = `held`; refusal → the not-yet line with the function's `error`. After success the new link shows on top with its URL in a read-only input and "Copy link" (`approval.copy`). Below, "Links for this client": rows read from `calendar_approval_links` (client, newest first, limit 20) and their `calendar_approval_feedback`, each showing `rangeLabel(date_from, date_to)`, "Made Dec 17", the `linkSummary` counts ("3 approved, 1 asked for changes, 4 waiting"), "Last answer Dec 18" when any, and state; open rows get "Copy link" (`approval.row-copy`) and "Close link" (`approval.close`, returns the invoke promise; on success the row reads "Closed").
- [ ] **Step 1: Write the failing test** with mocked `supabase` (pattern: `calendarExportDialog.test.tsx`): "Create link" is held with its reason until designs are read; pressing it sends `action: "create"` with the built snapshot and the chosen networks; the link shows as `${origin}/approve/<token>`; a refused create shows the function's line; the list shows a summary line from fixture rows; "Close link" sends `action: "close"` with the row id. Placement: staff see the button beside Export PDF; a client user does not.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Push; CI green for `src/test/calendar`, `src/test/buttons`, `src/test/telemetry`, `supabase/tests/api`. Commit.**

### Task 7: The client's approval page

**Files:**
- Create: `src/pages/ApprovePage.tsx`, `src/components/approval/ApprovalPostCard.tsx`
- Modify: `src/App.tsx` (route `<Route path="/approve/:token" element={<ApprovePage />} />` before the catch-all; outside every gate)
- Test: `src/test/approval/approvePage.test.tsx`, `src/test/buttons/approvePage.buttons.test.tsx`

**Interfaces:**
- Consumes: the function's `view` and `decide`; Task 2 types and `snapshotPosts`.
- Behaviour:
  - Reads `view` once on load (TanStack Query, `retry: 1`). While reading: "Opening the posts." Refusal: the function's line alone (the closed line), no posts. A read that fails for another reason: "The posts did not open. Try again in a minute." with a Try again button (`approval.page.retry`).
  - Header: logo (on its background colour when given), client name, `rangeLabel`, `exportCountLabel(counts)`, and a line "Approve each post, or ask for changes. Your Moburst team sees your answers right away."
  - Days with their `label`, posts in snapshot order; each `ApprovalPostCard` shows date, time, network, format, every media item (images; `<video controls>` for videos; a missing file shows "This design is no longer available"), full copy with line breaks, hashtags, CTA; Stories as nested cards with their own controls.
  - Per post: the newest approve/changes entry of this link shown as "Approved by Dana, Dec 18" or "Changes asked by Dana, Dec 18"; earlier comments listed under it. Buttons "Approve" (`approval.page.approve`), "Ask for changes" (`approval.page.changes`), "Send comment" (`approval.page.comment`), a textarea "Comment". "Ask for changes" and "Send comment" are held with `why` "Write what to change first." / "Write a comment first." while the box is empty. Each press returns the `decide` promise; on success the card shows the new state and clears the box; a refusal shows the function's line on that card.
  - Name: before the first press, a small form asks "Your name" (input + "Continue", `approval.page.name`); kept in `localStorage` under `approval-name:<token>`; "Not you? Change name" (`approval.page.rename`).
  - No `AppLayout`, no sign-in, no telemetry dependency on a signed-in user (check `Telemetry` tolerates a signed-out visitor; it already runs on `/auth`).
- [ ] **Step 1: Write the failing tests:** renders posts and Stories from a fixture `view`; closed token shows only the closed line; the name form appears on first press and is remembered; "Ask for changes" held with its reason on an empty box; Approve sends `{ action: "decide", token, post_key, kind: "approve", author_name }`; after two answers on one post, the newer is the one shown; a refused decide shows its line on that card. Buttons test with `pressEvery` in `hang` and `fail` modes, as `clientCalendar.buttons.test.tsx`, with `functions["calendar-approval"]` answering `view`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Push; CI green. Commit.**

### Task 8: Client answers on the calendar

**Files:**
- Create: `src/components/reports/calendar/ClientFeedbackContext.tsx`, `src/components/reports/calendar/ClientFeedback.tsx`
- Modify: `src/components/reports/calendar/ContentIdeasTab.tsx` (wrap the same children as `DesignRequestsProvider` with `ClientFeedbackProvider clientId={clientId}`), `src/components/reports/calendar/PostCard.tsx` (the client line under the status chip), `src/components/reports/calendar/PostPanel.tsx` (the "Client feedback" section above the tabs)
- Test: `src/test/calendar/clientFeedback.test.tsx`

**Interfaces:**
- Consumes: Task 4 `clientLine`, `seenPost`, `changedSinceSeen`, `FeedbackRow`, `LinkRow`.
- Produces: `ClientFeedbackProvider({ clientId, children })` reads `calendar_approval_feedback` for the client (newest first, `readAll`) and `calendar_approval_links` (`id, created_at, snapshot`, for staff; RLS answers none to a client user), query key `["client-feedback", clientId]`, refetch every 60 s while the tab is visible. `useClientFeedbackForPost(postKey: string | undefined): { line: ReturnType<typeof clientLine>; entries: FeedbackRow[]; seen: SnapshotPost | null }` (empty when outside the provider).
- Card: under the chip, `line.text` in `t-label` (lime-ish accent for approve, amber for changes, matching existing badge classes), plus " · Changed since the client saw it" when `changedSinceSeen(seen, { copy: postCopyOf(post), media: iteration?.media_urls ?? [] })`.
- Panel: when `entries.length`, a section "Client feedback" listing entries newest first: name, date and time, "Approved" / "Asked for changes" / "Comment", the comment text; the changed note when it applies.
- [ ] **Step 1: Write the failing tests:** a card with an approve entry shows "Client approved, Dec 22"; a newer changes entry replaces it; a comment-only post shows no line; the changed note appears after the copy differs from the snapshot; the panel lists all entries newest first; a card outside the provider renders as before.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Push; CI green for `src/test/calendar` and `src/test/buttons`. Commit.**

### Task 9: Review, merge and release

- [ ] **Step 1:** Open the PR (`gh pr create`), body in plain words, ending with the Claude Code line. Bind it with the ccd_pr tools. Full CI green (checks, core-peer).
- [ ] **Step 2:** Whole-branch review by a fresh reviewer; fix what it confirms; CI green again.
- [ ] **Step 3:** Merge to `main`.
- [ ] **Step 4:** Ask the Lovable agent (`send_message`) to apply `20261217100000_calendar_approval_links.sql` and deploy the `calendar-approval` function; confirm with `query_database`: `select count(*) from calendar_approval_links` answers, and `select relrowsecurity from pg_class where relname in ('calendar_approval_links','calendar_approval_feedback')` is true for both.
- [ ] **Step 5:** Publish the site (`deploy_project`, no name); wait for the GitHub `deploy` workflow run on the merge commit (socialytics.moburst.com). Check each address's `assets/index-*.js` is new and contains `approve/`.
- [ ] **Step 6:** Live check without a sign-in: `POST .../functions/v1/calendar-approval {"action":"view","token":"x"}` answers 404 with the closed line. Opening `/approve/x` on the live site shows the closed line. Making a real link on a client is the owner's call: report that it was not done.
