// UI pass, 2 Dec 2026 (Lital: "weird cut off text and pop ups throughout the
// app"). The calendar's cards, panel and dialogs cut words people need to read
// (a pillar, a reason's evidence, a plan's status line, a client's name, a
// post's copy) with an ellipsis, and its dialogs had no height limit, so at
// 1280x800 or on a phone their buttons sat below the window with no way to
// scroll to them. This scans the calendar's own files: no class that cuts text,
// and every dialog keeps its actions in the shared DialogFooter, which the
// shared pop-up (#107) pins to the bottom of a body that scrolls inside the
// window.

import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..", "..", "..");
const FILES = [
  "src/pages/CalendarIndex.tsx",
  "src/pages/ClientCalendar.tsx",
  "src/components/calendar/AllClientsWeek.tsx",
  "src/components/calendar/CalendarHeaderControls.tsx",
  "src/components/calendar/CalendarPostActions.tsx",
  "src/components/calendar/DesignWeekButton.tsx",
  "src/components/calendar/NewPostDialog.tsx",
  "src/components/calendar/PostReason.tsx",
  "src/components/calendar/WeekPlanControls.tsx",
  "src/components/reports/calendar/CalendarKanban.tsx",
  "src/components/reports/calendar/CopyEditor.tsx",
  "src/components/reports/calendar/DesignRequestsDock.tsx",
  "src/components/reports/calendar/NoteBox.tsx",
  "src/components/reports/calendar/PostCard.tsx",
  "src/components/reports/calendar/PostDesign.tsx",
  "src/components/reports/calendar/PostPanel.tsx",
  "src/components/reports/calendar/StoryCard.tsx",
  "src/components/reports/SchedulePostModal.tsx",
];
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("the calendar's screens", () => {
  it("cut no text with truncate or line-clamp", () => {
    const hits = FILES.flatMap((path) =>
      read(path)
        .split("\n")
        .map((line, i) => ({ line, i }))
        // Comments may name the classes; only class strings count.
        .filter(({ line }) => !/^\s*(\/\/|\*|\{\/\*)/.test(line))
        // Dec 2026 design pass: a board card clamps its copy to three lines (the full text is in the post's panel).
        // Only those two paragraphs may; the pillar, reasons and everything else stay whole.
        .filter(({ line }) => !/data-testid="(post|story)-card-copy"/.test(line))
        .filter(({ line }) => /["'`\s]truncate["'`\s]|\bline-clamp-\d/.test(line))
        .map(({ i, line }) => `${path}:${i + 1}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it("keep every dialog's actions in the shared, pinned footer", () => {
    const loose = FILES.flatMap((path) => {
      const text = read(path);
      return Array.from(text.matchAll(/<DialogContent\b[^>]*>([\s\S]*?)<\/DialogContent>/g))
        // A full-size preview is only an image, sized to the window already.
        .filter((m) => !/max-h-\[88vh\]|aria-label="Full-size/.test(m[1]))
        .filter((m) => !/<DialogFooter\b/.test(m[1]))
        .map((m) => `${path}: ${m[0].slice(0, 80)}`);
    });
    expect(loose).toEqual([]);
  });
});
