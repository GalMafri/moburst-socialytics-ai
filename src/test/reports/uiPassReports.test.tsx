// The UI pass of 2 Dec 2026 on the monthly report, the competitive screens and
// the strategy (Lital: "a lot of ui issues and walls of text and weird cut off
// text and pop ups throughout the app"). What people must read is never cut
// off, model-written passages arrive as short paragraphs, the comparison grid
// fits the window, and the edit sheet and suggestion dialog keep their buttons
// in view.
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "fs";
import { join } from "path";
import { PostCaption } from "@/components/reports/PostCaption";
import { BasedOn } from "@/components/reports/BasedOn";
import { TextLines } from "@/components/strategy/TextLines";

afterEach(cleanup);

const source = (path: string) => readFileSync(join(__dirname, "..", "..", "..", path), "utf8");

const LONG_CAPTION =
  "Our new office in Tel Aviv is open. After two years of planning we finally moved the whole team into one place, with room for the studio, the podcast booth and the client lounge. Thank you to everyone who helped us get here, and come say hello next week at the open house.";

describe("PostCaption", () => {
  it("shows a short caption whole, with no clamp and no toggle", () => {
    const { container } = render(<PostCaption text="New office, who dis?" />);
    expect(container.textContent).toBe("New office, who dis?");
    expect(container.innerHTML).not.toMatch(/line-clamp|truncate/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps every word of a long caption on the page and opens it with one press", () => {
    render(<PostCaption text={LONG_CAPTION} />);
    expect(screen.getByText(LONG_CAPTION)).toBeTruthy();
    const more = screen.getByRole("button", { name: "Show full caption" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(LONG_CAPTION).className).not.toMatch(/line-clamp/);
  });

  it("is a muted line when there is no caption", () => {
    render(<PostCaption text="" empty="No caption provided." />);
    expect(screen.getByText("No caption provided.")).toBeTruthy();
  });
});

describe("BasedOn", () => {
  it("lists each source on its own line when the basis joins several", () => {
    const { container } = render(<BasedOn text="Engagements: Bader Law 1,960 against 152, from Sprout; Followers: Bader Law 14,228, 4th of 4; Posts per week: 10.3" />);
    expect(container.textContent).toContain("Based on");
    expect([...container.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Engagements: Bader Law 1,960 against 152, from Sprout",
      "Followers: Bader Law 14,228, 4th of 4",
      "Posts per week: 10.3",
    ]);
  });

  it("is one line for one source, and nothing for none", () => {
    const { container, rerender } = render(<BasedOn text="Engagements: Bader Law 1,960" />);
    expect(container.textContent).toBe("Based on Engagements: Bader Law 1,960.");
    rerender(<BasedOn text="" />);
    expect(container.textContent).toBe("");
  });
});

describe("TextLines (a strategy section kept as text)", () => {
  it("breaks a long line into short paragraphs without losing a word", () => {
    const line =
      "We write for founders of seed-stage startups in Israel who are raising their first round. They read LinkedIn every morning and want proof that a firm has done this before. They distrust jargon and hype. They share posts that teach them something specific, such as a term sheet clause or a hiring mistake, and they ignore company news. They follow people more than pages.";
    const { container } = render(<TextLines lines={[line, "Short second line."]} />);
    const paragraphs = [...container.querySelectorAll("p")].map((p) => p.textContent ?? "");
    expect(paragraphs.length).toBeGreaterThan(2);
    expect(paragraphs.join(" ")).toBe(`${line} Short second line.`);
  });
});

describe("the report and competitive screens never cut off what people read", () => {
  it.each([
    // Post captions: a toggle, not a hard clamp.
    ["src/pages/ReportView.tsx", /line-clamp-\d/],
    ["src/pages/CompetitiveReportView.tsx", /line-clamp-\d/],
    ["src/pages/CompetitiveFeed.tsx", /line-clamp-\d/],
    ["src/components/strategy/PlatformCard.tsx", /line-clamp-\d/],
    // A figure in a company tile is never cut ("3.2…").
    ["src/pages/CompetitiveReportView.tsx", /tabular-nums truncate/],
    // A competitor's rationale is the reason it was picked: read in full.
    ["src/pages/CompetitorReview.tsx", /t-secondary mt-2 truncate/],
    // Names and handles wrap.
    ["src/pages/ReportView.tsx", /<span className="truncate">\{name\}<\/span>|t-label truncate|font-medium truncate/],
    ["src/pages/CompetitorReview.tsx", /t-h4 truncate/],
    ["src/pages/CompetitiveRun.tsx", /\btruncate\b/],
    ["src/pages/CompetitiveFeed.tsx", /t-h4 truncate/],
    ["src/pages/AllReports.tsx", /<span className="truncate">/],
    ["src/pages/StrategyIndex.tsx", /t-h4 truncate/],
    ["src/components/reports/ReportDecks.tsx", /t-body truncate/],
  ])("%s has no %s", (path, pattern) => {
    expect(source(path)).not.toMatch(pattern);
  });

  it("company figures sit two to a row on a phone", () => {
    expect(source("src/pages/CompetitiveReportView.tsx")).toContain('<div className="grid grid-cols-2 sm:grid-cols-3 gap-3">');
  });

  it("the copy/look/mix comparison is a row per company, never a table wider than the window", () => {
    const page = source("src/pages/CompetitiveReportView.tsx");
    expect(page).not.toMatch(/min-w-\[240px\]/);
    expect(page).toContain('data-testid="breakdown-grid"');
  });
});

describe("model-written passages are read as short paragraphs", () => {
  it.each([
    ["src/pages/CompetitiveReportView.tsx", "<Prose text={nameifyDomains(shown.why_it_matters)}"],
    ["src/pages/CompetitiveReportView.tsx", "<Prose text={nameifyDomains(shown.suggested_play)}"],
    ["src/pages/CompetitiveReportView.tsx", "<Prose text={w.pattern}"],
    ["src/pages/CompetitiveReportView.tsx", "<BasedOn text={g.based_on}"],
    ["src/pages/ReportView.tsx", "<Prose text={action.detail}"],
    ["src/pages/ReportView.tsx", "<BasedOn text={pillarRecsBasis[i]}"],
    ["src/components/competitive/CompetitiveSnapshot.tsx", "<Prose text={play}"],
    ["src/components/strategy/Baseline.tsx", "<TextLines"],
    ["src/components/strategy/AudiencePosition.tsx", "<TextLines"],
    ["src/components/strategy/PillarMix.tsx", "<TextLines"],
    ["src/components/strategy/PlatformCard.tsx", "<TextLines"],
    ["src/components/strategy/GoalCards.tsx", "<TextLines"],
  ])("%s renders %s", (path, usage) => {
    expect(source(path)).toContain(usage);
  });

  it("empty airtime on the report's competitive tab is body text, not grey small print", () => {
    expect(source("src/components/competitive/CompetitiveSnapshot.tsx")).not.toContain('empty_airtime} className="t-secondary"');
  });
});

// Since #107 the shared pop-up (ui/dialog.tsx, ui/sheet.tsx) scrolls inside
// itself and pins its DialogFooter / SheetFooter to the bottom edge, so a
// pop-up keeps its buttons in view by putting them in that footer, not by
// repeating a class string of its own.
describe("pop-ups keep their buttons in view", () => {
  it("the shared pop-up scrolls inside itself and pins its footer", () => {
    for (const path of ["src/components/ui/dialog.tsx", "src/components/ui/sheet.tsx"]) {
      const text = source(path);
      expect(text).toMatch(/overflow-y-auto/);
      expect(text).toMatch(/Footer = [^\n]*\n[^\n]*POPUP_FOOTER/);
    }
    expect(source("src/components/ui/dialog.tsx")).toMatch(/POPUP_FOOTER =\s*"sticky !-bottom-6/);
  });

  it.each([
    "src/components/strategy/EditSheet.tsx",
    "src/components/competitive/SuggestionEditor.tsx",
    "src/components/reports/SchedulePostModal.tsx",
  ])("%s keeps its actions in the shared, pinned footer", (path) => {
    expect(source(path)).toMatch(/<(Dialog|Sheet)Footer\b/);
  });
});
