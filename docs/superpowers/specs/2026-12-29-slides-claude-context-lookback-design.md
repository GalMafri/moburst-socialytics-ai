# Google Slides decks on the 2026 template, client context from Claude, how far back posts count

Approved by Lital on 29 Dec 2026 ("yes and for strategy decks we want to also retire gamma for the monthly reports and allow the team to export to google slides (for all report types) using the same template, otherwise fine"). It closes the three open promises from the 23 Dec social sync with Neria and Sinéad.

## 1. Decks

**What people get.** Moburst staff press "Google Slides deck" on a strategy, a monthly report or a competitive report and get an editable deck on Hagar's "Moburst Decks - Master Template | 2026". Gamma is no longer called.

- The cover is the astronaut, with the Moburst logo, the client's name in the title and one line under it (`Monthly social report · Nov 1 to 30, 2026`). There is no client logo: the new cover has no place for one.
- A strategy opens its section with the yellow Strategy cover and uses the strategy frame. Reports use the Organic Awareness cover and frame.
- Every deck ends on the rocket slide with "Thank you".
- Text sits in the template's cards (title, hairline, text, glow), with the template's sizes only. Long text spreads over more, wider cards and never gets a smaller font. One item per line, no bullet characters.
- Charts sit on a white card inside the rounded container.
- Decks already made stay as they are. Gamma links already on reports still open.

**Monthly report deck:** cover, Organic cover, at a glance (the period's figures against the previous period), what happened (summary and insights), this period against the previous one (chart), platforms (chart and one card each), top posts (linked), content pillars, against competitors, industry trends, next steps, close. A section with nothing to say is left out. A report with no figures has no figure slides.

**Competitive report deck:** cover, Organic cover, summary, how the field compares (chart), audience (chart), gaps to fill, content that works (linked examples), company by company, posting times, close. Gaps the team turned down are left out and the team's edits are used, as on the page.

A report deck says what the report page says: it is read through the same shared functions (`shownSocial`, `shownCompetitive`, the team's verdicts and edits), and no model is called.

**How it works.** The deck code leaves `run-scheduled-jobs`, which has no room left under the upload limit, for its own function, `deck-jobs`. The template is no longer a .pptx: the code draws one template presentation through the Slides API from the measured geometry (Google's default rounded corner is the template's own), once per version, in ai@moburst.com's Drive. Each deck is a copy of it, filled as today. The artwork is served from the app at `/deck/`.

A report's decks are kept in a new table, `report_slides`, staff only, asked for with `report_slides_request`. Each deck is shared as editor with the person who asked, with no Google email, as strategy decks are.

**Approaches weighed.** Copying Hagar's file directly: the app's Google permission covers only files it made. Rebuilding the .pptx: a script on a laptop and a manual upload for every change. Drawing it through the API: chosen, nothing to upload.

**Gamma retired.** The monthly run has no deck step, no Gamma key, no deck warnings and stores no `gamma_url`; the `report_deck` job and `rebuild_report_decks` admin mode are removed. The public API keeps its `deck` field (null on new reports). Gamma stays in the shared cost registry, so past costs still read.

## 2. Client context from Claude projects

Claude lets no outside app read a person's projects, so the person's Claude sends them.

- Client setup, Brief, "Claude project" has one message to copy, the same for every client. Pasted in a client's Claude project, it finds the client in Socialytics (asks when unsure), saves the project's instructions, files and memory as client notes, marks a file it could read only in part as "partial", and sets up a weekly send of anything new.
- The weekly send needs Claude's newer projects (a Claude owner turns on "Project coordinator", the person upgrades each project; a shared project cannot be upgraded). Without it, paste the message again when something changes.
- The same place shows when context last arrived from Claude and who sent it.

## 3. How far back past posts count

- A setting per client: 1, 2, 3, 6 or 12 months, 3 to start (today's 90 days). Staff only, next to the automatic artwork.
- It covers writing style, emojis, example posts and artwork, still learned per platform. Performance figures stay on 90 days.
- Writing style reads 25 posts per platform. They are spread evenly over the chosen period.
- Changing it re-reads the posts right away. A voice read has cost about $0.10; artwork costs a little more, and a longer period more again.

## Rules

Words a client can see never say AI, prompt or model. A failed deck request simply leaves the button (Lital's earlier choice). No API route or connector tool changes.
