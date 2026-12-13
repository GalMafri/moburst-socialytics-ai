# Satellites integration guide

For the Satellites team. It explains how the Satellites tool uses the Socialytics API to turn each Satellite site's articles into weekly social posts with designs: linking a site, getting its weeks planned, reviewing the posts, pulling the ready ones, posting them and reporting what happened.

Socialytics reads the site's brand and articles, plans each week from the articles, writes the copy, makes the designs, works out each post's status and tells Satellites when a week is ready. The Satellites tool does everything else through the routes below. Posting to the social networks stays with Satellites.

The design behind this guide is `docs/superpowers/specs/2026-12-09-satellite-publisher-design.md`. The full field lists are in `docs/api/REFERENCE.md` (section "Satellite" and the `Satellite*` schemas), generated from the route table.

## 1. The key

Satellites uses one key, the Satellites key. A Socialytics admin makes it:

1. Sign in to Socialytics and open the API page's **Tokens** tab (`/api-access`).
2. Press **Create token**, give it a name (for example "Satellites"), and tick **Tool key (not tied to a person)**.
3. Under "What the key may do", tick **read** and **run** (and nothing else).
4. Under "Companies", untick **All companies** and tick **satellites**.
5. Leave "Expires" empty for a key that does not expire, or pick a date.
6. Press **Create** and copy the key at once: it is shown only once. Hand it to the Satellites team through a private channel.

What the key reaches:

- Every Satellite site counts as the company `satellites`, so the key reaches each site as soon as it is linked, and nothing else in Socialytics.
- The `/v1/satellite/*` routes answer only this key and Socialytics admins. Any other key gets 403 "This route is for the Satellites key."
- Work the key starts is done as the admin who made the key. Make it from a signed-in session as above; a key with no person behind it is refused with 403 "This key has no Socialytics user to act for."
- A tool key made this way allows 120 requests a minute. Past that the API answers 429 `rate_limited`.
- The callback signature (section 6) is computed from this key, so keep the key and its hash together on the Satellites side.

When the key is issued or revoked, update `docs/api/CONSUMERS.md`.

## 2. Calling the API

| | |
|---|---|
| Base URL | `https://rwouwxqggjjacbpbhqsn.supabase.co/functions/v1/api` |
| Authentication | `Authorization: Bearer <the Satellites key>` |
| Bodies | JSON, with `Content-Type: application/json` |
| Sites | addressed by their Satellites `site_id` |
| Posts | addressed by their Socialytics post `id` |

Call the API from the Satellites server. Browsers cannot send `PATCH` to it yet (its CORS answer lists GET, POST and DELETE only).

Every error has one shape. Switch on `code`; `message` is for a person reading a log.

```json
{ "error": { "code": "invalid_request", "message": "posts_per_week must be a whole number from 1 to 5.", "details": { "field": "posts_per_week" } } }
```

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_request` | A field is missing or wrong; `details.field` names it. Also a platform list or `posts_per_week` above the caps, and a `week` outside the weeks that can be planned. |
| 401 | `unauthorized` | No key, or a key that is not valid. |
| 403 | `forbidden` | Not the Satellites key, or the scope is missing. |
| 404 | `not_found` | The site is not linked, or the post is not a linked site's post. |
| 409 | `spend_off` | Satellite spending is off in Socialytics (section 7). |
| 409 | `conflict` | The action cannot happen now: the message says why (site paused, design already being made, no design to approve, sites cap reached, and so on). |
| 429 | `rate_limited` | Too many requests this minute. |
| 502 | `upstream_failed` | Socialytics could not reach a service it needs (the Satellites API, or one of its own functions). A Satellites API that does not answer within 20 seconds counts as not reached. Try again in a few minutes. |

### Pages

Lists answer `{ "data": [...], "next_cursor": "..." }`. To read the next page, send the same request with `cursor=<next_cursor>`. Keep going until `next_cursor` is `null`.

A page of posts can hold fewer items than `limit`, or none, and still have a `next_cursor`. When a status filter is used, Socialytics looks at a bounded number of posts per request and hands back a cursor to go on from. Never stop at a short page: stop only when `next_cursor` is `null`.

`limit` is 50 by default and at most 200. `GET /v1/satellite/sites` answers every linked site in one page.

## 3. The flow

1. **Link the site.** `POST /v1/satellite/sites` with the site's `site_id` and platforms. Socialytics reads the site's domain, name and language from the Satellites API and starts the brand setup. The site's `status` is `setting_up`.
2. **Wait for `ready`.** Read `GET /v1/satellite/sites/{site_id}` until `status` is `ready`. Setup reads the homepage (colors, font, tone, logo), keeps up to 8 recent article images as design references and drafts content pillars. If it fails, `status` is `needs_attention` and `setup_error` says why (for example, fewer than 3 article images). Look at the brand with `GET /v1/satellite/sites/{site_id}/brand` and correct it with `PATCH` if needed.
3. **Get a week planned.** Either wait for the Monday run, or plan a week now with `POST /v1/satellite/sites/{site_id}/weeks` (section 4).
4. **Wait for the week.** Socialytics writes the week's posts, then starts one design per post. When the designs are done (or after 3 hours), it calls the site's `callback_url` with `week.ready` (section 6). Without a callback, read `last_week` on the site and the posts list.
5. **Review.** With review on (the default), each post with a design is `needs_review`. Approve it, reject it, edit the copy, ask for a rewrite of the copy, or ask for a new design (section 5).
6. **Pull the ready posts.** `GET /v1/satellite/posts?site_id=...&status=ready`, following `next_cursor` to the end. Each post has its copy, hashtags, call to action, the article link, the design files in `media_urls`, and its `post_date` and `posting_time` in the site's time zone.
7. **Post them** from the Satellites tool.
8. **Report each result.** `POST /v1/satellite/posts/{id}/results` with `posted` (and the live post's address), `failed` (and the error) or `skipped`. The post's status becomes `posted`, `post_failed` or `skipped`.

## 4. Sites and weeks

### Site status

| `status` | Means |
|---|---|
| `setting_up` | The brand setup is queued or running. |
| `ready` | The brand setup is done. The site gets weekly plans. |
| `needs_attention` | The last brand setup failed. `setup_error` says why. |
| `paused` | The site is paused (`PATCH` with `"paused": true`). It gets no new weeks until it is resumed. |

`last_week` is `{ "week_start": "yyyy-mm-dd", "status": "...", "reason": "..." }` for the newest week plan in the last 12 weeks or ahead, or `null` when there is none. A failed week is shown too. Its `status` is one of `queued`, `planning`, `ready`, `failed`, `expired` or `canceled`. `reason` says why a week failed or is waiting to be tried again, for example "No new articles to post about this week." or the Satellites API's own error; it is `null` when there is nothing to say, as for a `ready` week.

### A setup that seems stuck

If a site stays in `setting_up` and nothing happens, start the setup again with `POST /v1/satellite/sites/{site_id}/setup`. It starts a new setup only when none is already queued or running. The same route runs the setup again after `needs_attention`, once the cause is fixed (for example, after the site has published articles with featured images).

Corrections made with `PATCH /v1/satellite/sites/{site_id}/brand` are kept: a later setup never overwrites them.

### The Monday run

Every Monday at 07:30 UTC, while Satellite spending is on, Socialytics plans the next week (the week starting the following Monday) for every linked site whose setup is `ready` and that is not paused.

### Planning a week on demand

`POST /v1/satellite/sites/{site_id}/weeks` plans a week now. It answers 202 at once, and the posts appear in the posts list once the plan is written.

The weeks that can be planned are this week, while a day of it is left after today, and the four weeks after it. "Today" is the date in the site's `timezone`.

- With `week` (a Monday, `yyyy-mm-dd`) among those weeks, it plans that week. Asking again for a week that is already queued or planned returns the same plan; the week is planned once.
- With a `week` outside them (in the past, or more than four weeks ahead), it answers 400 `invalid_request` with `details.field` `week`, and the message names the first and last Monday that can be planned. Nothing is planned.
- With no `week`, it plans the earliest week without a plan among them.
- When the next four weeks are all planned, it answers 409 `conflict` "The next four weeks are already planned."
- A paused site answers 409 `conflict` "The site is paused. Resume it to plan a week."

Always send `week`. A request sent again after a lost answer then plans the same week once. Without `week`, a second request finds that week taken and plans the week after it as well.

How a week is planned: each of the site's platforms gets `posts_per_week` posts, within the caps as they are when the week is planned (section 7). Socialytics takes the site's published articles created in the last 30 days that no post of the site used in the last 60 days, ranks them by sessions in the last 14 days plus a bonus for new articles, and writes one post per article per platform. Each post is about one article, uses facts from that article only, links to it, and is written in the site's language. When there are no new articles, the week ends with "No new articles to post about this week." and no posts.

### A week whose designs were skipped

A week's designs start when its posts are written. If Satellite spending was off, or the site was paused, at that moment, no design starts: the week's posts stay `no_design` and no `week.ready` arrives for it. A week that was waiting to be planned when spending was turned off stays `queued` in `last_week` and has no posts yet.

To recover such a week:

1. Ask a Socialytics admin to turn spending back on, or resume the site with `PATCH /v1/satellite/sites/{site_id}` and `"paused": false`.
2. Send `POST /v1/satellite/sites/{site_id}/weeks` with that week's `week`.

The answer names the same plan. A week with posts keeps them, and its designs start; a week without posts is planned. `week.ready` follows as usual. Sending this for a week whose designs are already under way or done changes nothing.

## 5. Posts

### Post status

Each post's `status` is worked out on every read.

| `status` | When |
|---|---|
| `posted` | Satellites reported it posted. |
| `post_failed` | Satellites reported that posting failed. |
| `skipped` | Satellites reported it skipped. |
| `rejected` | It was rejected, and neither the copy nor the design changed since. |
| `designing` | It has no design yet, and one is being made. |
| `no_design` | It has no design, and none is being made. |
| `needs_review` | It has a design, review is on for the site, and the current copy and design are not approved. |
| `ready` | It has a design, and review is off or the current copy and design are approved. |

The rows are checked from the top: a reported result wins over everything else.

### Review

- An approval holds while the copy and the design stay the same. Moving a post to another day keeps the approval. A copy edit (including a rewrite) or a new design sets it aside, and the post is `needs_review` again.
- A rejection works the same way: after a copy edit or a new design the post is no longer `rejected`, and it needs review again.
- `review` on the post always shows the last decision (`approved` or `rejected`, the note and when), even after it was set aside. `status` says whether that decision still stands.
- Approving a post that has no design yet answers 409 "There is no design to approve yet."

### Changing a post

- **Copy edit** (`PATCH /v1/satellite/posts/{id}`): send `copy`, `hashtags` or `cta`, at least one. `hashtags` replaces the list. A copy edit cannot clear the call to action: send a new `cta` to change it.
- **Rewrite** (`POST /v1/satellite/posts/{id}/rewrite`): Socialytics writes the copy again following your `note`, saves it, and answers the post with its new copy.
- **Redesign** (`POST /v1/satellite/posts/{id}/redesign`): asks for a new design, with an optional `note`. It answers 202 with the post. The current design stays in use while the new one is being made. A redesign is refused with 409 while a design is already being made ("A design is already being made."), and for a video post ("Video is not made in this release.").

No video is made in this release: posts are images or carousels.

### Results

Report one result per post. Reporting again replaces the earlier result (for example, `posted` after an earlier `failed`).

## 6. The `week.ready` callback

When a site has a `callback_url`, Socialytics posts to it once per week, when the week's designs are done, or 3 hours after the week's posts were written if some are still being made. It is also sent when a week ends early after its designs started (for example, when the site's designs are not set up). It is not sent for a week where no design was started because spending was off or the site was paused; section 4 ("A week whose designs were skipped") says how to get that week's designs made.

```http
POST <callback_url>
Content-Type: application/json
X-Demo-Signature: sha256=<hex>

{"event":"week.ready","site_id":123,"week_start":"2026-12-14","posts":[{"id":"<post id>","status":"needs_review"},{"id":"<post id>","status":"designing"}]}
```

- `posts` lists every post of the week with its status at that moment. A post still `designing` after 3 hours stays in the list; read it again later.
- `callback_url` must be an `https://` address. Set it when linking, or later with `PATCH /v1/satellite/sites/{site_id}`; `null` stops the callbacks.
- Answer with any 2xx status. Socialytics tries once and waits up to 10 seconds for the answer; a callback that does not land is not sent again. Keep reading the posts list as well, so a missed callback costs only a delay.
- In a rare case the same `week.ready` can arrive twice. Treat it as idempotent by `site_id` and `week_start`.

### Checking the signature

`X-Demo-Signature` is `sha256=` followed by the hex HMAC-SHA256 of the raw request body. The HMAC secret is the key's hash: the SHA-256 of the Satellites key, written as 64 lowercase hex characters, and used as that text (its UTF-8 bytes). Satellites computes the hash once from the key it holds.

The signature uses the hash of the key that set the `callback_url` (when linking, or the last `PATCH` that set it). After a new Satellites key is issued, send `PATCH` with the `callback_url` again using the new key. A site linked from a Socialytics admin session has no key hash, so its callbacks carry no signature until the Satellites key sets `callback_url` again.

Compute the HMAC over the body bytes exactly as received, before any JSON parsing.

Node.js:

```js
import crypto from "node:crypto";

// Once, from the key Satellites holds.
const keyHash = crypto.createHash("sha256").update(process.env.SOCIALYTICS_KEY, "utf8").digest("hex");

export function signatureIsValid(rawBody /* Buffer */, header /* string | undefined */) {
  const expected = "sha256=" + crypto.createHmac("sha256", keyHash).update(rawBody).digest("hex");
  return typeof header === "string" && header.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}
```

Python:

```python
import hashlib, hmac, os

key_hash = hashlib.sha256(os.environ["SOCIALYTICS_KEY"].encode()).hexdigest()

def signature_is_valid(raw_body: bytes, header: str | None) -> bool:
    expected = "sha256=" + hmac.new(key_hash.encode(), raw_body, hashlib.sha256).hexdigest()
    return header is not None and hmac.compare_digest(expected, header)
```

## 7. Spending and caps

A Socialytics admin controls Satellite spending for the whole network on the Settings page ("Satellite publishing"): an on/off switch and three caps.

While spending is off, these routes answer 409 with code `spend_off` and the message "Satellite publishing is off in Socialytics.":

- link a site (`POST /v1/satellite/sites`)
- run the setup (`POST /v1/satellite/sites/{site_id}/setup`)
- plan a week (`POST /v1/satellite/sites/{site_id}/weeks`)
- redesign (`POST /v1/satellite/posts/{id}/redesign`)
- rewrite (`POST /v1/satellite/posts/{id}/rewrite`)

```json
{ "error": { "code": "spend_off", "message": "Satellite publishing is off in Socialytics." } }
```

Copy edits, approve, reject and results always work, as do reading and site settings. While spending is off, nothing that costs money runs for a Satellite site: the Monday run plans nothing, a week already waiting to be planned is not planned (it stays `queued`), and no design starts. Section 4 says how to recover such a week once spending is back on.

The caps, set by a Socialytics admin:

| Cap | Default | Above it |
|---|---|---|
| Sites linked | 10 | Linking answers 409 `conflict` "Satellite publishing is limited to 10 sites. Unlink one, or ask a Socialytics admin to raise the limit." |
| Posts per platform per week | 5 | `posts_per_week` answers 400 `invalid_request`. |
| Platforms per site | 4 | `platforms` answers 400 `invalid_request`. |

A site linked without `posts_per_week` gets 3, or the cap when it is lower.

Lowering a cap also holds the sites already linked to it, from the next week planned. A site set to more posts per week than the cap gets the cap's number of posts on each platform. A site with more platforms than the cap posts only to the first ones in its `platforms` list, in the order the list gives them. The site's own settings are not changed: `GET` still shows them, and they apply again in full if the cap is raised.

## 8. Routes

The examples show the shape of each request and answer. Ids, names and dates in them are placeholders. The field lists are in `docs/api/REFERENCE.md`.

### Sites

#### `GET /v1/satellite/sites` (read)

The linked sites with their status and settings.

```http
GET /v1/satellite/sites
```

```json
{
  "data": [
    {
      "site_id": 123, "client_id": "<client id>", "domain": "example.com", "name": "Example Site", "language": "en",
      "status": "ready", "setup_error": null, "platforms": ["Instagram", "LinkedIn"], "posts_per_week": 3, "review_required": true,
      "timezone": "America/New_York", "callback_url": "https://satellites.example/hooks/socialytics", "linked_at": "2026-12-10T09:00:00.000Z",
      "last_week": { "week_start": "2026-12-14", "status": "ready", "reason": null }
    }
  ],
  "next_cursor": null
}
```

#### `POST /v1/satellite/sites` (run)

Links a site and starts its brand setup. Required: `site_id` and `platforms` (some of `Facebook`, `Instagram`, `X`, `LinkedIn`, `Threads`, `Pinterest`). Optional: `posts_per_week` (default 3), `review_required` (default `true`), `timezone` (an IANA time zone, default `America/New_York`), `callback_url` (https).

Answers 201 with the site for a new link, or 200 with the site as it is when it is already linked (nothing new starts). 404 when Satellites has no such site. 409 `spend_off` while spending is off.

```http
POST /v1/satellite/sites
Content-Type: application/json

{ "site_id": 123, "platforms": ["Instagram", "LinkedIn"], "posts_per_week": 3, "review_required": true, "timezone": "America/New_York", "callback_url": "https://satellites.example/hooks/socialytics" }
```

```json
{
  "data": {
    "site_id": 123, "client_id": "<client id>", "domain": "example.com", "name": "Example Site", "language": "en",
    "status": "setting_up", "setup_error": null, "platforms": ["Instagram", "LinkedIn"], "posts_per_week": 3, "review_required": true,
    "timezone": "America/New_York", "callback_url": "https://satellites.example/hooks/socialytics", "linked_at": "2026-12-10T09:00:00.000Z",
    "last_week": null
  }
}
```

#### `GET /v1/satellite/sites/{site_id}` (read)

One linked site, in the same shape as above.

```http
GET /v1/satellite/sites/123
```

```json
{ "data": { "site_id": 123, "status": "needs_attention", "setup_error": "<why the setup failed>", "...": "the other site fields" } }
```

#### `PATCH /v1/satellite/sites/{site_id}` (run)

Changes any of `platforms`, `posts_per_week`, `review_required`, `paused`, `timezone`, `callback_url` (`null` stops the callbacks). Answers the site.

```http
PATCH /v1/satellite/sites/123
Content-Type: application/json

{ "paused": true }
```

```json
{ "data": { "site_id": 123, "status": "paused", "...": "the other site fields" } }
```

#### `DELETE /v1/satellite/sites/{site_id}` (run)

Unlinks a site. Its Socialytics client is archived; linking the site again picks its history back up. Answers 204 with no body.

```http
DELETE /v1/satellite/sites/123
```

#### `POST /v1/satellite/sites/{site_id}/setup` (run)

Runs the brand setup again. Answers 202 with the site (`status` is `setting_up`). 409 `spend_off` while spending is off.

```http
POST /v1/satellite/sites/123/setup
```

```json
{ "data": { "site_id": 123, "status": "setting_up", "setup_error": null, "...": "the other site fields" } }
```

#### `GET /v1/satellite/sites/{site_id}/brand` (read)

The site's logo, colors, font, tone, pillars and reference images. The `reference_images` addresses work for an hour; read the brand again for fresh ones.

```http
GET /v1/satellite/sites/123/brand
```

```json
{
  "data": {
    "logo_url": "<address>", "colors": { "primary": "#1A2B3C", "secondary": "#FFFFFF", "accent": "#E4572E" }, "font": "<font name>",
    "tone_of_voice": "<tone>", "pillars": [{ "name": "<pillar>", "description": "<what it covers>" }],
    "reference_images": ["<address>", "<address>", "<address>"]
  }
}
```

#### `PATCH /v1/satellite/sites/{site_id}/brand` (run)

Corrects `tone_of_voice` (1 to 300 characters), `colors` (`primary`, `secondary`, `accent` as hex such as `#1A2B3C`) or `pillars` (1 to 8; replaces the list). A later setup keeps the correction. If a person at Moburst set that field in Socialytics, it answers 409 and keeps theirs.

```http
PATCH /v1/satellite/sites/123/brand
Content-Type: application/json

{ "tone_of_voice": "<tone>", "colors": { "primary": "#1A2B3C" }, "pillars": [{ "name": "<pillar>", "description": "<what it covers>" }] }
```

```json
{ "data": { "logo_url": "<address>", "colors": { "primary": "#1A2B3C", "secondary": "#FFFFFF", "accent": "#E4572E" }, "...": "the other brand fields" } }
```

#### `POST /v1/satellite/sites/{site_id}/weeks` (run)

Plans a week now (section 4). `week`: a Monday, `yyyy-mm-dd`, among the weeks that can be planned; optional, but send it every time. Answers 202. `week` in the answer is the week being planned; `plan_id` is its plan. 400 `invalid_request` for a `week` outside the weeks that can be planned. Named again for a ready week whose designs were skipped, it starts them (section 4). 409 `spend_off` while spending is off.

```http
POST /v1/satellite/sites/123/weeks
Content-Type: application/json

{ "week": "2026-12-14" }
```

```json
{ "data": { "plan_id": "<plan id>", "week": "2026-12-14" } }
```

### Posts

#### `GET /v1/satellite/posts` (read)

The linked sites' posts, newest first. Filters: `site_id`, `status`, `from` and `to` (post dates, `yyyy-mm-dd`), `limit`, `cursor`.

```http
GET /v1/satellite/posts?site_id=123&status=ready&limit=50
```

```json
{
  "data": [
    {
      "id": "<post id>", "site_id": 123, "client_id": "<client id>", "week_start": "2026-12-14", "post_date": "2026-12-15",
      "posting_time": "10:00", "timezone": "America/New_York", "platform": "Instagram", "format": "carousel",
      "copy": "<post copy>", "hashtags": ["<hashtag>"], "cta": "<call to action>", "link": "https://example.com/<article-slug>/",
      "media_urls": ["<design file address>"], "status": "ready",
      "article": { "article_id": 456, "title": "<article title>", "url": "https://example.com/<article-slug>/" },
      "review": { "decision": "approved", "note": null, "decided_at": "2026-12-11T14:00:00.000Z" },
      "result": null, "updated_at": "2026-12-11T13:55:00.000Z"
    }
  ],
  "next_cursor": "<cursor>"
}
```

#### `GET /v1/satellite/posts/{id}` (read)

One post, in the same shape.

```http
GET /v1/satellite/posts/<post id>
```

```json
{ "data": { "id": "<post id>", "status": "needs_review", "review": null, "result": null, "...": "the other post fields" } }
```

#### `PATCH /v1/satellite/posts/{id}` (run)

Edits `copy` (up to 10,000 characters), `hashtags` (up to 30, replaces the list) or `cta` (up to 300 characters). The post needs review again. Answers the post.

```http
PATCH /v1/satellite/posts/<post id>
Content-Type: application/json

{ "copy": "<new copy>", "hashtags": ["<hashtag>"] }
```

```json
{ "data": { "id": "<post id>", "copy": "<new copy>", "status": "needs_review", "...": "the other post fields" } }
```

#### `POST /v1/satellite/posts/{id}/approve` (run)

Approves the post's current copy and design. No body. 409 when the post has no design yet.

```http
POST /v1/satellite/posts/<post id>/approve
```

```json
{ "data": { "id": "<post id>", "status": "ready", "review": { "decision": "approved", "note": null, "decided_at": "2026-12-11T14:00:00.000Z" }, "...": "the other post fields" } }
```

#### `POST /v1/satellite/posts/{id}/reject` (run)

Rejects the post's current copy and design, with an optional `note` (up to 2,000 characters).

```http
POST /v1/satellite/posts/<post id>/reject
Content-Type: application/json

{ "note": "<why>" }
```

```json
{ "data": { "id": "<post id>", "status": "rejected", "review": { "decision": "rejected", "note": "<why>", "decided_at": "2026-12-11T14:00:00.000Z" }, "...": "the other post fields" } }
```

#### `POST /v1/satellite/posts/{id}/redesign` (run)

Asks for a new design, with an optional `note`. Answers 202 with the post. 409 while a design is being made, for a video post, or for a post with no copy. 409 `spend_off` while spending is off.

```http
POST /v1/satellite/posts/<post id>/redesign
Content-Type: application/json

{ "note": "<what the new design should follow>" }
```

```json
{ "data": { "id": "<post id>", "status": "needs_review", "...": "the other post fields" } }
```

#### `POST /v1/satellite/posts/{id}/rewrite` (run)

Writes the copy again from a `note` (required, up to 2,000 characters) and saves it. Answers the post with its new copy. 409 `spend_off` while spending is off.

```http
POST /v1/satellite/posts/<post id>/rewrite
Content-Type: application/json

{ "note": "<what to change in the copy>" }
```

```json
{ "data": { "id": "<post id>", "copy": "<rewritten copy>", "status": "needs_review", "...": "the other post fields" } }
```

#### `POST /v1/satellite/posts/{id}/results` (run)

Reports what happened. `status` is `posted`, `failed` or `skipped`. Optional: `post_url` (the live post's `https://` address), `posted_at` (ISO 8601), `error` (why it failed or was skipped, up to 2,000 characters).

```http
POST /v1/satellite/posts/<post id>/results
Content-Type: application/json

{ "status": "posted", "post_url": "https://www.instagram.com/p/<id>/", "posted_at": "2026-12-15T15:00:00Z" }
```

```json
{ "data": { "id": "<post id>", "status": "posted", "result": { "status": "posted", "post_url": "https://www.instagram.com/p/<id>/", "posted_at": "2026-12-15T15:00:00.000Z", "error": null }, "...": "the other post fields" } }
```

## 9. Open questions for the Satellites team

These need answers before go-live:

1. How an external service authenticates to the Satellites API (header name and token). Socialytics reads `SATELLITES_API_URL` and `SATELLITES_API_TOKEN` and sends `Authorization: Bearer <token>`; this is one line to change if Satellites expects something else.
2. Which platforms each pilot site posts to, once the Facebook app and the X credits are fixed.
3. How often the Satellites tool pulls ready posts.
4. Whether articles that mention a client brand may be posted on social.

Values still to fill in: [Satellites API base URL] and [Satellites API token] for Socialytics, from the Satellites team.
