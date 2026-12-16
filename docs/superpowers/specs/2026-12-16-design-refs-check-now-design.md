# Check a client's posts for new designs now

Status: approved by Lital on 16 Dec 2026 ("just finish the work asap"), relayed by the main session.

## Intent

Staff see a client post new designs and should not wait up to a week for the automatic check of its design references. Moburst staff and admins get a button that runs that check now. Client users never see it and the server refuses them.

## Goals

- A "Check posts now" button in the Brand references card on Client setup.
- It says what it costs before it is pressed: the check uses AI only when it finds new posts to review or learns the look again. Over the 30 days to 16 Dec 2026, the 57 checks that spent anything cost $0.06 on average and $0.23 at most (`cost_events`, feature `brand.references`).
- Pressed, it shows it is busy at once; while a check runs it is turned off and says why; a refused press says "Not started yet."
- A second press while a check runs is refused by the server.
- The weekly check runs on the 7th day, not the 8th (see Timing).

## Non-goals

- No new refresh path: the button runs the same lifecycle step (`design_refs`) the weekly check runs, through `lifecycle_request`.
- No public API action: the button calls a database function, not an edge function, so `actions-coverage.test.ts` does not apply and `npm run api:gen` is not needed.
- No change to what the check does or what it spends.

## Approaches

1. Call `lifecycle_request` from the card directly. Smallest, but a press while a check runs does nothing and says nothing, and it does not check that the person can reach the client.
2. A new function `design_refs_refresh(p_client)` that checks the session, the person and the client, refuses while a check runs, then calls `lifecycle_request`. (Chosen: one refresh path, and the refusal the button needs.)
3. A new edge function. More moving parts, an API coverage decision, and a second copy of the queueing.

## Design

- `design_refs_refresh(p_client uuid) returns void`, security definer. Refuses a connected app (OAuth session) first, then anyone who is not Moburst staff with access to the client (`is_moburst_staff() and can_access_client(p_client)`), then a running check: the step is `running` with `attempted_at` in the last 30 minutes, or `waiting` for `in_progress` with `next_attempt_at` in the last 30 minutes or later. Then `perform lifecycle_request(p_client, 'design_refs')`.
- The cost stays under the client with the existing feature label `brand.references`, as the weekly check records it.
- The card: the button in the heading's actions with an info tip on its cost. After a press it reads the step again and keeps reading until the check has run, the same way it does after a Keep.

## Timing

The daily lifecycle run is at 07:15 UTC and `decide` (`_shared/lifecycle/policy.ts`) asked for a full refresh period since `done_at`. Moburst's check finished on 9 Dec at 07:18:02, so on 16 Dec at 07:15 it was 3 minutes short and waited a day. A refresh, a recheck and a retry now count as due within a tenth of their period, at most 12 hours, before the mark: with a daily run, the run closest to the mark takes it.

## Left to the builder

Exact layout of the button and the info tip, within the card's heading.
