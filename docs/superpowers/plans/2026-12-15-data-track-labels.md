# Name the controls of the post dialog and the person page: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A click on a control in the calendar post dialog or on the Thought leadership person page is recorded with the control's name, so "181 presses in the post dialog" can be read as which presses.

**Architecture:** Telemetry already records `label` from a `data-track` attribute on the clicked element and records nothing readable from visible text, on purpose (client names). No component sets it. This adds a fixed, static name to each control in the two places, and a guard test that fails for a control without one, so a new control gets named when it is added.

**Tech Stack:** React, the TypeScript compiler API (as `src/test/buttons/disabledReason.test.ts` uses), vitest.

**Spec:** QA report of 15 Dec 2026, T1. Rule in `src/lib/telemetry.ts` (autocapture): only hand-named controls contribute a readable label.

## Global Constraints

- A name is a lowercase dotted literal in the form `post.copy.save` (post dialog) or `person.extend` (person page). Never built from data: no template strings, no client or piece names.
- Controls that are disabled placeholders (a bare `disabled` attribute) cannot be clicked and need none.
- Tests first, watched failing on CI. Nothing runs on the owner's laptop.

## Causes (systematic-debugging, phase 1)

`telemetry.ts:222-249` reads `data-track`; `grep data-track src` finds no component that sets it. The click record then holds tag, role and `in_dialog` only, so every press in the dialog lands in one bucket.

## Review Focus

- A name is never built from client data.
- The same action reached by two paths (Mark as posted as a button and as a menu item) keeps one name per path, so the path can be told apart.
- Names reach the DOM through `Button`, `HeldButton`, the menu items and the plain buttons.

### Task 1: the guard and the names
Files: modify `src/components/reports/calendar/{PostPanel,PostDesign,CopyEditor,NoteBox,DesignProgressCard}.tsx`, `src/pages/ThoughtLeadershipPerson.tsx`, `src/components/thought-leadership/PieceActions.tsx`. Test: `src/test/telemetry/namedControls.test.tsx`.
- [ ] Failing guard over those seven files; a checker unit test; a DOM test that `data-track` reaches the element.
- [ ] Name every control; green.
