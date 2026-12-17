# Designs carry real words, and video text sits true

Date: 17 Dec 2026. Approach approved by the owner in chat ("Yes, lift it").

## Why

Every client's static designs come out with empty cards, and the 25 Dec Moburst video (request 01339314, made in the app on 17 Dec) shows empty glowing tiles, an off-centre headline, and a headline that is hard to read over bright footage.

The design path still works the way it was built on 13 Oct (3eb74e74): the image model draws the whole post from the client's own scraped posts, the app puts the client's logo file where the drawn logo was, and the words are read back and checked. One rule breaks it. The planner is told the picture "holds no lettering, numbers, signs, screens with writing" (`_shared/canva/options.ts`, `plannerPrompt` and `carouselPlannerPrompt`), so the only words a design may carry are its headline. Most clients' posts are built from cards that carry words (an AI answer, a table of figures, a quote, a list). The model copies those cards from the references and must leave them empty. #212 then told it not to draw empty cards either, which contradicts the first rule. Video footage has the same rule (`sceneLettering`), which is where the empty tiles come from.

A 17 Nov change (49faf3bc) let a design carry labels and was undone 1.5 hours later (7cfdfc7d) with no reason recorded. Its parsing and limits are prior art for this design.

## Goals

1. A still or carousel slide may carry, beyond its headline, the words its cards, list, figures or quote hold, as the client's chosen posts do. The planner writes them from the post's copy and the calendar's planned visual only.
2. Every word on a finished still is checked: the words read back are the headline and the planned words, each exactly, and nothing else. A design that fails is made again within today's limits.
3. No empty card, panel, screen or tile in a still or in video footage.
4. A video headline sits on the frame's centre line.
5. A video headline is readable over bright footage, and the final check catches it when it is not.
6. Works for every client, with no client named in code.

## Non-goals

- Words inside video footage. The clip model cannot keep lettering steady from frame to frame (why it was removed on 11 Nov, 2594bd2e). Video words stay set by code; footage gets no empty surfaces instead.
- Changing how the logo is placed. Moburst's oversized logo comes from a size set by hand on 13 Oct; clearing that one setting is a production data change the owner decides apart from this build.
- Third-party design tools. Everything stays on the client's own scraped posts.
- The two set-aside features (multi-post planning, carousel orientation).

## Anti-goals

- Any invented fact, figure, name or quote in a design's words. Words come from the post's copy or the planned visual.
- A finished design whose words were not all read back exactly.
- More paid tries per design than today.

## Approaches

1. **Planner writes the card words, the image model draws them, the existing read-back checks them (chosen).** Keeps the October architecture the owner wants: the client's own posts drive layout and type. Costs a redraw when the model misspells a word, within today's try limit.
2. Keep pictures wordless and set card words by code on top. Rejected: the app would have to know where each card is, which is the template route the owner has called old.
3. Keep the headline-only rule and only ban empty cards harder. Rejected: this is #212, which already failed.

## The design

### Stills and carousels

- `Slide` gains `words?: string[]`: the pieces of text beyond the headline, each one card's, list item's, figure's or quote's text. Limits from 49faf3bc: at most 6 pieces, 8 words each, 45 words on a design with its headline. A reply over a limit keeps the option with its headline only and no cards.
- Planner prompts (`plannerPrompt`, `carouselPlannerPrompt`): the headline-only sentence is replaced. The picture may hold the cards, panels, screens and lists the chosen posts hold; each one carries one of `words`; words come only from the copy or the planned visual. No logos, no brand names, no people, as today. `NO_BLANK_SURFACES` stays, and `asksForBlankSurface` stays as the parse guard.
- The image model's prompt gets the words with the headline, to be drawn as the chosen posts set such text.
- Read-back (`postReadPrompt`, `readingFails`): the post's own lines must equal the headline and the planned words, each piece exactly, in any order, with nothing extra. Lettering on objects is checked as today.

### Video

- Text margins are symmetric: left and right both take the larger of the two (`_shared/video/formats.ts`, `SAFE`), so a centred headline is centred on the frame.
- Footage briefs get the empty-surface guard and `NO_BLANK_SURFACES`.
- Readability: find why the final check passed the 4-second frame of 01339314, fix that cause, and test it with that frame. Cause not confirmed yet.
- Font: confirm which face the 01339314 headline used against Moburst's video text style; fix if it fell back. Cause not confirmed yet.

## Proof

After release: one still, one carousel and one video made in the app for at least two clients, each looked at at full size, before anything is called fixed.

## Left to the builder

Names, file split, and the exact prompt wording within the rules above.
