// G8-04: shownSocial now strips data-vendor words from the monthly report's prose for every reader
// (clientSafeAnalysis), with no list of the report's own company names to keep. The competitive report
// keeps them (withoutDataVendors(text, keep)): "a company called Sprout Social stays called that".
// A client or competitor whose brand is Sprout / Sprout Social is renamed "the data source" in the social report.
import { describe, expect, it } from "vitest";
import { shownSocial } from "../../../functions/_shared/reports/shownFields";

describe("G8-04 monthly report prose and a company called Sprout", () => {
  it("keeps a company's own name", () => {
    const ai = {
      sprout_performance_analysis: { key_insights: ["Sprout Social posts 12 times a week on LinkedIn, we post 3."], month_over_month_summary: "Reach rose." },
      competitive_takeaways: ["Sprout Social out-engages us on LinkedIn: 4.1% against 1.9%."],
    };
    const out = shownSocial(ai, null, { staff: false, companyNames: ["Sprout Social"] });
    expect(JSON.stringify(out)).toContain("Sprout Social posts 12 times");
    expect(out.takeaways[0]).toContain("Sprout Social out-engages us");
  });
  it("still names no data source when the report has no company by that name", () => {
    const ai = { sprout_performance_analysis: { key_insights: ["Sprout shows reach rose."] } };
    expect(shownSocial(ai, null, { staff: false, companyNames: ["Acme"] }).insights[0].text).toBe("The data source shows reach rose.");
  });
});
