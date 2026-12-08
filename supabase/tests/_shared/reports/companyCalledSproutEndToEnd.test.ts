// @vitest-environment node
// G8-04, end to end on the report page's path: the page's own reads (reportCompanyNames, clientSafeAnalysis,
// shownSocial) keep a client or competitor called "Sprout Social" and still name no data source otherwise.
import { describe, expect, it } from "vitest";
import { clientSafeAnalysis, reportCompanyNames, shownSocial } from "../../../functions/_shared/reports/shownFields";

const ai = {
  sprout_performance_analysis: { key_insights: ["Sprout Social grew reach 12% on LinkedIn.", "Sprout shows reach rose."], month_over_month_summary: "Sprout Social led the month." },
  competitive_takeaways: ["Sprout Social Rivals out-engage us, says RivalIQ."],
};

describe("a company called Sprout Social in the monthly report", () => {
  it("keeps the client's name and a competitor's through the page's reads", () => {
    const names = reportCompanyNames("Sprout Social", { aggregates: { companies: [{ name: "Sprout Social Rivals" }, { name: "Acme" }] } });
    expect(names).toEqual(["Sprout Social", "Sprout Social Rivals", "Acme"]);
    const safe: any = clientSafeAnalysis(ai, names);
    expect(safe.sprout_performance_analysis.month_over_month_summary).toBe("Sprout Social led the month.");
    const shown = shownSocial(safe, null, { staff: false, companyNames: names });
    expect(shown.insights[0].text).toBe("Sprout Social grew reach 12% on LinkedIn.");
    expect(shown.takeaways[0]).toBe("Sprout Social Rivals out-engage us, says the data source.");
  });
  it("names no data source for a report whose companies are not called that", () => {
    const shown = shownSocial(ai, null, { companyNames: reportCompanyNames("Acme") });
    expect(shown.summary?.text).toBe("The data source led the month.");
  });
});
