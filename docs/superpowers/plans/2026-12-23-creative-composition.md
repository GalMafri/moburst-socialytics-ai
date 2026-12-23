# Socialytics creative composition implementation plan

> **For agentic workers** Use Superpowers executing-plans, test-driven development and independent parallel tasks.

**Goal** Prevent the live copy, composition and logo failures before new renders.

**Architecture** Compose bounded, structured inputs in existing TypeScript functions and render deterministic elements in the existing picture and video workers. Keep unmarked jobs compatible.

**Tech stack** TypeScript, Deno, Vitest, React, FFmpeg and the existing Node picture service.

**Spec** docs/superpowers/specs/2026-12-23-creative-composition.md

## Global constraints
Preserve source copy, primary logo, team alternate eligibility, user preference for no logo or text, paid order limits, client data and old jobs. Use the four live case inputs locally without ordering new media. Commit only owned files.

### Video direction and words
- [x] Reproduce the lost illustrated style and paraphrased payoff in a failing Vitest case using PrepSmart's brief. Check default prompts and intentional no-text jobs.
- [x] Use a dedicated video brief module in the request and job path in _shared/canva/jobs.ts and a matching _shared/video/clip.ts opening prompt. Pass title_sequence true only for new generated two-part hooks. Verify that quote and medium survive through assembly inputs.
- [x] Run the video planning and job tests, type-check and commit.

### Timed titles
- [x] Test the new title_sequence input in video-worker and _shared/video/compose.ts with sequential text, end cards, safe margins and a single clip order. Confirm failures first.
- [x] Render the two title parts independently, position for their actual boxes and schedule distinct intervals in the existing assembly. Run focused worker and FFmpeg script tests. Commit.

### Static copy
- [x] Reproduce duplicated text in DermaAngel and confirm Twos labels stay intact. Run the failing test first.
- [x] Normalize static and carousel copy in _shared/canva/options.ts. Preserve unique labels and the semantic content. Keep the layout instructions consistent. Re-run tests and commit.

### Local logo protection
- [x] Reproduce EPIC failures and protect valid Twos backgrounds in the existing slot and finish pipeline. Run failing tests first.
- [x] Use the original logo when no stamp succeeds on the current ground and the locally adjusted ground passes. Make the treatment feathered, preserve the mark and pixels away from it and retain all cleanliness checks. Test, type-check and commit.

### Integration
- [ ] Review each diff, replay all four cases using real inputs, check builds, test the assembled video transitions without a new clip order, push main, redeploy updated edge functions via Lovable and verify the published site and CI.
