# Thought leadership: company pages

Approved by Lital, 8 Dec 2026 ("Yes, build it").

## Why
Uproar asked for Wendover Housing Partners: "smart, forward-thinking content on the company page (being seen as a leader in multi-family affordable housing and issues related to affordable housing) and feature Jonathan as a thought leader on both the corporate page and his personal page." Thought leadership wrote only for people, in the first person. A company that buys only thought leadership has no social calendar either, so its company page had no content at all.

## What
A LinkedIn company page becomes a voice on the company's Thought leadership page, next to its people, using the same read, learn, plan, draft, check and photo steps.

- **Add:** the Add dialog takes a LinkedIn profile or a company page address. A `/company/<slug>` address adds a page (`tl_people.kind = 'page'`).
- **Read:** a page's posts come from `harvestapi/linkedin-company-posts` (already on the account). No profile read: the page's name and logo come from its posts.
- **Learn:** the voice is the company's own ("we"), learned from its posts; topics are what the company should lead on, never its services.
- **Plan:** pieces are the company's view. The plan may build up to a third of its pieces on a post by one of the company's people (Jonathan), so the page features them.
- **Draft and check:** written as the company ("we"). A piece that features a person credits the view to them by name and role and quotes only words from their post. The check judges it as a company page post.
- **Screens:** a page shows "Company page" where a person shows their role; it has no "Link to an account", so it never offers direct posting. Posting stays manual after a person approves.

## Not in this change
Posting to a company page directly; reading the page's profile (about, follower count); images made differently for pages.

## Approaches considered
1. Build pages into thought leadership (chosen): one pipeline for people and pages, works for every company.
2. Hand-written examples outside the app: fast, but a one-off.
3. Turning on the social calendar for TL-only companies: needs full onboarding and Sprout, far more than asked.
