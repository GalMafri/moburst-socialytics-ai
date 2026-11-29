# Own competitor analysis, step 4: the monthly report from our reads (29 Nov 2026)

Plan: `2026-11-25-own-competitive-cutover-plan.md`, step 4. Lital approved decisions 1, 2 and 4 on 26 Nov; she said to continue past step 3 on 29 Nov. Steps 1 to 3 are live: 136 profiles read (123 read, 13 not confirmed), weekly reads every Monday, and the weekly feed of the 15 clients without RivalIQ is built from the reads.

## Goal

A competitive report for a confirmed set with no RivalIQ landscape (15 clients) is made from `social_posts`, `social_post_metrics` and `social_profile_snapshots`, in today's report shape, and compares companies on engagement per 1,000 followers (per 1,000 views on TikTok, decision 2). Bader Law and Pay The Pyper keep RivalIQ until the side-by-side check (step 6). Old reports draw exactly as before.

## What stays

Everything from `aggregate` onward in `pipelines/definitions/competitive.ts`: aggregate, the Claude analysis, parse, repair, assemble, write, the writer `completedCompetitiveReport`, the quality check, the report shape and its screens. The only differences are the inputs, a metric basis flag the shared metrics read, and wording where the source matters.

## Design

### 1. Which source a run uses

`buildCompetitivePayload` (`_shared/reports/payloads.ts`) adds `source: "public"` to the request when the confirmed set has no RivalIQ landscape (`readsPublicly`, `competitive/publicFeed.ts`), else `source: "rivaliq"`. Every path that starts a competitive report goes through it (dispatch, run-report, the API action, the MCP tool).

### 2. The pipeline

`start` goes to a new step `public_sources` when `request.source === "public"`, in place of `landscape` … `owned`. `public_sources` builds, in one step and with no paid call, the payloads the RivalIQ steps would have put (the same keys `replay_sources` puts), then goes to `aggregate`:

- `landscape`: `{ landscape_id: "public", landscape_name: "Public profiles", matched_by: "public_profiles", focus_company_id: null, client_company_id: "client:<client id>", selected_company_ids: [<selected competitor ids>], companies: [client and the three competitors, with id, name, url = website, is_focus false, handles from social_profiles] }`.
- `rivaliq.companies`: `{ companies: <the same list> }`, so the client is matched by id (no CLIENT_IDENTITY_UNVERIFIED).
- `rivaliq.metrics.summary` and `.previous`: one row per company, with `mainPeriodStart`/`mainPeriodEnd` equal to the period (and `previousPeriodOf`), built from the confirmed, active profiles' posts published in it (newest counts per post):
  - `crossChannelSocialActivity` (posts), `crossChannelSocialEngagement` (likes + comments + shares of posts whose likes are shown), `crossChannelEstimatedImpressions: null`, `facebookLikelyBoostedPosts: null`;
  - per network, the `NETS` keys for Instagram, Facebook and TikTok: followers, posts, engagement, and TikTok views;
  - `crossChannelSocialAudience`: the sum of the networks' followers, as below.
  - A company with no read profile on a network has no keys for it (unknown, never 0). LinkedIn is not in `NETS`; its figures go in `additional_metrics` (below), as the LinkedIn source's do.
- `rivaliq.metrics.timeseries`: daily rows per company (posts, engagement).
- `rivaliq.metrics.audience`: one row per company with `mainPeriodEnd` = the day of the follower figure used and the followers per network.
- Followers: the snapshot nearest to the period's end (the newest on or before it, else the oldest after it). Reads began 29 Nov 2026, so October's report uses the 29 Nov figures, and says so through `audience_as_of` (`rivaliq_audience_snapshot.as_of`), which the screens already show.
- `linkedin.merged`: `{ socialPosts: <every read post of the period and the previous period, in the feed's post shape (publicFeed.ts feedPostOf)>, additional_metrics: { <company id>: { coverage: "complete", provider: "public", posts, engagement, audience_snapshot: { followers, as_of }, previous: { coverage, period, posts, engagement } } } for LinkedIn, linkedin_sources: [], linkedin_posts: <LinkedIn post count> }`.
- `owned.collected` and `posts.merged`: `collectOwnedCompetitive` and `mergeOwnedPosts`, exactly as the `owned` step (the client's Sprout posts replace its public ones on Sprout's networks).
- `rivaliq.socialposts`: `{ socialPosts, pages: 0, failed_windows: 0, truncated_pages: 0 }`.
- The `socialposts` snapshot is written as the `owned` step writes it, with landscape id `public` and `expected_windows: 1`, so the writer's coverage rule holds.

A profile not read for the period (not confirmed, read failed) adds nothing for its network: that company's network is "Not compared", never 0.

### 3. The metric basis

`aggregate` stores `metric_basis: "followers"` on the aggregates of a public run (absent means today's `impressions`). `reportMetrics.ts` reads it:

- per network and overall, the rate is engagement per post divided by followers (stored as a fraction, like today's rate; the screens show it per 1,000 followers);
- on TikTok, engagement divided by views (shown per 1,000 views);
- impressions stay null; the Impressions dimension is left out of the benchmark (factualDimensions already drops a dimension with no values).

The client's Sprout figures (measured impressions) are not put beside a competitor's: on a followers-basis report, the client's rate uses its followers too (decision 2: "the client's own rate per impression stays in the monthly social report and is never put beside a competitor's").

### 4. Words

- The analysis prompt (`competitive/prompt.ts`, `analysis.ts`) gets the followers definition when `metric_basis` is `followers`: no impressions, no "likely boosted", no estimate wording.
- `assembleReportData` stores `source` from the request (`public` or `rivaliq`) and no `rivaliq_calls` for a public run.
- Report screen: the staff chip reads "Public profiles" for `source: "public"`; the rate label reads "engagements per 1,000 followers" (views on TikTok); the two "impressions are estimates" lines show only when the report has impressions. `rateLabels.ts` holds the labels.

### 5. Gates

- `run-report`: a public set with at least one read profile is not "waiting for tracking".
- `run-scheduled-jobs/dispatch.ts`: a public set skips `checkLandscape`. A public set whose profiles have no done read waits, with reason "Waiting for this set's first profile reads." (daily recheck, as tracking waits are).
- The pipeline's required secret `RIVALIQ_API_KEY` stays until the cut-over (it is set).
- Run page and Competitors screen: a public set with read profiles offers the run again (step 3 hid it).

### 6. First reports

After release, one report per public client for October 2026 (1 to 31 Oct; previous period September, both inside the 90-day read), through the scheduled-report path, not 7 Dec. Claude only: about USD 0.50 to 0.75 each (decision 4).

## Tests (written first)

1. `public_sources` builds each payload for a set with two read networks and one unread: shapes, the period rows match the period, unknown network absent, LinkedIn in `additional_metrics`, followers as of the nearest snapshot.
2. The whole pipeline runs a public request end to end with fakes and stores a `complete` report: `source: "public"`, `metric_basis: "followers"`, rates per follower, impressions null, quality check passes.
3. `reportMetrics`: followers basis rate per network and overall; TikTok per view; an impressions-basis report unchanged (existing tests stay green).
4. `buildCompetitivePayload` source; dispatch skips the landscape check for a public set and waits when nothing is read; run-report not waiting.
5. Prompt carries the followers definition only for a followers basis.
6. Screen labels per basis; the impressions lines hidden without impressions.

## Not in this step

The side-by-side check (step 6) and the cut-over (step 7). The strategy reading `social_posts` directly. X and competitors' YouTube.

## Review of 29 Nov and Lital's answers (these replace the sections above where they differ)

Lital, 29 Nov 2026, on three questions: the client is measured from its public reads like the competitors (Sprout's figures stay in the monthly social report); the rate is engagement per post per 1,000 followers overall and per network, LinkedIn included, posts with hidden likes left out of the post count, TikTok also per 1,000 views on its own row; the first reports show no previous-month change for followers and the rate until a month of weekly readings exists.

Changes the code review asked for:

1. LinkedIn figures copy `verifyLinkedInRows`' shape exactly: `{ provider: "public", profile_url, period: { start, end }, posts, engagement, coverage: "complete", previous: { period, posts, engagement, coverage }, audience_snapshot: { followers, as_of } }`; `previous` only when the reads cover it.
2. Followers are never put in the summary rows. They go in the audience row only (with `crossChannelSocialAudience`), so the screens show "as of <date>".
3. `rivaliq.socialposts` carries `expected_windows: 1, failed_windows: 0, truncated_pages: 0`, and `linkedin.merged` spreads it, so the stored `socialposts` snapshot passes the writer.
4. Cross-network posts and engagement leave LinkedIn out (it is added from `additional_metrics`); a company with no compared network but LinkedIn has `crossChannelSocialActivity: 0`; a company with no compared profile at all is left out of the report, and a run whose client has none stops with a plain reason.
5. Only compared profiles' posts of the period go into the post sample.
6. One rate formatter for both bases (`src/lib/rateLabels.ts` and its server twin): per 1,000 followers or views on a followers basis, percent on an impressions basis, used by the report screen, the dashboard tile, the change notes, the executive summary, the figure checks, the calendar and strategy context, revise-suggestion and the prompt. The API exposes `metric_basis` (additive, `npm run api:gen`).
7. The client is read publicly: `social-read/profiles.ts` reads the client's own profiles on every network, Sprout or not; `public_sources` sets the owned source to `not_connected` for the report.
8. A network counts for a period only when the profile's done reads cover the period (first read window, or the oldest post when a read reached its post cap); otherwise it is "Not compared".
9. A public source is labelled `public`, never "rivaliq" or "estimated"; `ANALYSIS_INTRO` and the prompt say followers.
10. A public request always runs on the app engine.
11. `metric_basis` goes on the aggregates before the normalize call; the status, companies and metrics snapshots are written too, so a public report can be replayed.
