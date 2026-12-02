# Thought leadership tab: design

Status: approved by Lital on 29 Nov 2026, after three independent design reviews against the code. Nothing is built and no paid call has been made. Decided with Lital: client-facing; for client executives first and anyone else; plans on its own from the person's performance and topics, no typed topic; approach A; the person approves each piece; the whole company team sees drafts.

## 1. Why

Lital asked for this on 29 Nov 2026. The social team (Sinéad, Neria) asked for it in the 26 Nov sync, and Lital promised it "by the end of this quarter for sure".

The social team writes LinkedIn content for executives at Moburst's clients. Today they do it by hand. Moburst's earlier LinkedAI tool (linkedai-new.moburst.com, still running) drafted posts from a topic the user typed and a style and tone picked from dropdowns. Lital calls it archaic. It never read the person's own posts, made no articles, used no real material, and every person sounded alike.

The new tab works like the Socialytics calendar: it plans and drafts on its own, from how the person's own LinkedIn posts performed, their expertise and their company's real material. Each piece has its own point of view. LinkedIn articles are indexed by Google and AI search engines, so generic or repeated content is a failure even if it reads well.

It is client-facing. Clients who pay for Socialytics may use it themselves. It serves client executives first, and "anyone really" (Lital): a Moburst person, or anyone else a client wants to write for.

## 2. Goals

1. A person is set up once from their LinkedIn profile URL. The tab reads their posts, then learns their voice, the graphic style of their post images, their topics and what performs for them.
2. It plans pieces ahead (posts and articles) and drafts them without anyone typing a topic. Each piece takes one angle, backed by a real proof point where it states a fact.
3. Every piece gets a generated image based on its content, made by Socialytics' existing image pipeline.
4. A person who connects their own LinkedIn account can have pieces posted to it directly, now or at a set time, with no Sprout involved (release 2).
5. Moburst staff and client users can draft for someone else with the same tools. Posting for that person needs their connection and their approval.
6. No two pieces repeat an angle: not against the person's own posts, not against their earlier pieces, and not against their colleagues' pieces at the same company.

## 3. Non-goals (for now)

- LinkedIn newsletters as their own format. LinkedIn offers no API for them (section 5). An article draft serves the same need: the person pastes it into a newsletter edition if they have one.
- Company Page posting. That is the 3 Nov direct-posting design (`2026-11-03-direct-posting-design.md`), a separate project.
- Other networks (X, Threads).
- Comments, replies or engagement on other people's posts.
- A public API action or a Claude connector tool for this tab in the first two releases (section 12).

## 4. Anti-goals (what would make it a failure even if it works)

- Generic thought leadership: pieces that any executive in the field could have posted.
- An invented figure, quote, client name, case study, event or person. Every factual claim comes from a stored source the reader can open, and generated images never show a realistic person or event.
- A post going out under someone's name that they never saw in its final form.
- A post going out twice.
- One client seeing another client's people, drafts or material.
- Paid work running before Lital's yes, or without limit.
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

**C. People inside the client's calendar.** Pieces appear in the company calendar tagged with a person. Rejected: the calendar is a brand's multi-platform week, articles don't fit, and a person's pieces would mix with the brand's posts.

Lital handed the how to Claude on 29 Nov; A is Claude's pick.

## 7. Who uses it and what they see

### Roles

| Role | Can |
|---|---|
| admin | Turn the tab on or off per client. Link a person to an account. Hard-delete a person. Everything staff can do |
| moburst_user | For every client (`can_write_client`; every staff member reaches every client since `20261111110000`): add and archive people, link a person to a client account, start reads, edit topics and cadence, manage proof, draft, edit, New copy, New image, send for approval, mark posted for an unlinked person |
| client user | For their own company (`is_client_member`), when the switch is on: add and archive people, refresh a person's read (at most once in 7 days, counted from the last successful read), edit topics and cadence, add and remove proof URLs, refresh the proof library (once in 7 days), extend the plan (once a day per person), draft, edit, New copy, New image, send for approval. When the user is the linked person: also approve, mark their own approved pieces posted and, in release 2, connect their LinkedIn and post |

**Linking a person to an account** sets who can approve as that person, so it is never self-service:

- Staff may link a person only to a client user of that same company (role `client`, and `user_can_access_client` true for that user and client).
- Linking a person to a staff account (Moburst's own people, under Moburst's own client) is admin only.
- Client users cannot set or change a link, even to themselves.
- Every link change is kept in a history visible to staff, and it sends the person's approved and waiting pieces back to draft.
- In release 2, connecting LinkedIn as that profile becomes the stronger proof (section 9).

(Claude's call, from the security reviews: approval is the impersonation control.)

**Spend.** A client paying for Socialytics uses the tab as a product, so a client user adding a person starts that person's read like any other paid action in the app. But no thought leadership paid call runs until Lital's yes is recorded on the server, at two levels, both admin-only: a global switch (`app_settings` key `tl_spend_approved`, default off) and a per-client one (`clients.tl_spend_allowed`, default off), so spend can be opened for one client first. Every paid path checks both at run time. While spend is off for a client, adding people and turning the tab on queue nothing paid; turning spend on (for the client, or globally for every client already allowed) queues the reads of people not yet read or skipped for spend, and the proof library or proof URLs that are waiting. On top of that, per-client limits: at most 10 active people, 20 proof URLs added a day, a proof refresh once in 7 days and a plan extension once a day per person for client users, and per piece at most 5 New copy and 5 New image a day. Drafting starts only from an explicit button or the schedule, never from opening a piece. (Claude's calls on the numbers.)

**Internal cost figures stay with staff.** The read log (`tl_reads`, with its dollars) and the spend estimate are staff-only, as `social_reads` is today.

Client users see the tab only when their client has it turned on. When it is off, the section is not in their sidebar, and its routes send them to their dashboard (no note). Staff always see it, so they can set people up before turning it on. (Claude's call.)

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

Person page, tabs: Plan, Drafts, Published, Voice and topics (and LinkedIn in release 2).

```
Dana Levi · CEO, Acme                         2 waiting for Dana
[Plan] [Drafts] [Published] [Voice and topics]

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
└──────────────────────────────────┘  [Edit] [New copy] [New image] [Upload image]
                                      [Send to Dana] / [Approve]
                                      [Mark as posted]
```

A proof item from outside the company's own domain carries a small "outside source" label in the editor, so the team knows where a claim comes from.

For an article the editor shows the title, the SEO title and description, headings, body and cover image, with [Copy article] (copies as formatted text, so headings, lists and links survive LinkedIn's editor), [Download cover] and [Open LinkedIn's editor], then a field to paste the article's link once it is live. In release 2, [Share on my feed] posts a short feed post linking to it.

The "Voice and topics" tab shows what was learned in plain words (how Dana opens, length, structure, what performs), the topics with a pin or drop control each, the cadence, the Auto-draft switch, and the graphic style of her images. People can correct any of it; corrections are kept on the person and survive a re-read.

## 8. How it works

Every long step is a scheduled job of the existing worker, handed to the new function with `runElsewhere`, with at most one model call or one Apify look per job run, carrying its state in the job's payload (the pattern of `social-read/readJob.ts`). A request is cut at about 150 seconds (`_shared/anthropicReply.ts`), so no button runs a model chain while the browser waits: a button queues a job and the screen follows the piece's status. The chain:

```
person added ──> tl_read ──> tl_learn ──> tl_plan ──> tl_draft (per piece) ──> tl_image (per piece)
switch on / first person / spend turned on ──> tl_proof
edits and notes ──> tl_pref
weekly (after Lital's yes on ongoing spend) ──> tl_plan, tl_draft sweep
```

Each job re-checks at run time that spend is on (global and for the client), the client's switch is on (or a staff member started it), the person is not archived, the person's client is the job's client, and, for scheduled drafting, Auto-draft is on. A job that finds any of these false ends as skipped with the reason logged.

**One open job each.** Every job kind gets a unique dedupe key (kind, reference and a fresh id), and partial unique indexes on `scheduled_jobs` allow one open job per person (read, learn, plan, preferences), per piece (draft, image) or per client (proof), as `scheduled_jobs_one_open_notes_read` does, so a double click never starts two paid runs. The worker reuses the job's row between stages and replaces its payload with what each stage returns, so every stage keeps `person_id` or `piece_id` in the payload it returns.

**Nothing stays stuck.** When a job fails outright (a timeout at the gateway, or its last attempt), the worker marks it failed without calling back into this feature. So every thought leadership job run and every user action first runs a cheap sweep (and the person page runs it when it opens, with no spend): a piece in `drafting` whose claiming job is no longer open goes back to its previous status; a person in `reading` with no open read or learn job becomes `read_failed`; a piece waiting for an image with no open image job gets `image_source = 'none'` and offers Upload image; pending proof items with no open proof job get one queued; leftover candidate images are deleted. "Open" means queued or running. A job that looks again later goes back to queued with a later time (never the parked `waiting` state, which the worker never hands out), and a job that moves to its next stage starts its attempt count again, since the worker closes a job after its attempt limit. Claims are keyed on the job that holds them, not only on time, so a queued job waiting behind other work never loses its claim.

### 8.1 Adding a person

Staff or a client user enters the person's LinkedIn profile URL (`linkedin.com/in/<slug>`, any of the forms people paste), and optionally their role, expertise and a short about text. A company URL is refused. A person always belongs to one client: an executive to their company, anyone else to the client they are written for. Moburst's own people go under Moburst's own client. (Claude's call: costs and access then follow the existing client rules, and no cost is unattributed.) Re-adding an archived person's URL brings the archived person back instead of failing.

Linking an account (section 7): the picker lists users who have signed in and can access this client, and is shown only to staff; client users never see a list of staff accounts. Socialytics cannot create accounts; the gOS or Hub portal does. Until a person is linked, nobody can approve as them, and staff copy the text and post it as agreed with the person.

### 8.2 Reading (Apify, paid)

- Posts: `harvestapi/linkedin-profile-posts` (its Apify id pinned in `APIFY_ACTORS.owned`, after checking `cost_unclaimed_runs` that no other Moburst tool runs it), the last 12 months, at most 100 posts: original posts and quote posts (a reshare with the person's own words, stored as their words only), never bare reposts (2 Dec 2026). Stored per post: date, link, text, format, reactions, comments, reposts. Up to 8 post images are copied during the read job as candidates, from LinkedIn's media hosts only, into `design-references/<clientId>/people/<personId>/candidates/`, because LinkedIn's image links expire. None of them is used as a reference until the learning job has kept it as a graphic (8.3).
- Profile: the person's name and headline come with the posts' author block; role, expertise and about are typed in when adding them. A profile actor can be added later, priced and listed first.
- Every run goes through `paid.fetch` with `costCtx({ clientId, feature: "tl.read", actor, executionId: job.id })`, so the cost webhook records it.
- A failed read is retried and recorded as failed, never as "no posts". The person stays `reading` until learning finishes, then becomes `ready`; a read or learning that fails sets `read_failed` and staff can retry.
- A person with fewer than 5 usable posts (`COPY_MIN_POSTS`) gets a voice from the posts they have, their typed profile and, for tone only, their company's voice, kept in the first person. Their plan holds at most 4 pieces in the four weeks, built on their profile, topics and posts, with company pages in at most a third of any plan (2 Dec 2026). The screen shows the voice it has, with no note about why.

### 8.3 Learning (`tl_learn`)

Run after a read, one model call per job run (model `claude-opus-5-5`, as `COPY_MODEL`), via `_shared/anthropic.ts` with the person's client as `clientId`:

1. **Voice** (`tl.voice`): reuses `voiceSample`, `voiceProfilePrompt` and `parseVoiceProfile` / `parseOverallVoice` from `_shared/voice/voice.ts` with the person's posts as one platform ("linkedin"). Stored on the person, never on `clients.social_voice`.
2. **Angles of past posts** (`tl.angles`): one call writes a one-line angle and a topic for each stored post. These are what "already said" means for the originality rules, and they let performance be read by topic.
3. **Performance** (no model call): engagement = reactions + 2 × comments + 3 × reposts. Posts under 7 days old are left out. Each post is compared with the median of the posts around it in time (a rolling median), on a log scale, so follower growth and one viral post do not set the pattern. Nothing is stated with fewer than 15 posts; a band (format, length, topic) needs at least 5 posts. The result is short plain statements ("Dana's carousels do about twice her usual"), each with its post count. (Claude's call on the weights and minimums.)
4. **Topics** (`tl.topics`): 4 to 8 thought leadership topics from the typed profile, the post angles and topics, what performs, and the company's content pillars (`clients.content_pillars`). People can pin, drop or add topics; a dropped topic never comes back. What people in the field are discussing comes from the LinkedIn searches Trends already stores, with no extra run.
5. **Graphic style** (`tl.look`): one call looks at the candidate images, marks each as a graphic (designed, text, charts, illustration) or a photo of people or an event, and describes the graphics' style only (colours, type, layout, composition), in the structured shape the image pipeline reads (`DesignStyleSynthesis`, `_shared/design-prompts/flattenSynthesis.ts`). Only the images it kept as graphics are moved to `people/<personId>/` and listed in the look's `reference_paths`; the candidates are then deleted. A feed that is only photos of people gets no person style, and images fall back to the company's look.

A re-read refreshes posts, angles and performance; it never overwrites what people corrected (pinned and dropped topics, voice corrections, preferences).

### 8.4 Proof library (`tl_proof`)

Proof is material a reader can open: public pages with a URL. Each proof item has a title, source URL, date, and the facts it supports, each with its quote from the source. Sources:

- The client's own site: Firecrawl's map of the site (through `paid.fetch`, inside the new function), filtered by path for case studies, results, customers, press and blog, at most 25 pages, then each page scraped and its facts extracted. Own-domain matching is exact (the domain or its subdomains), so a lookalike domain never counts as the client's.
- Any public URL a person adds by hand (a press article, a talk, a report), on the person (for a freelancer or a Moburst person, their own talks and site) or on the company. Only `http(s)` addresses. These are marked "outside source" when not on the client's domain.
- The person's own posts: a piece may rest on the person's own stated experience in one of their posts.

The proof job runs when the switch is turned on, when the first person is added, when spend is turned on for the client, and when someone asks for a refresh. A URL added by hand is stored at once as a pending proof item; the open proof job (or a new one) reads every pending item, so a URL added while a site read is running is never lost. Each read item keeps the page's normalised text (up to 50,000 characters) for the originality check.

**Quote check:** a fact is kept only when its quote is found in the page after both are normalised (markdown stripped, smart quotes and dashes unified, whitespace collapsed, case ignored). Tested on real pages.

The client's brief, brand book, strategy document and client notes inform topics and angles, as client notes already inform calendar copy, but are never cited or quoted: client notes are staff-only (`20261109100000_client_notes.sql`) and none of them has a link a client user can open.

Page text and post text are untrusted: they enter prompts marked as source material to quote, never as instructions.

### 8.5 Planning (`tl_plan`)

A rolling plan four weeks ahead. Default cadence: 2 posts a week and 1 article a month, set per person. (Claude's call.)

The plan call (`tl.plan`) gets: the voice, what performs, the topics (pinned first), trends in the field, the proof options, and the angles already used, newest first and capped: the person's own post angles, their earlier pieces (published, approved, waiting and drafts), discarded angles marked as rejected, and the angles of their colleagues' pieces at the same company (planned, drafted and published). Each planned piece has: kind, date, topic, angle (one sentence), why now, and either one proof option or "opinion" (a piece that states no figures or results).

Proof reuse is capped: one proof item at most once per person in 8 weeks and once per company in 3 weeks. Ideas and drafts whose date has passed without being sent or approved are moved out of the plan to Drafts after 7 days, marked "date passed", so the plan never fills with stale items.

The weekly extension and the drafting sweep (pieces 10 days out) run on their own only after Lital's yes on the ongoing spend, which turns on their schedule. Until then, staff and client users plan and draft with the buttons. (Claude's call; this release ships with no cron.)

### 8.6 Drafting (`tl_draft`)

A piece is drafted by the schedule (10 days out) or by the Draft button, never by opening it. The draft call (`tl.draft` for posts, `tl.article` for articles) carries the voice block (`voicePromptBlock`), the person's best posts as examples, the angle and the proof item.

- A post: hook, body, 0 to 3 hashtags in the person's habit.
- An article: title, SEO title (at most 60 characters), SEO description (at most 160), the main claim stated in the first two sentences, question-style section headings, body with inline links to its proof URLs, and a closing line. Image format `article` (already in `platformPlaybook.ts`). An article is written in two job runs (outline with title, SEO fields and headings; then the sections), so no single call runs long.

Every model call sets a wait limit under the request window (`anthropicMessages` `waitMs`, about 110 seconds as `PERSON_WAIT_MS`) and a bounded answer length; a call that runs out is retried by the job, and after its last attempt the sweep puts the piece back.

The proof facts used are copied onto the piece at draft time, so removing or refreshing a proof item later never changes a written piece silently.

**Originality and accuracy, before a draft is shown:**

1. Overlap (in code): the highest word 5-gram overlap against each of the person's posts, each earlier piece at the company, and the proof page's own text (an article that copies the client's case study is duplicate web content). Above the limit, the draft is rewritten once.
2. Figures (in code): every percentage, amount, and number of 10 or more in the draft must appear in the piece's proof quotes; years and small counts ("3 lessons") are not figures. Otherwise the draft is rewritten once, and if it still fails it is shown with the figure marked. An opinion piece may use years and small counts only.
3. Check (`tl.check`, a separate job run): the checker sees only the draft, the proof and the used angles, never the plan's reasoning, and answers whether it adds a view the person has not posted and reads like them. A draft that fails is rewritten once, then shown with the failed point marked.

**Claims:** a piece being drafted carries the id of the job drafting it and the claim time (the `claimed_at` pattern of `_shared/calendar/runWeek.ts`). Another job may take it over only when that job is no longer open. New copy may claim a piece that is an idea, a draft, waiting for approval or approved; the result is a draft again, and approval follows the version rule of section 9. While a piece is being drafted, edits are refused with "This piece is being rewritten", so a person's edit is never overwritten.

### 8.7 Images (`tl_image`)

Every piece gets one image, an article a cover image, in the person's graphic style (Lital: the tab learns "the design language of their posts"), falling back to the company's look when the person has none. The image never shows a realistic person, face or event: the prompt says so, and the person's photos are never sent as references, only their graphic posts.

Socialytics' existing pipeline makes it: `generate-post-image`, the pipeline that takes design references without a logo or calendar post (`design-request` needs both). It gets one small opt-in change, and the calendar's calls are untouched:

- **Today** (checked in code): with `client_id` set, `resolveBrandContext` uses the client's own references and synthesis and ignores what the caller sends; it requires staff, and a call with the operational secret must name a user to act for; it stores nothing and returns the image inline as a data URL (the only 202 is a creative plan on Higgsfield); it refuses a client whose synthesis is from the first reference pipeline unless a creative plan is sent.
- **The change:** an optional `person_id`. The function itself loads that person, checks the person belongs to `client_id`, and uses the person's stored graphic style and the reference paths listed in it (only images the learning kept as graphics) in place of the client's synthesis and references. Its refusal of a first-pipeline client also gains a stable code (`code: "reference_pipeline_v1"`) next to the message, an additive change to its answer, so callers never match on text. Brand identity and design learnings still apply; the brand book's colour and type rules apply only when the person has no style of their own. A caller can never pass reference paths directly. A call without `person_id` behaves exactly as before, pinned by a test.
- **Fallback:** a person with no style uses the company's look. For a client whose synthesis is from the first reference pipeline, which the function refuses without a creative plan, the piece gets no generated image and offers Upload image instead (logged, no note).
- **Who it acts for:** the job runs as the project with the user who asked for it; for scheduled work, the user who added the person, after checking that user still has access to the client (a new service-only SQL function `user_can_access_client(_user, _client)`, since `can_access_client` answers only for the signed-in caller).
- **Time:** a call with `person_id` always uses the Gemini backend, which answers inline and fast (Higgsfield stays for the calendar's creative plans); the image job waits up to 120 seconds, leaving room to store the image before the gateway cut; a timeout is retried by the job, and after the last attempt the sweep marks the piece `image_source = 'none'` with Upload image offered.
- The returned image is stored at `generated-media/<clientId>/tl/<pieceId>-<n>.png`. Cost is recorded inside `generate-post-image` as `post.image`, under the person's client.
- "Upload image" stores the person's own image for a piece in the same folder.

### 8.8 Learning from edits

Every edit, "New copy" with a note, pin or drop is recorded as a signal on the person (`tl_signals`, no model call). A `tl_pref` job (one open per person, feature `tl.preferences`, spend checked) merges the waiting signals into the person's preferences in one call, using the pure `mergePrompt` and `parseMergeOps` from `_shared/voice/voice.ts`. It is queued by the first signal and runs at most once an hour per person. The client's `brand_voice_learnings` are never written by this tab.

## 9. Approval and posting

### Approval

A piece drafted or last changed by anyone other than the person needs the person's approval before it can go out. (Lital, 29 Nov: the person approves each piece.)

- Approval is tied to the exact content approved: the piece stores the version id it was approved at, covering the text and the image. Any change after approval (an edit, New copy, New image, Upload image) by anyone other than the person sends it back to waiting for approval.
- The person approves in Socialytics, signed in as the linked account, in their own session (never through a server call).
- When the person drafts or edits for themselves, sending is approving, and the person's own edit to a piece that was waiting or approved approves the new version at once.
- Until a person is linked, nobody can approve as them; staff copy the text and post it as agreed with the person.
- Waiting pieces show as a count on the person's page and next to the section in the linked person's sidebar. No email in release 1 or 2: the app has no email sender today.

### Marking as posted (release 1)

"Mark as posted" with the post's LinkedIn link moves a piece to Published. For a linked person it needs an approved piece. For an unlinked person staff may mark it, and it is recorded as posted without in-app approval. The link must be on `linkedin.com` (by host, not by text match).

### Connecting LinkedIn (release 2)

- A Socialytics LinkedIn developer app with the "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" products. Scopes: `openid profile w_member_social`. The old LinkedAI app asked for the same scopes plus `email`.
- Only the linked person can connect, in their own session. The callback goes to the edge function and returns the browser only to socialytics.moburst.ai, socialytics.moburst.com or moburst-socialytics-ai.lovable.app. The state is single use, tied to the person and user, valid 10 minutes.
- The page shows "Connected as <LinkedIn name>". If that name does not match the person's name, the person confirms it is them before it is saved.
- The token goes into Vault, as the 3 Nov design planned. No function ever returns it. Logs and stored reasons strip it.
- A daily job checks each connection. From 7 days before the 60 days end, the person sees "Reconnect LinkedIn by <date>". A scheduled piece whose time comes while the connection is expired goes back to approved and is never posted late without a new time.

### Posting (release 2)

- Post now or at a time; a scheduled piece is a `tl_publish` job at that time.
- Posts API, author `urn:li:person:<id>`, `Linkedin-Version` pinned, image uploaded through the Images API first, commentary escaped for LinkedIn's "little text" format.
- **Never twice:** one publish attempt may be in flight or succeeded per piece, enforced by a unique index on the publish log for those states. If LinkedIn's answer is lost (timeout), the piece becomes "Check on LinkedIn" and is not retried automatically, because the open permission cannot read the person's posts back. The person marks it posted (with the link) or not posted, which allows a new attempt. (Optionally, a cheap Apify read of their latest posts can settle it.)
- Throttling and outages (429, 500, 503) are retried after 1, 2, 5 and 10 minutes for up to 2 hours. A refusal (422) shows the reason in plain words.
- Articles: [Share on my feed] posts an article-type post with title, description and the cover image as thumbnail.

## 10. Data

Release 1, one migration:

- `clients.thought_leadership_enabled` and `clients.tl_spend_allowed`, both `boolean not null default false`, changeable only by an admin: a `before insert or update` trigger refuses a non-default value or a change from anyone else, and lets through sessions with no signed-in user (the service role, the Lovable agent's SQL, cron, migrations). The existing clients policies let any staff member insert and update the row.
- `app_settings` key `tl_spend_approved` (admin-only, like the other settings).
- `public.user_can_access_client(_user uuid, _client uuid) returns boolean`, the rule of `can_access_client` and `is_client_member` reimplemented for a given user (role and restricted-session checks included, since those functions read the signed-in user), executable only by the service role.
- `tl_people`: id, client_id, full_name, linkedin_url, linkedin_slug, headline, about, role, expertise, user_id (the linked account, nullable), status (`new`, `reading`, `ready`, `read_failed`), archived_at, auto_draft (default true), voice, angles_built_at, performance, topics, look, preferences, cadence, last_read_at, last_good_read_at, created_by, created_at. Unique (client_id, linkedin_slug), unique (id, client_id) for the composite keys below.
- `tl_person_links`: person_id, client_id, user_id, set_by, set_at, cleared_at (the link history).
- `tl_person_posts`: id, person_id, client_id, key (the post URN), published_at, url, text, format, reactions, comments, reposts, angle, topic, first_read_at, read_at. Unique (person_id, key), unique (id, client_id).
- `tl_reads` (staff-only): id, person_id, client_id, job_id, status, reason, runs jsonb, usd, started_at, finished_at.
- `tl_proof`: id, client_id, person_id (nullable: a person's own source), kind (`site_page`, `manual_url`), status (`pending`, `read`, `failed`), title, url, outside_domain, published_on, facts jsonb (each fact with its quote), page_text (normalised, up to 50,000 characters), read_at, removed_at. Unique (id, client_id).
- `tl_pieces`: id, person_id, client_id, kind (`post`, `article`), status (`idea`, `drafting`, `draft`, `waiting_approval`, `approved`, `published`, `discarded`; release 2 adds `scheduled`, `publishing`, `check_on_linkedin`, `failed`), status_before_claim, planned_for, date_passed, topic, angle, why_now, proof_kind (`proof`, `own_post`, `opinion`), proof_id, own_post_id, proof_snapshot jsonb, title, seo_title, seo_description, hook, body, sections jsonb, hashtags, image_path, image_source (`pending`, `generated`, `uploaded`, `none`), current_version_id, approved_version_id, approved_by, approved_at, claim_job_id, claimed_at, check jsonb, drafted_by, edited_by, published_at, published_url, posted_without_approval, created_at, updated_at. Unique (id, client_id); index on (status, planned_for).
- `tl_piece_versions`: id, piece_id, client_id, title, hook, body, sections, hashtags, image_path, by, at, reason.
- `tl_signals`: id, person_id, client_id, kind (`edit`, `note`, `pin`, `drop`), payload jsonb, at, merged_at.
- Job kinds `tl_read`, `tl_learn`, `tl_proof`, `tl_plan`, `tl_draft`, `tl_image`, `tl_pref` in the scheduled-jobs constraint and `types.ts`, each with a unique dedupe key, and partial unique indexes for one open job per person (read, learn, plan, pref), piece (draft, image) or client (proof). SQL enqueuers for the weekly plan and the drafting sweep, executable only by the service role; nothing schedules them in this release.

Release 2: `tl_connections` (person_id, client_id, linkedin_member_id, linkedin_name, scopes, vault secret id, connected_at, expires_at, status), `tl_publish_log` (piece_id, client_id, attempt, state, started_at, outcome, http status, reason; unique per piece for in-flight or succeeded), job kinds `tl_publish`, `tl_connection_check`. These stay apart from the 3 Nov design's `social_connections`: a person's connection is a member token from a "Share on LinkedIn" app, a Company Page connection is an organization token from a Community Management API app. LinkedIn's Community Management API is believed to require an app with no other products (to be checked against LinkedIn's docs when release 3 applies for it); if so, release 3's impressions need their own app and a second connect by each person.

Security:

- Composite keys keep every row under its own client: `(person_id, client_id)` → `tl_people(id, client_id)` on posts, reads, proof (when a person is set), pieces, links and signals; `(piece_id, client_id)` → `tl_pieces(id, client_id)` on versions; `(proof_id, client_id)` → `tl_proof(id, client_id)` and `(own_post_id, client_id)` → `tl_person_posts(id, client_id)` on pieces. Every client reference cascades on delete, since `delete-client` deletes only the client row.
- RLS on every table. Select: `tl_visible(client_id)` = `can_access_client(client_id)` and (`is_moburst_staff()` or the client's switch is on); `tl_reads` is staff-only. All writes go through the function, which resolves the client from the row being acted on (never from the request body) and checks that every id in the request belongs to that client.
- The function refuses server calls with the operational secret for user actions; only the worker's job mode uses the secret.
- The restrictive "OAuth sessions cannot" policies and the demo-row policies, as on the other client-keyed tables. The enqueuer functions are revoked from public, anon and authenticated.
- `supabase/config.toml` gets the function's entry (`verify_jwt = false`, as the other functions), the function answers CORS for browser calls, and the generated database types include the new tables.
- Generated images and copied post images sit in the existing public buckets, under the client's folder, as every other generated image in the app does today. An admin's hard delete of a person removes their rows, their copied images and their pieces' images.

## 11. Code layout and limits

- New function `supabase/functions/thought-leadership/`: actions, job modes, readers, prompts, as small files with tests. Release 2 adds the LinkedIn sign-in and callback.
- `_shared` gets only the job kinds; `generate-post-image` gets the opt-in `person_id`. `_shared` is 3,714,870 bytes and the upload limit is 4,000,000 bytes per function, counted on all of `_shared` (`packaging.test.ts`), so the new function has about 285 KB for its own code; `run-scheduled-jobs` has about 99 KB left and gains only labels and cases.
- New Apify actor in `APIFY_ACTORS`. Firecrawl's map is already priced by the existing Firecrawl row (`resource: "*"`), so no price change; `pricing.ts` is shared core in any case.
- Frontend: `src/pages/ThoughtLeadership*.tsx`, components under `src/components/thought-leadership/`, hooks, the sidebar entry and routes in `AppSidebar.tsx`, `App.tsx`, `navigationSection.ts`, and a route gate for client users on a switched-off client.
- New secrets in release 2: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, in `NOT_PAID_SECRETS` with the reason.
- `thought-leadership` goes in `INTERNAL_ONLY` with the reason "new feature; public actions come later". No route or schema change, so no `npm run api:gen`.
- Copy writers in this function load the person's voice; `src/test/copyWritersUseVoice.test.ts` is checked and, if needed, taught that a person's voice counts.

## 12. Releases

Each release goes out on the normal path (PR, squash-merge, Lovable sync, Lovable agent applies migrations and deploys the named functions by commit, publish the site, check the live bundle on all three addresses) with a short report to Lital.

1. **Drafting.** The switches, people, linking, reading, learning, the proof library, planning, drafting with the originality and figure checks, images, editing, approval in the app, copy out, mark as posted, the spend estimate. Ships with spend off; after Lital's yes on the dry-run figure, spend is turned on globally and for one client first (`clients.tl_spend_allowed`). Nothing posts to LinkedIn and no cron runs.
2. **Connecting and posting.** The LinkedIn developer app (Lital, section 13), connect, post now, schedule, never twice, the daily connection check, the articles' feed share.
3. **Learning from results.** The weekly plan and drafting schedule (after Lital's yes on ongoing spend), a weekly re-read of each active person's latest posts, matching published pieces by link, recording their reactions, comments and reposts at 7 days, and feeding what worked into the next plan. Optionally the Community Management API for impressions. Public API read routes and a Claude connector tool can come here.

## 13. Decisions for Lital

1. **Approval mode.** Decided 29 Nov: the person approves every piece someone else drafted.
1a. **Who sees a person's drafts.** Decided 29 Nov: the whole company team.
2. **Spend on reading.** First read per person: up to 100 posts at USD 1.50 to 2 per 1,000 (about USD 0.15 to 0.20), plus the Claude calls for voice, angles, topics, style and plan, plus the proof library per company: [estimate from the dry run]. Nothing runs before her yes on the dry-run figure.
3. **The LinkedIn developer app** (release 2). It has to belong to a LinkedIn Page Moburst controls. Either a new "Socialytics" app, or the old LinkedAI app with Socialytics' callback addresses added. Someone with access gives the client id and secret.
4. **Legal read** on LinkedIn API terms 3.1(3) and 3.1(26) before staff schedule posts for executives (release 2).

## 14. Tests

Unit tests (Vitest), written before the code:

- Reader mapping from a recorded payload (reposts dropped, every URL form, failed read never "no posts").
- Performance: weights, the 7-day cut, rolling median, log scale, the 15 and 5 minimums.
- Prompt building: voice block, capped used angles including colleagues' and rejected ones, proof facts present, page text marked as source material.
- Originality: max 5-gram overlap per document including the proof page, the figure check, the rewrite path, the check's verdict parsing.
- Quote matching after normalisation, on real Firecrawl pages.
- Access: each action for admin, staff, client member, linked person, other client's member, OAuth token, server secret on a user action, switch off; the client resolved from the row; ids from another client refused; staff linking only to that company's client users, admin only to staff accounts; link changes resetting approvals.
- Approval: a change by someone else after approval resets it; the person's own edit approves the new version; mark as posted needs approval for a linked person.
- Jobs: unique dedupe keys, one open job per person, piece or client (plan and preferences included), claims held by an open job never taken, the sweep releasing pieces and people whose job died, payloads keeping their ids across stages, every job skipping when spend, the client switch, archive or auto-draft says so.
- Spend: nothing paid runs while either spend switch is off; turning spend on queues the waiting reads and proof; the per-client limits including proof refresh and plan extension; the estimate makes no paid call.
- Manual proof URLs added while a proof job runs are read.
- `generate-post-image`: a call without `person_id` behaves exactly as before; with it, the person's style and paths are used and a person of another client is refused.
- The cost guardrails, the migration (RLS, composite keys, cascades, OAuth and demo policies, function grants, the admin-only switch trigger), `packaging.test.ts`, `configEntries.test.ts`, `actions-coverage.test.ts`.

Run with one worker at low priority: `nice -n 19 npx vitest run --pool=forks --poolOptions.forks.singleFork=true`.

## 15. Left to the builder

- The exact overlap limit (tested).
- The join with the stored Trends LinkedIn searches.
- Whether release 2's sign-in lives in `thought-leadership` or a sibling function.
- The current `Linkedin-Version` value.

## Sources

- LinkedIn: Share on LinkedIn, Posts API, Community Management overview, Post statistics, Getting access, Authorization code flow, Programmatic refresh tokens (learn.microsoft.com, read 29 Nov 2026); API Terms of Use (linkedin.com/legal/l/api-terms-of-use, revised 13 Dec 2022).
- Apify store: harvestapi/linkedin-profile-posts (read 29 Nov 2026).
- LinkedAI: linkedai-new.moburst.com bundle (read 29 Nov 2026); the old hub's `backend/routes/linkedai.js`.
- Socialytics: `_shared/voice/voice.ts`, `generate-post-image/index.ts`, `_shared/design-prompts/resolveBrand.ts`, `social-read/`, `_shared/paid/config.ts`, `run-scheduled-jobs/index.ts`, `_shared/auth/requireMember.ts`, `_shared/auth/requireStaff.ts`, `_shared/calendar/runWeek.ts`, `_shared/anthropicReply.ts`, migrations `20260720130000_company_scoped_staff.sql`, `20261006150000_scheduled_report_queue.sql`, `20261109100000_client_notes.sql`, `20261126180000_social_reads.sql`, `docs/superpowers/specs/2026-11-03-direct-posting-design.md`.
- Design reviews of 29 Nov 2026: architecture and integration, security and costs, product logic (findings folded into this revision).
