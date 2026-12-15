# Satellite week: one article per subject

## Why
The Social Strategy Hub pilot week (21 Dec 2026) got two posts on the same subject: "Instagram Reels: 2026 Brand Storytelling Secrets" (22 Dec) and "Instagram Reels: Mastering 2026 Engagement Metrics" (23 Dec). The article picker (`pickArticles`, `_shared/satellite/articles.ts`) ranks a site's recent articles by 14-day sessions plus a freshness bonus and takes the top ones. It never compares their subjects, and the planner must write one post per article it is given, so it cannot avoid the repeat.

## Goal
A week's articles cover different subjects whenever the site has enough articles to do so, and stay off the subjects the site posted about in the last 60 days when it can.

## Non-goals
- No change to the ranking itself, the prompt, the API or the screens.
- No AI call to judge topics.
- Video for Satellite sites (a separate scope decision).

## Anti-goals
- A week with fewer posts than before. When too few distinct subjects exist, the picker fills the week from the rest, in rank order, as it does today.
- A different result on two runs with the same input.

## The rule (owner's call, approved by "don't wait for my approvals", 15 Dec)
- Two titles share a subject when their lead phrases before a colon are the same, or when they share two or more key words.
- Key words: lowercase letters and digits, three characters or more, not a filler word, not only digits (years), and not a word in more than half of the candidate titles when there are four or more candidates (a site's own vocabulary, such as "social" on a social media site). Text before a colon is a lead phrase only when it has a key word, so a year or a clock time is not one. Accents are compared in one form (NFC). A lead phrase is compared whole, site words included, so "Social Media: X" and "Social Media: Y" are one subject.
- The picker fills the week in three passes over the ranked list: articles whose subject is new to the week and to the titles posted in the last 60 days, then articles new to the week only, then the rest. Each pass keeps rank order. (Changed after review: one waiting list could still put two same-subject articles in a week when recent titles held back several.)

## Approaches considered
1. **Fixed subject rule in the picker (chosen).** Free, the same answer every time, easy to test. Can miss two titles that say the same thing in different words.
2. **Ask the planner to choose distinct subjects from spare articles.** Understands meaning, but costs a little each week, varies between runs, and needs the planner's "one post per article" rule and the parser to change.
3. **One article per category.** Satellite categories are broad (a whole site can be one category), so it would drop good articles and still miss the repeat.

## Left to the builder
The filler word list and the helper names.
