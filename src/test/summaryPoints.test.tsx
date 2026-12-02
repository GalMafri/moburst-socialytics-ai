// A report's executive summary is read as points, never as a slab (Lital, 2 Dec
// 2026, Bader Law's November competitive report: "the executive summary shows
// as one big block of text"). Each paragraph is a row: its first sentence (or
// its "Label:") set as a headline, the rest as bullets, its "Based on" line
// last. Prose kept each paragraph whole under 300 characters, and joined lines
// that were separated by a single newline into one paragraph.
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "fs";
import { join } from "path";
import { summaryPoints } from "@/lib/prose";
import { SummaryPoints } from "@/components/ui/prose";

afterEach(cleanup);

// The report's summary as the insights wrote it (competitive_reports 9bd1db3a, 1 Dec 2026), two of its four paragraphs.
const BADER = [
  "Bader Law had a strong November on engagement. Engagements rose 1189.5% to 1,960. A Facebook video post drew 1,301 engagements, 12.9x its usual per post. That one post drove much of the jump.",
  "Reach is the weak spot. Bader Law ranks 4th of 4 on followers with 14,228, against TopDog Law's 665,781. It ranks 3rd of 4 on engagements per post with 45, against TopDog Law's 518.",
];

describe("summaryPoints", () => {
  it("makes each paragraph a headline and its points", () => {
    expect(summaryPoints(BADER.join("\n\n"))).toEqual([
      { lead: "Bader Law had a strong November on engagement.", label: false, points: ["Engagements rose 1189.5% to 1,960.", "A Facebook video post drew 1,301 engagements, 12.9x its usual per post.", "That one post drove much of the jump."] },
      { lead: "Reach is the weak spot.", label: false, points: ["Bader Law ranks 4th of 4 on followers with 14,228, against TopDog Law's 665,781.", "It ranks 3rd of 4 on engagements per post with 45, against TopDog Law's 518."] },
    ]);
  });

  it("splits lines a single newline separates, and takes a label as the headline", () => {
    expect(summaryPoints("Cadence: Bader Law posts 10.3 a week, 2nd of 4.\nAudience: 14,228 followers, 4th of 4.\n- Engagement: 2.48% against a 0.68% median.")).toEqual([
      { lead: "Cadence", label: true, points: ["Bader Law posts 10.3 a week, 2nd of 4."] },
      { lead: "Audience", label: true, points: ["14,228 followers, 4th of 4."] },
      { lead: "Engagement", label: true, points: ["2.48% against a 0.68% median."] },
    ]);
  });

  it("keeps a one-sentence paragraph as it is, and drops cited links", () => {
    expect(summaryPoints("Bader Law leads on engagement rate (https://www.instagram.com/p/x/).")).toEqual([{ lead: "", label: false, points: ["Bader Law leads on engagement rate."] }]);
    expect(summaryPoints("  ")).toEqual([]);
  });
});

describe("SummaryPoints", () => {
  it("renders every paragraph as its own row, a headline over bullets, with the Based on line after it", () => {
    const { container } = render(<SummaryPoints items={[{ text: BADER[0], basedOn: "Engagements: Bader Law 1,960" }, { text: BADER[1], basedOn: "" }]} />);
    const rows = container.querySelectorAll(":scope > ul > li");
    expect(container.children).toHaveLength(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector("p")?.textContent).toBe("Bader Law had a strong November on engagement.");
    expect([...rows[0].querySelectorAll("ul li")].map((li) => li.textContent?.replace(/^•/, ""))).toEqual(["Engagements rose 1189.5% to 1,960.", "A Facebook video post drew 1,301 engagements, 12.9x its usual per post.", "That one post drove much of the jump."]);
    expect(rows[0].textContent).toContain("Based on Engagements: Bader Law 1,960.");
    expect(rows[1].textContent).not.toContain("Based on");
    // No element holds more than one sentence of the summary: nothing reads as a slab.
    const texts = [...container.querySelectorAll("p, li li")].map((e) => e.textContent ?? "");
    expect(texts.every((t) => !t.includes("Engagements rose") || !t.includes("A Facebook video"))).toBe(true);
  });

  it("sets a single sentence as plain text", () => {
    const { container } = render(<SummaryPoints items={[{ text: "Bader Law leads on engagement rate.", basedOn: "" }]} />);
    expect(container.querySelectorAll("ul ul")).toHaveLength(0);
    expect(container.textContent).toBe("Bader Law leads on engagement rate.");
  });
});

describe("the report screens read their summary as points", () => {
  const source = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");
  it.each([
    ["pages/CompetitiveReportView.tsx", "<SummaryPoints items={shown.summary}"],
    ["components/competitive/CompetitiveSnapshot.tsx", "<SummaryPoints items={shown.summary}"],
    ["pages/ReportView.tsx", "<SummaryPoints items={[{ text: formatNumbersInText(summary), basedOn: summaryBasis"],
  ])("%s", (path, usage) => {
    expect(source(path)).toContain(usage);
  });
});
