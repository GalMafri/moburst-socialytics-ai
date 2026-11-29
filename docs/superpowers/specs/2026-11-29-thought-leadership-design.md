# Thought leadership tab: design

Status: draft for Lital's approval, 29 Nov 2026. Nothing is built and no paid call has been made.

## 1. Why

Lital asked for this on 29 Nov 2026. The social team (Sinéad, Neria) asked for it in the 26 Nov sync, and Lital promised it "by the end of this quarter for sure".

The social team writes LinkedIn content for executives at Moburst's clients. Today they do it by hand. Moburst's earlier LinkedAI tool (linkedai-new.moburst.com, still running) drafted posts from a topic the user typed and a style and tone picked from dropdowns. Lital calls it archaic. It never read the person's own posts, made no articles, used no real material, and every person sounded alike.

The new tab works like the Socialytics calendar: it plans and drafts on its own, from how the person's own LinkedIn posts performed, their expertise and their company's real material. Each piece has its own point of view. LinkedIn articles are indexed by Google and AI search engines, so generic or repeated content is a failure even if it reads well.

It is client-facing. Clients who pay for Socialytics may use it themselves. It serves client executives first, and "anyone really" (Lital): a Moburst person, or anyone else a client wants to write for.

## 2. Goals

1. A person is set up once from their LinkedIn profile URL. The tab reads their profile and posts, then learns their voice, the look of their post images, their topics and what performs for them.
2. It plans pieces ahead (posts and articles) and drafts them without anyone typing a topic. Each piece takes one angle backed by one real proof point from the company's material.
3. Every piece gets a generated image based on its content, made by Socialytics' existing image pipeline.
4. A person who connects their own LinkedIn account can have pieces posted to it directly, now or at a set time, with no Sprout involved.
5. Moburst staff and client users can draft for someone else with the same tools. Posting for that person needs their connection and their approval.
6. No two pieces repeat an angle, and no piece repeats something the person already posted.

## 3. Non-goals (for now)

- LinkedIn newsletters as their own format. LinkedIn offers no API for them (section 5). An article draft serves the same need: the person pastes it into a newsletter edition if they have one.
- Company Page posting. That is the 3 Nov direct-posting design (`2026-11-03-direct-posting-design.md`), a separate project.
- Other networks (X, Threads).
- Comments, replies or engagement on other people's posts.
- A public API action or a Claude connector tool for this tab in the first two releases (section 12).

## 4. Anti-goals (what would make it a failure even if it works)

- Generic thought leadership: pieces that any executive in the field could have posted.
- An invented figure, quote, client name or case study. Every factual claim comes from a stored source the reader can open.
- A post going out under someone's name that they never saw (unless they chose otherwise, section 9).
- A post going out twice.
- One client seeing another client's people, drafts or material.
- An on-screen note about the tool's own state or limits (Lital's rule). What can't work is hidden and the reason is logged.

## 5. What LinkedIn allows (checked against LinkedIn's docs on 29 Nov 2026)

| Need | Possible? | How |
|---|---|---|
| Post as the person | Yes, no review | "Share on LinkedIn" product, permission `w_member_social`, "Required to create a LinkedIn post on behalf of the authenticated member" ([Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin)). Posts API content types: text, images, video, documents, article (link), multi-image, poll ([Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api)). Member limit 150 requests a day |
| Schedule a post | Not on LinkedIn's side | "PUBLISHED is the only accepted field during creation." Socialytics holds the piece and sends it at its time |
| Stay connected | 60 days | "Currently, all access tokens are issued with a 60-day lifespan." Refresh tokens are "available for a limited set of partners" ([auth code flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow)). The person reconnects about every 60 days |
| Publish a LinkedIn article or newsletter | No | No documented API. The Articles API page returns 404. The Posts API "article" is a link post with title, description and thumbnail, and "does not support URL scraping" |
| Read the person's own posts | Not with an open permission | Listing a person's posts needs `r_member_social`, which "is a closed permission. We're not accepting access requests at this time" ([Community Management overview](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview)) |
| Read post performance | Only with approval, only for known posts | `memberCreatorPostAnalytics` with `r_member_postAnalytics` gives impressions, members reached, reactions, comments, reshares, saves, sends, link clicks, followers gained ([Post statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics)). It is part of the Community Management API, a "vetted product" with a screencast review, and it reports on post URNs we already know |

What follows from this:

- **Reading** uses Apify's `harvestapi/linkedin-profile-posts` actor: no login, public posts with text, images, reactions, comments and reposts, no impressions. Price on its store page: USD 1.50 to 2 per 1,000 posts. Socialytics already reads LinkedIn company pages for competitors the same way. LinkedIn's API terms bar scraping (3.1(24)), the same exposure the competitor reads already carry.
- **Posting** uses the open permission. Lital's legal read is worth having on two API-terms clauses before staff post for an executive: 3.1(3), "publish information impersonating a Member", and 3.1(26), using the APIs "to automate posting". The approval rule (section 9) is designed with 3.1(3) in mind.
- **Articles** are drafted in full here and pasted into LinkedIn's article editor by the person. Socialytics can then post a short feed post that links to the article.
- **Impressions** are a later option: apply for the Community Management API and read analytics for the posts this tab published (release 3).

## 6. Approaches considered

**A. Its own feature that reuses Socialytics' engines (chosen).** New tables for people, their posts, proof material and pieces. New code in its own function folder. It reuses the voice prompt and parsers in `_shared/voice/voice.ts` (pure, take any post text), the image pipeline `generate-post-image` (called as the project), the Apify start-then-look pattern of `social-read`, the scheduled-jobs worker, the paying desk, and the token storage the 3 Nov design planned. Trade-off: the most new code, but people, articles and LinkedIn-only rules bend nothing that works today.

**B. Each person is a mini-client.** A row in `clients` per person, so the calendar, voice, notes and design engine run unchanged. Rejected: people would show in every client list, report, cost line and competitor screen; articles don't fit the calendar; a client user would see their CEO as a separate brand.

**C. People inside the client's calendar.** Pieces appear in the company calendar tagged with a person. Rejected: the calendar is a brand's multi-platform week, articles don't fit, and a person's pieces would mix with the brand's posts, with no room for a per-person rule on who sees them (section 13, 1a).

Lital handed the how to Claude on 29 Nov; A is Claude's pick.

## 7. Who uses it and what they see

### Roles

| Role | Can |
|---|---|
| admin | Turn the tab on or off per client. Everything staff can do, for every client |
| moburst_user | For clients they can write to (`can_write_client`): add and archive people, start reads, edit topics and cadence, draft, edit, regenerate, send for approval, schedule approved pieces |
| client user | For their own company (`is_client_member`), when the switch is on: add and archive people, refresh a person's read (at most once in 7 days), edit topics and cadence, add and remove proof URLs, draft, edit, New copy, New image, send for approval. When the user is a person in the tab (linked, section 8.1): also connect their LinkedIn, approve pieces, post |

A client paying for Socialytics uses the tab as a product, so a client user adding a person starts that person's read like any other paid action in the app (designs, videos). Lital's spend yes in section 13 covers turning reading on at all and is given once, before the first read runs anywhere. (Claude's call.)

Client users see the tab only when their client has it turned on. When it is off, the section is not in their sidebar at all (no note). Staff always see it, so they can set people up before turning it on. (Claude's call.)

### Where it sits

A new sidebar section, "Thought leadership", after Calendar. Like the other sections it opens with a client picker (staff) or goes straight to the user's company (client user). Route: `/clients/:id/thought-leadership`, person page `/clients/:id/thought-leadership/:personId`. (Claude's call, following `AppSidebar.tsx` and `navigationSection.ts`.)

### Screens (text sketches)

People list:

```
Thought leadership · Acme
┌───────────────────────────────────────────────────────────┐
│ Dana Levi · CEO          Ready     4 pieces this month  → │
│ Omer Katz · CTO          Reading posts                  → │
│ + Add a person (LinkedIn profile URL)                     │
└───────────────────────────────────────────────────────────┘
```

Person page, tabs: Plan, Drafts, Published, Voice and topics, LinkedIn.

```
Dana Levi · CEO, Acme                    LinkedIn: connected until 27 Jan
[Plan] [Drafts] [Published] [Voice and topics] [LinkedIn]

Week of 7 Dec
  Post · Tue   Why we stopped A/B testing onboarding    Draft      →
  Post · Thu   What 40k support tickets taught us       Idea       →
Week of 14 Dec
  Article      The case against vanity retention metrics  Waiting for Dana →
```

Piece editor:

```
┌ LinkedIn preview ────────────────┐  Angle: retention is a pricing problem
│ Dana Levi · CEO at Acme          │  Proof: "Acme cut churn 18% in 2026"
│ <hook line>                      │         acme.com/case-studies/... ↗
│ <body>                           │  Topic: product-led growth
│ [generated image]                │
└──────────────────────────────────┘  [Edit] [New copy] [New image]
                                      [Send to Dana] / [Approve]
                                      [Post now] [Schedule ▾]
```

For an article the editor shows the title, headings, body and cover image, with [Copy article] and [Open LinkedIn's editor], then a field to paste the article's link once it is live. With the link, [Share on my feed] posts a short feed post linking to it.

The "Voice and topics" tab shows what was learned in plain words (how Dana opens, length, structure, what performs), the topics with a pin or drop control each, the cadence, and the look of her images. People can correct any of it; corrections feed the next drafts.

## 8. How it works

### 8.1 Adding a person

Staff or a client user enters the person's LinkedIn profile URL (`linkedin.com/in/<slug>`), and optionally their role, and which Socialytics account is this person (to link them; it can be set later). A person always belongs to one client: an executive to their company, anyone else to the client they are written for. Moburst's own people go under Moburst's own client. (Claude's call: costs and access then follow the existing client rules, and no cost is unattributed.)

**Linking an account.** Socialytics cannot create accounts: a user exists once the gOS or Hub portal grants them Socialytics and they sign in (`_shared/auth/session.ts`). So the link picker lists the users who have signed in and can access this client: the company's client users, and staff (for Moburst's own people under Moburst's client). Getting an executive a portal account is the account team's usual step outside Socialytics. Until someone is linked, the person cannot approve or connect in the app, and staff copy the text and post it as agreed with the person. The "linked person" check accepts any linked user, client or staff. (Claude's call.)

### 8.2 Reading (Apify, paid)

One job per person, run by the existing `run-scheduled-jobs` worker and handed to the new function, as `social_read` is today (`runElsewhere`).

- Posts: `harvestapi/linkedin-profile-posts`, the last 12 months, at most 100 posts, original posts only (reposts dropped). Stored per post: date, link, text, format, image URLs, reactions, comments, reposts. (Claude's call on the window and cap.)
- Profile: the person's name and headline come with the posts' author block. Their about text and roles need a profile read. The builder picks a no-login profile actor, prices it, and lists it; until then, the person's role and expertise are typed in when adding them. (Builder's call, priced before use.)
- Each actor is added to `APIFY_ACTORS` as `owned`. Every run goes through `paid.fetch` with `costCtx({ clientId, feature: "tl.read", actor, executionId: job.id })`, so the cost webhook records it.
- Confirmation: the person was entered by a human, so the profile is treated as confirmed (as `social-read` does for a handle a person enters).
- A failed read is retried and recorded as failed. It never becomes "no posts".
- A person with fewer than 5 posts of 20 characters or more (`COPY_MIN_POSTS`) gets a voice from their profile and their company's voice instead, and the Voice tab says the voice firms up as they post. (Claude's call.)

### 8.3 Learning

From the stored posts and profile, three things, each one Claude call (model `claude-opus-5-5`, as `COPY_MODEL`), all via `_shared/anthropic.ts` with the person's client as `clientId`:

1. **Voice** (`tl.voice`): reuses `voiceSample`, `voiceProfilePrompt` and `parseVoiceProfile` / `parseOverallVoice` from `_shared/voice/voice.ts` with the person's posts as one platform ("linkedin"). Stored on the person, never on `clients.social_voice`.
2. **Performance** (no model call): each post's engagement is reactions + 2 × comments + 3 × reposts, compared with the person's median. The top and bottom fifth by format, length band, opening type and topic become "what performs for Dana". (Claude's call on the weights.)
3. **Topics** (`tl.topics`): 4 to 8 thought leadership topics from their profile, their best-performing posts and the company's content pillars (`clients.content_pillars`). People can pin, drop or add topics. What people in their field are discussing now comes from the trends LinkedIn search Socialytics already runs (`harvestapi/linkedin-post-search`), read from what Trends stored, with no extra run. (Builder's call on the join.)

**Look of their images:** from up to 8 of the person's own post images, one Claude call (`tl.look`) describes the style (photo or graphic, colours, type, layout, people). Those images are the design references for this person. A person with no images falls back to their company's design references (`harvested_design_references`).

### 8.4 Proof library (the company's real material)

Per client, a list of proof items: title, source URL, date, and the facts it supports, each quoted from the source. Sources:

- The client's site pages that look like case studies, results, press or blog posts, found with Firecrawl (`_shared/net/firecrawl.ts` has `searchWeb` and `scrapeMarkdown`: search the client's domain, then scrape the chosen pages), feature `tl.proof`. A person can add any public URL by hand (a press article, a talk, a report).

Proof is only material a reader can open: public pages with a URL. The client's brief, brand book, strategy document and client notes inform topics and angles, as client notes already inform calendar copy, but are never cited as proof or quoted, because client notes are staff-only (`20261109100000_client_notes.sql`) and none of them has a link a client user can open. (Claude's call.)

Each item is read once and refreshed when someone asks. Staff and client users can remove an item. A piece may only state a figure or result that is quoted in its proof item. (Claude's call on the sources; Lital suggested case studies and website material.)

### 8.5 Planning

A rolling plan four weeks ahead, extended once a week by a scheduled job, like the calendar. Default cadence: 2 posts a week and 1 article a month, set per person. (Claude's call.)

The weekly plan and the drafting 10 days out run on their own, and spend, only for people who are `ready`, not archived, with "Auto-draft" on (per person, on by default), in clients whose switch is on. During staff set-up (switch off) nothing runs on its own; staff start reads and drafts by hand. The dry run before Lital's yes estimates both the first read and the monthly cost per person at the default cadence. (Claude's call.)

The plan call (`tl.plan`) gets: the voice, what performs, the topics (pinned first), trends in the field, the proof library, and every angle the person already used (their own posts and earlier pieces). Each planned piece has: kind, date, topic, angle (one sentence), the proof item it rests on, and why now.

### 8.6 Drafting

Each planned piece is drafted when it is 10 days out, or at once when someone opens it (`tl.draft` for posts, `tl.article` for articles). The draft prompt carries the voice block (`voicePromptBlock`), the person's best posts as examples, the angle and the proof item. A post: hook, body, 0 to 3 hashtags in the person's habit. An article: title, standfirst, headings, body.

**Originality check** before a draft is shown:

1. Text overlap: word 5-gram overlap against the person's posts and earlier pieces; above a threshold the draft is rewritten once. (Builder's call on the threshold, tested.)
2. One Claude check (`tl.check`): does the piece add a point of view the person has not posted, does every figure appear in its proof item, does it read like the person. A draft that fails is rewritten once, then shown with the failed point marked for the editor.

### 8.7 Images

Every piece gets one image, an article a cover image, in the person's own look (Lital: the tab learns "the design language of their posts"), falling back to the company's look when the person has no images.

Socialytics' existing pipeline makes it: `generate-post-image`, the pipeline that takes design references without a logo or calendar post (`design-request` needs both). Today it cannot follow a person's look, so it gets one small opt-in change, and the calendar's calls are untouched:

- **What it does today** (checked in code): with `client_id` set, `resolveBrandContext` (`_shared/design-prompts/resolveBrand.ts`) uses the client's own design references and synthesis and ignores what the caller sends; references must be paths in the `design-references` bucket; it requires staff, and a call with the operational secret must name a user to act for; Higgsfield returns a media job only for creative plans, and a single image comes back inline.
- **The change:** an optional `person_look` field (`summary` plus `reference_paths`). When present, it replaces the client's references and synthesis for that call; when absent, nothing changes. A test pins that a call without it behaves exactly as before.
- **Images:** the person's chosen post images are copied once into `design-references/people/<personId>/`.
- **Who it acts for:** the user who pressed the button; for scheduled drafts, the user who added the person (`tl_people.created_by`), through the existing operational-secret path.

Cost is recorded there as `post.image`, under the person's client. "New image" makes another; the person can also upload their own. (Claude's call.)

### 8.8 Editing and learning from edits

Every edit, "New copy" with a note, pin or drop feeds the person's preferences, the way `brand_voice_learnings` works for clients, stored on the person. (Builder's call on reuse of `learnFromSignal` with a person key.)

## 9. Approval and posting

### Approval

A piece drafted or last edited by anyone other than the person needs the person's approval before it can go out. The person approves in Socialytics, signed in as the linked client user. Until a person is linked, nothing can be posted for them; staff copy the text and post it however they agreed with the person. When the person drafts for themselves, approving and posting is one step. (Claude's pick, pending Lital: section 13, question 1.)

Waiting pieces show as a count on the person's page and in the sidebar for the person. No email in release 2: the app has no email sender today. (Claude's call.)

### Connecting LinkedIn (release 2)

- A Socialytics LinkedIn developer app with the "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" products. Scopes: `openid profile w_member_social`. The old LinkedAI app asked for the same scopes plus `email`.
- Only the person can connect, signed in as the linked user. The callback goes to the edge function and returns the browser only to socialytics.moburst.ai, socialytics.moburst.com or moburst-socialytics-ai.lovable.app. The state is single use, tied to the person and user, valid 10 minutes.
- The page shows "Connected as <LinkedIn name>". If that name does not match the person's name, the person confirms it is them before it is saved.
- The token goes into Vault, as the 3 Nov design planned. No function ever returns it. Logs and stored reasons strip it.
- A daily job checks each connection. From 7 days before the 60 days end, the person sees "Reconnect LinkedIn by <date>" on their page. A piece scheduled after the end waits and shows "Reconnect to post" to the person. Staff see the same on the person's page.

### Posting

- Post now or at a time. A scheduled piece is a `tl_publish` job at that time, run by the worker and handed to the new function.
- Posts API, author `urn:li:person:<id>`, `Linkedin-Version` pinned (the 3 Nov design pins 202610; the builder picks the current one), image uploaded through the Images API first.
- **Never twice:** each piece has one publish record with a unique key. A piece already published or in flight is never sent again. If LinkedIn's answer is lost (timeout), the piece becomes "Check on LinkedIn" and is not retried automatically, because we cannot read the person's posts back with the open permission. The person opens LinkedIn and marks it posted or not posted. (Claude's call.)
- Throttling and outages (429, 500, 503) are retried after 1, 2, 5 and 10 minutes for up to 2 hours. A refusal (422) shows the reason in plain words.
- Published: the piece stores the post id and link (`https://www.linkedin.com/feed/update/<urn>/`) and moves to Published.
- Articles: [Copy article] and [Open LinkedIn's editor], then the person pastes the live link. [Share on my feed] posts an article-type post with title, description and the cover image as thumbnail.

## 10. Data (one migration per release)

Release 1:

- `clients.thought_leadership_enabled boolean not null default false`.
- `tl_people`: id, client_id, full_name, linkedin_url, linkedin_slug, headline, about, role, expertise, user_id (the linked client user, nullable), status (`new`, `reading`, `ready`, `read_failed`, `archived`), voice jsonb, look jsonb, performance jsonb, topics jsonb, cadence jsonb, preferences jsonb, last_read_at, created_by, created_at, archived_at. Unique (client_id, linkedin_slug).
- `tl_person_posts`: person_id, key (the post URN), published_at, url, text, format, image_urls, reactions, comments, reposts, read_at, first_read_at. Unique (person_id, key).
- `tl_reads`: one row per read: person_id, kind, status, reason, usd, started_at, finished_at.
- `tl_proof`: client_id, kind (`site_page`, `case_study`, `manual_url`, `brief`, `brand_book`, `strategy`, `note`), title, url, published_on, facts jsonb (each fact with its quote), read_at, removed_at.
- `tl_pieces`: id, person_id, client_id, kind (`post`, `article`), status (`idea`, `drafting`, `draft`, `waiting_approval`, `approved`, `scheduled`, `publishing`, `published`, `check_on_linkedin`, `failed`, `discarded`), planned_for, topic, angle, why_now, proof_id, title, hook, body, sections jsonb (article), hashtags, image_url, image_job_id, check jsonb, drafted_by, edited_by, approved_by, approved_at, scheduled_at, published_at, linkedin_post_id, published_url, created_at, updated_at.
- `tl_piece_versions`: piece_id, body snapshot, by, at, reason (for undo and learning).
- Job kinds `tl_read`, `tl_plan`, `tl_draft` in the scheduled-jobs constraint and `types.ts`.

Release 2: `tl_connections` (person_id, linkedin_member_id, linkedin_name, scopes, vault secret id, connected_by, connected_at, expires_at, status), `tl_publish_log` (piece_id unique, started_at, outcome, http status, reason), job kinds `tl_publish`, `tl_connection_check`.

These stay apart from the 3 Nov design's `social_connections`. A person's connection is a member token from a "Share on LinkedIn" app; a Company Page connection is an organization token from a Community Management API app. LinkedIn's Community Management API is believed to require an app with no other products (to be checked against LinkedIn's docs when release 3 applies for it). If so, the two can never share an app, and release 3's impressions would need its own app and a second connect by each person. (Claude's call.)

Security:

- RLS on every table. Select: `can_access_client(client_id)` and, for client users, the client's switch is on. All writes go through the function (as `post_iterations` writes are staff-only today), which checks access with `requireMember` plus the rules in section 7.
- The restrictive "OAuth sessions cannot" policies and the demo-row policies, as on the other client-keyed tables.
- Tokens: Vault only; authenticated users cannot read Vault or the secret id.

## 11. Code layout and limits

- New function `supabase/functions/thought-leadership/`: the person, proof, plan, draft, piece and publish actions, and the job modes. Readers and prompts as small files with tests. Release 2 adds the LinkedIn sign-in and callback in the same function or a sibling `linkedin-connect`.
- `_shared` gets nothing beyond a few lines (the job kinds). `_shared` is 3.71 MB and the upload limit is 4,000,000 bytes per function (`packaging.test.ts`); `run-scheduled-jobs` has about 100 KB left.
- `run-scheduled-jobs` gains `runElsewhere("thought-leadership", job)` for the new kinds.
- Frontend: `src/pages/ThoughtLeadership*.tsx`, components under `src/components/thought-leadership/`, a hook per data area, the sidebar entry and route in `AppSidebar.tsx`, `App.tsx`, `navigationSection.ts`.
- New secrets in release 2: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`. Neither is a paid provider key, so both go in `NOT_PAID_SECRETS` with the reason.
- `thought-leadership` (and `linkedin-connect`) go in `INTERNAL_ONLY` (`supabase/functions/api/internal-only.ts`) with the reason "new feature; public actions come later", so `actions-coverage.test.ts` passes. No route or schema change, so no `npm run api:gen`.

## 12. Releases

Each release goes out on the normal path (PR, squash-merge, Lovable sync, Lovable agent applies migrations and deploys the named functions by commit, publish the site, check the live bundle on all three addresses) with a short report to Lital.

1. **Drafting.** The switch per client, people, reading (after Lital's yes on the spend, with a dry-run estimate first), voice, look, performance, topics, proof library, the plan, drafts with images, the originality check, editing, approval inside the app, copy out, mark as posted with a link. Nothing posts to LinkedIn.
2. **Connecting and posting.** The LinkedIn developer app (Lital, section 13), connect, post now, schedule, never twice, the daily connection check, articles' feed share.
3. **Learning from results.** A weekly re-read of each active person's latest posts (small Apify runs, after Lital's yes on the ongoing spend), matching published pieces by link, recording their reactions, comments and reposts at 7 days, and feeding what worked into the next plan. Optionally, with Lital's go-ahead, apply for the Community Management API for impressions on the posts this tab published. Public API read routes and a Claude connector tool can come here.

## 13. Decisions for Lital

1. **Approval mode** (section 9). Claude's pick: the person approves every piece someone else drafted. Alternatives: the person ticks "Moburst may post approved pieces for me" once at connect time, or both, chosen per person.
1a. **Who sees a person's drafts.** As written (section 10), every client user of the company and every staff member with access sees every person's pieces, drafts included, as with the rest of Socialytics. The narrower option: a person's pieces are visible only to staff with access, the linked person, and client users the person or staff add to that person. The narrower option adds a per-person access list to the tables, the RLS and the tests.
2. **Spend on reading.** First read per person: up to 100 posts at USD 1.50 to 2 per 1,000 (about USD 0.15 to 0.20), plus a profile read once its actor is priced, plus the Claude calls for voice, look, topics and plan: [estimate from the dry run]. Nothing runs before her yes on the dry-run figure.
3. **The LinkedIn developer app** (release 2). It has to belong to a LinkedIn Page Moburst controls. Either a new "Socialytics" app, or the old LinkedAI app with Socialytics' callback addresses added. Someone with access gives the client id and secret.
4. **Legal read** on LinkedIn API terms 3.1(3) and 3.1(26) before staff schedule posts for executives (release 2).

## 14. Tests

Unit tests (Vitest), written before the code:

- Reader mapping from a recorded actor payload (reposts dropped, failed read never "no posts").
- Performance scoring and banding.
- Plan and draft prompt building (voice block, used angles, proof facts present).
- Originality: 5-gram overlap, the rewrite path, the check's verdict parsing.
- Access: each action for admin, moburst_user without write, client member, linked person, other client's member, OAuth token, switch off.
- Publish: never twice (concurrent calls, lost answer), retries, refusals, token stripped from logs and replies.
- Connection: state single use and expiring, callback return addresses, token never in a response.
- The cost guardrails: actors listed, features labelled, no provider URL outside `_shared/paid`, new secrets classified.
- Migration test: RLS on, OAuth and demo policies present, Vault not readable.
- `packaging.test.ts` passes for every function.

Run with one worker at low priority: `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true`.

## 15. Left to the builder

- The profile actor (priced and listed before use).
- The overlap threshold and the exact field join with stored trends.
- Whether release 2's sign-in lives in `thought-leadership` or a sibling function.
- The current `Linkedin-Version` value.
- Reusing `learnFromSignal` with a person key, or a small person version.

## Sources

- LinkedIn: Share on LinkedIn, Posts API, Community Management overview, Post statistics, Getting access, Authorization code flow, Programmatic refresh tokens (learn.microsoft.com, read 29 Nov 2026); API Terms of Use (linkedin.com/legal/l/api-terms-of-use, revised 13 Dec 2022).
- Apify store: harvestapi/linkedin-profile-posts (read 29 Nov 2026).
- LinkedAI: linkedai-new.moburst.com bundle (read 29 Nov 2026); the old hub's `backend/routes/linkedai.js`.
- Socialytics: `_shared/voice/voice.ts`, `generate-post-image/index.ts`, `social-read/`, `_shared/paid/config.ts`, `run-scheduled-jobs/index.ts`, `_shared/auth/requireMember.ts`, `docs/superpowers/specs/2026-11-03-direct-posting-design.md`.
