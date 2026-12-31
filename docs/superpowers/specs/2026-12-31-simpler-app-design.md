# Simpler Socialytics: onboarding, clutter, unused code, open findings, design status bar

Approved by Lital on 31 Dec 2026 ("Build it all"), with the design status bar added the same morning from the social team's request.

## Why
Almost everything about a client is filled in by the system, yet setup shows seven tabs and 316 controls, and a new client is offered all of them. Other pages repeat figures, lists and buttons. Two retired systems still run or ship. The design status is lost as soon as a person leaves the client's calendar.

## Goals
- Adding a client takes a name and a website.
- Setup shows what matters first and keeps the rest one press away.
- Each figure, list and action appears once on a page.
- No retired system runs, and no dead code ships.
- A person always knows where the designs they asked for stand.

## Not in this work
- The calendar's controls and layout stay as they are, apart from the status bar.
- No client data is deleted. Leftover tables stay; dropping them needs its own yes.
- How designs are made.
- Merging the voice preset, brand notes and client notes into one field, and merging the two logo stores: both change what the writers and designers read, so they are separate work.

## Rules that hold
- A value a person set is never overwritten, and the setup page never tells staff to set something up.
- Settings that move keep their behavior and their place in the database.
- The owner's earlier decisions stay: Sync from Sprout, the dashboard overview, Performance and its Analytics link, the report's organic line, week planning, approval links, sharing Facebook and Instagram, "Check posts now".
- Nothing a client sees names Sprout, AI, a model or a prompt.
- Buttons follow CLAUDE.md. Each page with buttons keeps its press-every-button test.

## 1. Onboarding
**Add client** (`/clients/new/setup`, same address): one card with Name, Website, one optional strategy or brand document, and Add client. The duplicate-brand check and its link stay. After saving, the client's setup opens.

**Setup, four tabs**
| Tab | Holds |
|---|---|
| Basics | Name, website, logo, social accounts, monthly report switches |
| Brand and copy | Strategy document, brief, pillars, keywords, brand notes, client notes, learned writing preferences, reference posts and uploaded references |
| Competitors | The three with Replace, and the notes |
| Advanced | Time zone, platforms, regions, languages, brand identity, voice preset, posts per week, look-back, trends, logo placement, learned design preferences, public profiles, Facebook and Instagram sharing, Claude project, Thought leadership switch |

- Nothing sits above the tabs. Old `?tab=` links open the tab that now holds their content.
- Social accounts show the connected ones; the full list opens with Change.
- Gone from the page: the brand book link and file, the Logo source line, the design style card, and the header's report button.
- One Save in the header. The competitor editor and logo placement keep their own Save, as now.

## 2. Design status bar
**Today:** the status is loaded inside one client's calendar, so it goes away on every other page and on another client's calendar, and each post has its own card.

**New:** one bar, bottom right, on every signed-in page, for everything the signed-in person asked for on any client.
- Closed up, it is one line: "3 designs in progress" or "2 of 3 designs ready", with a progress line, an arrow to open the list and an X.
- Opened, it lists each design (client, post, stage, Open). A week being designed is one row. The list scrolls inside the bar.
- It starts closed up and remembers the person's choice.
- X hides it, also while designs are running. It comes back when the person asks for another design.
- It stays until every design has ended, then 30 minutes more so the result is seen.
- It stays on screen over an open post panel, and pressing it does not close the panel.
- Open goes to the post's Design tab from any page.

**Approaches:** (a) keep the calendar's cards and copy them to other pages: every page would load them, and they still would not follow the person across clients. (b) One bar at app level, reading by person: chosen. The database already allows it, so nothing changes on the server. (c) Browser notifications: need a permission and are not visible in the app.

## 3. Clutter
- **Menu:** API, User analytics and Settings move into the account menu. The "Navigation" label and the always-green dot go.
- **Strategy and Analytics:** the menu opens the last client viewed, with a client switcher on the page. With no last client, the index shows.
- **Monthly report:** the period chart and "In this report" go; one top posts list with a sort; the Content ideas tab becomes a link to the calendar for reports since 19 Oct.
- **Analytics:** each figure once, with its month-over-month change; the market and language badges, reports count, repeated takeaway and history go.
- **Dashboard:** four tiles become one line; one setup link and one competitors link per client card; the greeting shows on the Dashboard only.
- **Competitive:** mood boards join the top posts; one main button plus a menu; the same name everywhere ("Competitive report", "Edit competitors").
- **Report lists and run pages:** "Open report", "All runs", Duration and Tracking go; status shows only when a report is not ready; run pages keep the form.
- **Settings and small repeats:** the fixed "Connected" card and doubled empty texts go.

## 4. Open findings
1. No client sees the word Sprout on the Schedule tab.
2. Share of voice is not stated when no competitor posted.
3. Missing pictures in competitive reports.
4. Upcoming dates: a country the source does not know is skipped, not failed.
5. Buzznow's logo: needs a file from Lital; a dead logo link must not block the step.
6. Doubled "per 1,000 followers", raw "short_video", the cut-off tile.
7. Costs of 28 Dec with no client.

## 5. Unused code
- The creative-plan engine: `advance-creative-plan` and its schedule, `agent-brief`, `get-creative-plan`, and what only they use. The schedule is removed first, by a migration.
- The n8n report fallback: `update-report`, `update-competitive-report`, `competitive-owned-source`, `trigger-scheduled-reports`, and the n8n branches. `n8n/` stays, since tests compare against it.
- Dead exports, unused packages, unused files, outdated documents.

## Release order
Strategy fix, onboarding, status bar, findings, clutter, removal. Each is pushed to main, tested on GitHub, released, then checked live. One fresh review covers the whole range.
