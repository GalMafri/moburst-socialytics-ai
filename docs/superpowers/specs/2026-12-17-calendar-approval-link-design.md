# Calendar approval link: design

Date: 17 Dec 2026. Asked for by Lital ("approval sheet feature for calendars so they can be approved externally with synced comments and decisions to socialytics"). Approach chosen by Lital on 17 Dec 2026: a Socialytics link, not a Google Sheet.

## Why

Today the team sends a client the week as a PDF (PR #108, `src/lib/calendarExport.ts`). The client answers by email and someone retypes every decision and comment into Socialytics. The goal is to end the retyping: the client's people approve or ask for changes on each post themselves, and the team sees it on the posts in Socialytics at once.

## Goals

- Staff send one client's week (or any dates), on the networks they choose, as a private link.
- Anyone with the link approves a post or asks for changes, and comments, with no Socialytics or Moburst account.
- Every decision and comment shows on the post in the Socialytics calendar, with who said it and when.
- An approval from the client counts as an approval in Socialytics (the post's existing approved flag), so the Dashboard and the status chip agree.

## Non-goals (v1)

- No staff replies shown on the client's page. Comments travel one way: client to Socialytics.
- No email or Slack message to the team when the client answers. The calendar and the link list show it.
- No public API or Claude connector route for approval links (listed in `INTERNAL_ONLY`).
- No editing of copy by the client on the page. They ask for changes in a comment.

## Anti-goals (a failure even if it works)

- A client sees another client's posts, or anything the link was not made for.
- "Ask for changes" hides the design or teaches the design memory a rule. The existing "rejected" fields on `post_iterations` (`rejected_at`, `rejection_reason`, `rejection_note`) mean "this design was turned down": they hide the design and start a paid Claude call (`_shared/design-prompts/feedback.ts`). Client feedback never writes them.
- Any paid call. Nothing on this path calls a paid provider.
- A link that keeps working after staff close it or after it expires.

## Approaches considered

1. **Socialytics link (chosen).** A page in Socialytics behind an unguessable link. Shows designs, carousels and video as they will go out; decisions land the moment they are pressed; Socialytics controls the layout so nothing can break the sync.
2. **Google Sheet.** One sheet per week in the ai@moburst.com Drive, read back every few minutes. Familiar to clients, but videos and carousels become links, answers arrive minutes late, a moved column or an edited copy cell breaks the read, and the Google sign-in needs the Sheets scope added.
3. **Client users approve inside the calendar.** Client users already sign in through the Moburst hub, but many approvers have no account, and the ask is "externally".

## What staff see and do

**Sending.** In a client's calendar header, beside Export PDF, a "Send for approval" button opens a dialog shaped like the PDF dialog (`src/components/calendar/export/CalendarExportButton.tsx`): the week on screen or other dates, and the networks. The same rules pick the posts (`buildCalendarExport`: date range, chosen networks, never a Not now network, Stories inside the post they were made from). "Create link" makes the link and shows it with a Copy button. Nothing is emailed: staff send the link themselves.

**The links list.** The same dialog lists this client's links, newest first: the dates, when it was made and by whom, how many posts are approved, have changes asked, or have no answer yet, the last answer's time, and whether it is open, closed or expired. Each open link has Copy link and Close link.

**On the posts.** A post that has client feedback shows it:
- on its calendar card: a small line, "Client approved" or "Client asked for changes", from the latest decision on the newest link that holds the post;
- in its post panel: a "Client feedback" section listing every entry from every link (name, time, decision or comment, the comment text), newest first;
- when the post's copy or design in use is no longer what the client saw on the link, the card and the panel say "Changed since the client saw it".

## What the client sees and does

Route: `/approve/:token`, outside sign-in. The page:
- the client's name and logo, the date range ("Dec 21 to 27, 2026") and the count ("8 posts and 2 Stories");
- the posts day by day, in posting order, each card with date, time, network, format, the design in use (all carousel slides; video plays), the full copy, hashtags and CTA, and its Stories inside it, the same content the PDF shows;
- on each post: Approve, Ask for changes, and a comment box. Ask for changes needs a comment. A comment can be sent on its own;
- the first time they press anything, they type their name once; it is kept in their browser for this link;
- their current decision shows on each post, and they can change it while the link is open;
- a closed or expired link shows one line saying so and nothing else.

The page follows the Buttons rules (busy at once, `why` on a held button, a refused press says so).

## Decisions and what they write

- **Approve:** a feedback entry, and the post's design in use (its selected `post_iterations` row and that row's variant group, as the approve chip does in `ContentIdeasTab.tsx`) gets `is_approved = true`, `approved_at = now`, `approved_by = null`. A post with no design in use (a text-only post, or one not designed yet) keeps the decision only in the feedback entry; its card still says "Client approved".
- **Ask for changes:** a feedback entry with the comment. If the design in use was approved, it is set back to not approved (`is_approved = false`, `approved_at = null`, `approved_by = null`). Nothing else changes on the post.
- **Comment only:** a feedback entry; no change to the post.
- Staff can still approve or unapprove with the chip as today. The newest action wins.

## Data

New tables (one migration):

- `calendar_approval_links`: `id`, `client_id`, `token` (32 random bytes, base64url, unique), `date_from`, `date_to`, `platforms` (text[] or null for all), `snapshot` (jsonb: the built export the page shows, with each post's key, copy and media), `created_by`, `created_at`, `expires_at` (created + 30 days), `closed_at`, `closed_by`.
- `calendar_approval_feedback`: `id`, `link_id`, `client_id`, `post_key`, `kind` (`approve`, `changes`, `comment`), `comment` (up to 2000 characters), `author_name` (up to 80), `created_at`.

RLS: staff read and write both tables; a client's own users read that client's rows (`is_client_member`), never the token column's use for anything else. The public page never reads tables directly: everything goes through one edge function with the service role.

## Edge function `calendar-approval`

`verify_jwt = false`; it checks the caller itself.
- `create` (staff only, signed in): takes client id, dates, networks and the snapshot the staff page built with `buildCalendarExport`. Checks every post key in the snapshot belongs to that client in `calendar_posts`. Writes the link and answers with the token.
- `close` (staff only): sets `closed_at`.
- `view` (token): answers the snapshot, the client's name and logo, and the latest decision per post for this link. Refuses a closed, expired or unknown token with the same answer.
- `decide` (token): takes post key, kind, comment, name. Checks the post key is in this link's snapshot, the link is open, lengths are within limits. Writes the feedback entry and, for approve or changes, the approval fields as above, scoped to the link's client and post key.

The function is listed in `supabase/functions/api/internal-only.ts` with its reason. No paid call, so no cost context.

## Constraints from the repo

- Nothing runs on the owner's laptop; tests run on GitHub CI.
- Buttons rules (`CLAUDE.md`), including a `*.buttons.test.tsx` for the new page and the dialog.
- Client users never see another client's data.
- Release: merge to main, the Lovable agent applies the migration and deploys `calendar-approval`, then `deploy_project` publishes the site; check the live bundle.

## Calls made for the builder (Claude's, not Lital's)

- The snapshot is built in the staff browser by the same code as the PDF and stored with the link, so the page shows exactly what was sent. The client page never changes under them. To send changed posts, staff make a new link (and can close the old one); older feedback stays on the posts.
- The token is stored as is (staff-only column) so staff can copy the link again later.
- "Changed since the client saw it" compares the post's current copy and design-in-use URLs with the snapshot of the newest link holding the post.
- Link lifetime is 30 days.
- The token is the only key. Besides the length checks, a link takes at most 500 feedback entries; past that, `decide` refuses with a line saying so.
- **An approval only lands on the design the client saw.** If the post's design in use is no longer the one in the snapshot (staff changed it after sending), `decide` keeps the feedback entry but leaves `is_approved` alone, and the post shows "Changed since the client saw it". The same guard applies to "Ask for changes" clearing an approval.
- **A client approval is not staff work.** `approved_by` stays null, so the per-person usage counts (`post_approved` in `20260820000000_user_attribution_and_analytics.sql`, `usage_admin_functions`) do not credit a staff member with it. The builder checks those views skip a null person; the chip reads as today ("Approved").
- **What the card shows:** the approval chip reads `post_iterations` as today (so a staff press after the client's answer shows). The client line beside it shows the newest approve or changes entry for the post across all links, with its time ("Client approved, Dec 22"). A newer link with no answer does not hide an older answer.
- **Stories** get their own Approve, Ask for changes and comment, under their own post key, inside the card of the post they were made from.
- **Snapshot trust:** staff build the snapshot; `create` checks every post key belongs to the client and every media URL is a public file in this project's `generated-media` storage, and refuses otherwise. Media in `generated-media` is a public bucket, so links do not expire; a design file that was deleted shows an empty frame with "This design is no longer available".

## Left to the builder

File layout, component names, the exact wording of lines on the page within the writing rules, and the test split.
