# Setup guards and reasons for greyed controls: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Client Setup warns before leaving with edits saved nowhere yet, and four controls that sit greyed say why.

**Architecture:** The two Setup children that keep their own Save report whether they hold unsaved edits through an optional `onDirtyChange(dirty: boolean)` prop. `ClientSetup` folds both into its leave guard and adds a `beforeunload` guard. The greyed controls get a `why` line (the app's tooltip plus screen reader line).

**Tech Stack:** React, Testing Library, vitest.

**Spec:** QA report of 15 Dec 2026: S3, S4, TL6, TL10.

## Global Constraints

- Client-facing copy: no developer words, no ids. Competitors and Setup are staff pages.
- Tests first, watched failing on CI. Nothing runs on the owner's laptop.
- `src/test/competitorEditor.test.tsx` pinned "with nothing said about it" for the read-only editor. S4 reverses that on purpose: the QA pass found every control greyed with no word. The test changes with it.

## Causes (systematic-debugging, phase 1)

- **S3** `ClientSetup.tsx:299-301`: `dirty = fieldsChanged || profilesChanged`. `CompetitorEditor` (`changed`, its own Save) and `DesignSettingsCard` (`dirty`, its own Save) keep unsaved state the page cannot see. `leave()` and the header Save read only `dirty`. No `beforeunload` exists.
- **S4** `CompetitorEditor.tsx:177`: `busy = readonly || ...`. Every control uses `disabled={busy}` with no `why`; the guard test passes because the identifier is named `busy`.
- **TL6** `ThoughtLeadershipPerson.tsx:215-220`: `plan` is null until the pieces and the post count are read, and `extendWhy` has no branch for that, so the button is greyed silently, and for good when the read fails.
- **TL10** `PieceActions.tsx:207`: Approve is disabled while `piece.image_source === "pending"`, with no `why`.

## Review Focus

- A page with no unsaved edit anywhere still leaves without a question.
- The header Save keeps "Nothing has changed yet." when nothing is unsaved anywhere, and points to the child's own Save when a child holds edits.
- A child that unmounts (tab change) clears its flag, so a stale "unsaved" never blocks leaving.
- Approve with a busy action in flight keeps its old behaviour (no reason line needed).

### Task 1: S3 (ClientSetup, CompetitorEditor, DesignSettingsCard)
Files: modify `src/pages/ClientSetup.tsx`, `src/components/clients/CompetitorEditor.tsx`, `src/components/onboarding/DesignSettingsCard.tsx`. Test: `src/test/clientSetup.otherSaves.test.tsx`.
- [ ] Failing tests (stubs call `onDirtyChange(true)`): leave asks; header Save says where the edits go; `beforeunload` is cancelled; no dialog when clean; unmount clears.
- [ ] Implement; green.

### Task 2: S4, TL6, TL10
Files: modify `CompetitorEditor.tsx`, `ThoughtLeadershipPerson.tsx`, `PieceActions.tsx`. Tests: edit `competitorEditor.test.tsx`, `thoughtLeadership/personPage.test.tsx`, `thoughtLeadership/pieceEditor.test.tsx`, and `fakeDb.ts` (a `failing` set for a read that errors).
- [ ] Failing tests; implement; green.
