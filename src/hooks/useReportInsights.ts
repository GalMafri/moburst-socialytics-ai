// The shown insights of one report (its newest confirmed report_insights
// row), or null: a report with none shows its own fields. Read and shaped by
// the one reader every screen and job uses
// (supabase/functions/_shared/reports/shownFields.ts).

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readShownInsights, SHOWN_INSIGHT_COLUMNS, type ReportTable, type ShownInsightsRow } from "../../supabase/functions/_shared/reports/shownFields";

export function useReportInsights(table: ReportTable, reportId: string | null | undefined) {
  return useQuery({
    queryKey: ["report-insights", table, reportId],
    // A screen without its insights shows the report's own fields (the reader never fails).
    queryFn: () => readShownInsights(supabase, table, reportId),
    enabled: !!reportId,
    staleTime: 60 * 1000,
  });
}

/**
 * The shown insights of several monthly reports at once (Analytics counts them as each report page does): each
 * report's newest confirmed row, by report id. Like the one-report reader it never fails: a read that does not
 * answer is warned about and read as none, so each report's own figures count.
 */
export function useReportsInsights(reportIds: string[]) {
  return useQuery({
    queryKey: ["report-insights", "reports", "many", reportIds],
    enabled: reportIds.length > 0,
    staleTime: 60 * 1000,
    queryFn: async (): Promise<Record<string, ShownInsightsRow>> => {
      try {
        const { data, error } = await supabase.from("report_insights").select(SHOWN_INSIGHT_COLUMNS)
          .eq("report_table", "reports").in("report_id", reportIds)
          .order("confirmed_at", { ascending: false });
        if (error) throw new Error(error.message);
        const newest: Record<string, ShownInsightsRow> = {};
        for (const row of (data ?? []) as unknown as ShownInsightsRow[]) {
          if (!newest[row.report_id] || row.confirmed_at > newest[row.report_id].confirmed_at) newest[row.report_id] = row;
        }
        return newest;
      } catch (e) {
        console.warn("[report insights] could not read the reports' insights; their own fields count:", e instanceof Error ? e.message : String(e));
        return {};
      }
    },
  });
}
