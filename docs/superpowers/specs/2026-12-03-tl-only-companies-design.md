# Thought leadership for companies that buy only thought leadership

3 Dec 2026. Owner: Lital.

## Why

Uproar wants to test Thought Leadership (TL) as an upsell for Wendover Housing Partners: content for its president, Jonathan Wolf. Moburst does not run Wendover's socials. Lital: "i don't want to have to setup a client if they only have TL as a service like in this case, where we don't do their socials but we might do their TL", and "it should be able to identify an existing client TL if it exists and if not, set it up with that guardrail". Also: "the TL feature should support clients without Sprout ofc". Nothing is posted as anyone.

## Goals

- From the Thought Leadership page, staff add a company in one short dialog: name, website, optional LinkedIn company page.
- The dialog first finds an existing client (active or archived) by website domain, LinkedIn company page or name, and offers it before allowing a new one.
- A company that only buys TL is a TL-only client: everything social skips it (calendar, reports, analytics, competitive, strategy, Sprout onboarding and sync, the nightly social reads, trends, designs). It shows under Thought Leadership only.
- TL works with no Sprout account and no social setup.

## Non-goals

- Company-page content that features the person (asked by Uproar; Lital did not decide it yet). Later step.
- Posting. Direct LinkedIn posting stays switched off.
- Turning a TL-only client into a social client, from this dialog or from client setup. For now that is a database change (`clients.tl_only = false`), made by the team; a screen for it is a later build.

## Anti-goals

- A TL-only client appearing in any social screen, social sweep or paid social run.
- Creating a duplicate of a client that already exists.
- Spend starting on its own: a new or restored company starts with TL spend off, as today.

## Approaches

1. **A TL-only kind of client (picked by Lital).** A `clients.tl_only` flag. The dialog creates or reuses a client row; everything social skips flagged rows.
2. A separate TL accounts table outside clients. Rejected: every TL table, cost record and access rule hangs off clients; a large rewrite for the same result.
3. Infer TL-only from missing social setup, like strategy-only. Rejected: a half-onboarded social client would be misread as TL-only.

## Behaviour

- **Find** (`company.find`, staff): normalises the website to its domain, the LinkedIn company page to its slug and the name to lowercase words; returns up to 5 clients that match any of them, with name, website, archived or not, TL-only or not, TL on or not.
- **Add** (`company.add`, staff):
  - an existing active client: TL is switched on, by an admin only (as the client's own switch); nothing else changes (a social client stays a social client);
  - an existing archived client: restored as TL-only with TL on. Its brand data is kept and used by TL. Bringing back socials is a separate decision in client setup;
  - nothing picked: a new TL-only client with the name and website, TL on, spend off. If a match exists and the caller did not pick it, the server refuses and returns the matches (no duplicates by accident).
- **Guardrail**: every place that lists clients for social work excludes `tl_only` clients. The Thought Leadership page shows them. Switching TL-only off is a database change for now (see Non-goals). An archived client brought back as TL-only keeps its report schedules paused.

## Decided by the builder (Claude), open to correction

- Staff (admin or moburst_user) may find and add companies; only admins switch spend, as today.
- Matching is exact on domain and LinkedIn slug, and on name when one normalised name contains the other.
- An archived client restored through TL becomes TL-only.
