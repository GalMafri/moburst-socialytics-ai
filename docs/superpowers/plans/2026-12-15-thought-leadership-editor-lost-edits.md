# Thought leadership editor: no lost edits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person editing a thought-leadership piece can Save after an image change, is told when someone else changed the words, and is asked before closing the workspace with unsaved edits.

**Architecture:** One small hook, `useEditSession` (`src/components/thought-leadership/editSession.ts`), owns "editing", the version the editor opened on, and whether the typed text differs from what was opened. Both editors (`PieceEditor`, `ArticleEditor`) use it and report unsaved text to the person page through an optional `onUnsaved` prop. The person page asks through `ConfirmDialog` before it closes the workspace.

**Tech Stack:** React, TanStack Query, Radix dialogs, vitest and Testing Library.

**Spec:** `qa-report-2026-12-15.md`, findings TL1 and TL2 (QA report in the shared notes folder).

## Root cause

TL1: `startEdit` stores `piece.current_version_id` once. `piece.edit` answers 409 unless the sent version is the current one (`supabase/functions/thought-leadership/actions/pieces.ts:183`, rule from QA 8 Dec 2026 A8-02, which must stay: never write over someone else's newer words). An image upload or an image job sets a new current version while the text is unchanged, so every later Save is refused and nothing in the editor says why or recovers.

TL2: `ThoughtLeadershipPerson.tsx` closes the workspace on any `onOpenChange(false)` (Esc, a click outside, the close button). The typed text is local state of the editor, which unmounts.

## Global Constraints

- The server's stale-version refusal stays as it is. Only the client changes.
- Existing test "saves against the version the editor opened on, even after the piece moved on" (text changed by someone else) must still pass: a version change with different text keeps the old base.
- Plain words in copy, no em dashes, no spaced hyphens.
- Tests run on GitHub CI only, nothing on the laptop.

## Review Focus

- Piece moved on with the same text but the person has typed: the base follows, the typed text is kept.
- Piece moved on with different text: base stays, a status line tells the person, Save is still refused by the server.
- Edit opened and nothing typed, then Esc: closes at once, no question.
- Typed then Esc: question appears, "Keep editing" keeps the text, "Discard changes" closes.
- Cancel (explicit) still discards without a question.
- Browser Back is not covered (the router is `BrowserRouter`, no blocker available). Stated in the PR.

---

### Task 1: `useEditSession` and the two editors

**Files:**
- Create: `src/components/thought-leadership/editSession.ts`
- Modify: `src/components/thought-leadership/PieceEditor.tsx`, `src/components/thought-leadership/ArticleEditor.tsx`
- Test: `src/test/thoughtLeadership/pieceEditor.test.tsx`, `src/test/thoughtLeadership/articleEditor.test.tsx`

**Interfaces:**
- Produces: `useEditSession(piece: TlPiece, textOf: (p: TlPiece) => string, current: string, onUnsaved?: (unsaved: boolean) => void): { editing: boolean; base: string | null; changedByOthers: boolean; begin: () => void; end: () => void }`
- Produces: `postText(p)`, `articleText(p)` helpers and `EditorProps.onUnsaved?: (unsaved: boolean) => void`.

- [ ] Write the failing tests (see test files): image-only change keeps Save working, a changed text shows a status line, `onUnsaved` reports typing and clears on Cancel.
- [ ] Watch them fail on CI.
- [ ] Implement the hook; rebase `base` when the piece's version moved and its text equals the text opened on; `moved` is true when the version moved and the text differs; report `onUnsaved(editing && current !== opened)` and `false` on unmount.
- [ ] Show the `moved` line in both editors above the fields.

### Task 2: Ask before closing with unsaved edits

**Files:**
- Modify: `src/pages/ThoughtLeadershipPerson.tsx`
- Test: `src/test/thoughtLeadership/personPage.closeWithEdits.test.tsx`

- [ ] Write the failing page test (Esc with typed text asks; Keep editing keeps it; Discard changes closes; Esc with nothing typed closes at once).
- [ ] Implement: `unsaved` state, `onUnsaved` passed to both editors, `onOpenChange` asks through `ConfirmDialog` (title "Discard your changes?", confirm label "Discard changes", cancel is the dialog's own Cancel, so name the keep button through the description and keep Cancel).
- [ ] Watch green on CI, then review, PR, merge, deploy site.
