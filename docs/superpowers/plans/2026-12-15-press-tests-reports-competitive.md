# Press tests for the report and competitive pages: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every enabled button on seven pages is pressed by the button harness, once with a backend that never answers and once with one that refuses, so a press that shows nothing or hides a refusal fails CI.

**Architecture:** One `*.buttons.test.tsx` per page in `src/test/buttons/`, on the shared `fakeBackend`, `harness` and `pressEvery`. Each file mocks the auth hook, toasts, the layout and the supabase client the way `allReports.buttons.test.tsx` does, and seeds the tables its page reads.

**Tech Stack:** vitest, Testing Library, the existing button harness.

**Spec:** CLAUDE.md, "Buttons": a new page with buttons gets one `pressEvery` test.

## Global Constraints

- Tests only. A press the harness reports as silent, unannounced or unsaid is a finding about the page: fix the page, or say in the PR why a press is quiet on purpose (the owner's list: the PDF that did not open, the deck request, Regenerate visual, a dismissed trend).
- Pages: ReportView, ReportHistory, Analytics, CompetitiveReportView, CompetitiveRun, CompetitiveIndex, CompetitiveReportHistory.

## Review Focus

- A page whose seed leaves out the section with buttons (the test then proves nothing): each file's seed names the sections it reaches.
- A harness failure that is a flaw in the fake (a read the fake cannot answer) and not a finding about the page.

### Task 1: seven press tests
Files: create `src/test/buttons/{reportView,reportHistory,analytics,competitiveReportView,competitiveRun,competitiveIndex,competitiveReportHistory}.buttons.test.tsx`.
- [ ] Write the seven files; run on CI; read each failure as a finding or a seed gap.
- [ ] Fix findings in the pages (own commits), seed gaps in the tests; green.
