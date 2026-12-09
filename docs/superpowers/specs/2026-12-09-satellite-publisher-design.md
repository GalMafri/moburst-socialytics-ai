# Satellite publisher: design

Asana: [Socialytics] Build content capability for Satellite (1220702790298996). Approved direction: Lital, 9 Dec 2026.

## What it is for

Moburst runs about 143 Satellite sites: faceless content websites that publish articles every day. Their social posting is run from the Satellites tool (Asif's team), and today it is thin: on 9 Dec 2026 87 of 143 sites had never posted, Facebook had 0 connected accounts (the app was deleted), and 97 of the last 100 X attempts failed with "credits depleted".

Socialytics already writes weekly social plans, on-brand designs and copy that passes its checks, but only for clients with a social history and people behind them. A Satellite site has neither. It has a website, a logo, a niche, a language and a steady flow of articles.

This feature gives the Satellites team Socialytics' content quality, adapted to sites with no social history and no people behind them. Socialytics turns each site's own articles into a weekly set of posts with designs. **The Satellites team runs everything from inside the Satellites tool, through the Socialytics API.** Socialytics keeps only the admin cost controls.

## Who does what

| Who | Does |
|---|---|
| Satellites tool (Asif's team) | Links a site, sets its platforms and pace, corrects its brand kit, plans weeks, reviews and approves posts, asks for a rewrite or a new design, pulls the ready posts, posts them, reports the result. All through the API with one Satellites key. |
| Socialytics | Reads the site's brand and articles, plans the week from the articles, writes the copy, makes the designs, keeps each post's status, notifies Satellites when a week is ready. |
| Socialytics admin (Lital) | Turns Satellite spending on or off for the whole network and sets the caps (sites, posts per platform per week, platforms per site). |

The Satellites screens are built by Asif's team in the Satellites tool. This work gives them the API, an integration guide and a key.

## Sources Socialytics reads

- **Satellites API** (`/api/public/v1`, read only): `sites` (site_id, domain, site_name, niche, language, status), `articles` (article_id, title, slug, canonical_url, category, prompts, source_prompt, created_at, published_at, wp_post_id), `pages/daily` (sessions per path per day). Articles carry no body, excerpt or image.
- **The site's own WordPress** (public): `/wp-json/wp/v2/posts/{wp_post_id}` gives `content.rendered`, `excerpt.rendered` and `featured_media`; `/wp-json/wp/v2/media/{id}` gives `source_url`. Checked on veteransnewsdaily.com and accidentedeauto-atlanta.com, 9 Dec 2026. Featured images are WebP on the sites checked.
- **The site's homepage**, read by the existing brand reader (`researchBrand`): colors, font, tone, logo.

Join rule: `pages/daily.path` equals `/{slug}/`. Never join on `articles.url` (`?p=` form). Use `created_at`, not `published_at`, for "new" (published_at is back-dated up to 3 days).

## The pieces

### 1. A Satellite site is a kind of client

- `clients.satellite_site_id integer` (null for every other client, unique when set). This column is what every exclusion checks, as `tl_only` is for thought leadership.
- `satellite_sites` holds the rest, one row per linked site: settings, setup state, who linked it, callback URL.
- Satellite clients are left out of everything social that does not apply: Sprout sync, social reads, monthly reports and their schedules, trends, public feed, competitor work, the onboarding lifecycle, the Monday plan of regular clients, live checks. The worker skips any other job of theirs whatever queued it.
- They are left out of the client lists on Socialytics screens and of `GET /v1/clients` for keys that are not the Satellites key. Staff can still open a Satellite client's calendar page by link, to look into a problem.

### 2. Brand setup (one job per site, `satellite_setup`)

Runs on link and on request. It uses what Socialytics already has and writes the rows the existing design pipeline needs:

1. Read the site record from Satellites (name, domain, language).
2. Read the homepage with `fetchSiteHtml` and `researchBrand`: `brand_identity` and the logo.
3. Read the site's articles from the last 60 days and their WordPress featured images. Keep up to 8 images (newest first) as the design reference library: convert to JPEG with the picture service, store in `design-references` at `<client_id>/satellite/<media_id>.jpg`, list them in `harvested_design_references` as kept. Fewer than 3 images: setup ends "needs attention".
4. Draft content pillars and keywords with `derivePillars` from the article titles, categories and excerpts.
5. Make the logo file (`logoPng`), choose the background (`pickBackground`) and the default logo place (`placementFor`), and confirm the design settings with `lifecycle_write_design_settings`.
6. Learn the visual style from the reference images (`learnBrandStyle`).

A value a person set (through the brand route) is never overwritten by a later setup run.

### 3. A week planned from articles

The existing week planner runs, with a Satellite branch at two points: where it gathers evidence and where it writes the prompt.

- **Rhythm:** each of the site's platforms gets `posts_per_week` posts (default 3).
- **Articles picked:** published articles created in the last 30 days, not used by a post of the site in the last 60 days, ranked by sessions in the last 14 days plus a freshness bonus (`max(0, 10 - age in days)`). The top `posts_per_week` are taken, and each one gets one post on each platform.
- **Article material:** the WordPress excerpt and the first 4,000 characters of the body text, the title, the category and the canonical URL. An article whose WordPress read fails is replaced by the next one.
- **Prompt rules:** each post is about one article and cites its A id. Facts only from that article's text. It links to the article (the link is in the CTA). The format is image or carousel. Written in the site's language. No "we", "our team", "I" or personal story, no named staff, nothing that implies a real person runs the account. No medical, legal or financial promise beyond what the article says. The existing copy checks still run (foreign links and handles, borrowed wording).
- **What is kept:** each post's `raw.article` holds `article_id`, `title` and `url`. The reason shown is "From the article".
- **No new articles:** the week is closed with "No new articles to post about this week." and no model call.
- **When:** every Monday at 07:30 UTC for active sites (for the next week), or now through the API.

### 4. Designs made automatically (`satellite_pack` job)

When a Satellite week is ready, a job starts one design per post through the existing Create design path (`design-request`, acting as the person who linked the site). It starts at most 6 per run, then waits for them to finish (checking every 10 minutes, up to 3 hours). When every post has a design or a closed request, it calls the site's callback URL once with `week.ready`. Video is not made in this release.

### 5. Post status, review and results

Each post's status is worked out, never stored:

| Status | When |
|---|---|
| `posted` / `post_failed` / `skipped` | Satellites reported that result |
| `rejected` | Rejected, and neither the copy nor the design changed since |
| `designing` | No design yet and a design request is open |
| `no_design` | No design and no open request |
| `needs_review` | Has a design, review is on, and the current copy and design are not approved |
| `ready` | Has a design, and review is off or the current copy and design are approved |

An approval is for the design and copy it saw: a new design or a copy edit puts the post back to `needs_review`.

### 6. The API for Satellites

One Satellites key: an admin makes a tool key with scopes `read` and `run` and company `satellites`. Every Satellite client counts as company `satellites` for key reach, so the key reaches each site as soon as it is linked and nothing else. The `/v1/satellite/*` routes refuse any other key (admin excepted). Sites are addressed by their Satellites `site_id`; posts by their Socialytics post id.

| Route | Scope | Does |
|---|---|---|
| `GET /v1/satellite/sites` | read | Linked sites with status and settings |
| `POST /v1/satellite/sites` | run | Link a site: `{site_id, platforms, posts_per_week?, review_required?, timezone?, callback_url?}`, starts setup |
| `GET /v1/satellite/sites/:site_id` | read | One site |
| `PATCH /v1/satellite/sites/:site_id` | run | Change settings or pause |
| `DELETE /v1/satellite/sites/:site_id` | run | Unlink (the client is archived) |
| `POST /v1/satellite/sites/:site_id/setup` | run | Run brand setup again |
| `GET /v1/satellite/sites/:site_id/brand` | read | Logo, colors, font, tone, pillars, reference images |
| `PATCH /v1/satellite/sites/:site_id/brand` | run | Correct tone, pillars or colors |
| `POST /v1/satellite/sites/:site_id/weeks` | run | Plan a week now (`{week?}`) |
| `GET /v1/satellite/posts` | read | Posts, filtered by `site_id`, `status`, `from`, `to` |
| `GET /v1/satellite/posts/:id` | read | One post |
| `PATCH /v1/satellite/posts/:id` | run | Edit copy, hashtags, CTA |
| `POST /v1/satellite/posts/:id/approve` | run | Approve the current copy and design |
| `POST /v1/satellite/posts/:id/reject` | run | Reject, with a note |
| `POST /v1/satellite/posts/:id/redesign` | run | Ask for a new design, with an optional note |
| `POST /v1/satellite/posts/:id/rewrite` | run | Rewrite the copy from a note |
| `POST /v1/satellite/posts/:id/results` | run | Report `posted`, `failed` or `skipped`, with the live post URL or the error |

Routes that start paid work (link, setup, weeks, redesign, rewrite) answer 409 `spend_off` while Satellite spending is off. Reading, settings, review and results always work.

Callback: when a site has a `callback_url` (https only), Socialytics posts `{event: "week.ready", site_id, week_start, posts}` signed with the shared core's `X-Demo-Signature` (HMAC of the body with the Satellites key's hash), with the core's retries.

### 7. Admin cost controls in Socialytics

On the Settings page (admins only), a "Satellite publishing" card: an on/off switch (`app_settings.satellite_spend_approved`, off by default) and the caps (`app_settings.satellite_caps`, default `{"sites": 10, "posts_per_week": 5, "platforms": 4}`). Link and settings changes above a cap are refused with a message naming the cap. While spending is off, no Satellite job spends: setup, planning and design jobs end skipped, and the Monday run queues nothing.

## What it costs, roughly

Every paid call goes through the paying desk under the site's client id. New feature labels: none for Claude copy (the planner's `calendar.week_copy`), brand (`brand.research`, `brand.pillars`, `brand.style`) and design (`design.*`) keep theirs, so Satellite spend shows per client on the costs page. Video, the expensive part (about 100 Higgsfield credits a clip, per a code note), is out of this release.

## Calls this spec makes

- **API first, no Satellites page in Socialytics.** Lital, 9 Dec 2026: "i want them to be able to manage this through satellites directly".
- **No video in the first release.** Each clip costs about $8 and needs credit approval per video; the format is held to image and carousel until the pilot posts reliably.
- **Pull, plus one callback.** Satellites pulls ready posts; the `week.ready` callback saves it from polling. No per-post callback.
- **Review on by default** for every site, so the pilot is checked by a person before anything posts.
- **One spend switch for the network, not per site.** Satellites pauses a site with `PATCH`; the admin caps bound the rest.
- **Not registered differently in gOS.** Satellite clients are ordinary clients for usage reporting.
- **Default time zone** `America/New_York` when the link does not give one.

## Open questions for Asif (before go-live, not before building)

1. How an external service authenticates to the Satellites API (header name and token). The connector reads `SATELLITES_API_URL` and `SATELLITES_API_TOKEN` and sends `Authorization: Bearer`; change one line if it differs.
2. Which platforms each pilot site posts to, once the Facebook app and X credits are fixed.
3. How often his tool pulls ready posts.
4. Whether articles that mention a client brand may be posted on social.

## Out of scope

Video and voiceover; learning from social engagement; per-post callbacks; Satellites screens; fixing the posting accounts (Facebook app, X credits), which Asif and Fernando own.

## Pilot

Five sites, picked from the most engaged sites in the 9 Dec review (veteransnewsdaily, veteranfinanceguide, theeducationecho, globalviewsworld, thenarrativepost, socialstrategyhub), with review on, `posts_per_week` 3, and platforms as Asif confirms.
