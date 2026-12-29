// supabase/functions/deck-jobs/decks/report.ts
//
// The report a report_slides row is about, read from the database and planned as its kind.

import type { DeckSource } from "../deck/job.ts";
import { readShownInsights } from "../../_shared/reports/shownFields.ts";
import { competitiveDeckName, planCompetitiveDeck } from "./competitive.ts";
import { planSocialDeck, socialDeckName } from "./social.ts";

const DONE = ["complete", "completed"];

/** The period's stored weekly themes, as the report's page has them: the weeks whose Monday falls inside it (src/lib/reportFigures.ts themesInPeriod). */
// deno-lint-ignore no-explicit-any
async function periodThemes(db: any, clientId: string, start: unknown, end: unknown): Promise<any[]> {
  const from = String(start ?? "").slice(0, 10), to = String(end ?? "").slice(0, 10);
  if (!from || !to) return [];
  const { data, error } = await db.rpc("trend_themes_in_range", { p_client: clientId, p_from: from, p_to: to });
  if (error) throw new Error(`Could not read the period's trends: ${error.message}`);
  // deno-lint-ignore no-explicit-any
  return (Array.isArray(data?.themes) ? data.themes : []).filter((t: any) => { const week = String(t?.week_start ?? "").slice(0, 10); return !!week && week >= from && week <= to; });
}

export const reportSource: DeckSource = {
  table: "report_slides",
  async plan(db, row, measure) {
    const competitive = !!row.competitive_report_id;
    const table = competitive ? "competitive_reports" : "reports";
    const id = competitive ? row.competitive_report_id : row.report_id;
    const [{ data: report, error }, { data: client, error: cErr }, insights] = await Promise.all([
      db.from(table).select("id, client_id, status, report_data, date_range_start, date_range_end").eq("id", id).maybeSingle(),
      db.from("clients").select("name").eq("id", row.client_id).maybeSingle(),
      readShownInsights(db, table, id),
    ]);
    if (error || cErr) throw new Error(`Could not read the report: ${(error ?? cErr).message}`);
    if (!report?.report_data || !client || report.client_id !== row.client_id || !DONE.includes(String(report.status))) return null;
    const name = String(client.name);
    const about = { client: name, start: report.date_range_start ?? null, end: report.date_range_end ?? null, report: report.report_data, insights };
    if (!competitive) return { name: socialDeckName(name, about.end), plan: planSocialDeck({ ...about, themes: await periodThemes(db, row.client_id, about.start, about.end) }, measure) };
    const { data: feedback, error: fErr } = await db.from("competitive_insight_feedback").select("insight_key, verdict, edited").eq("client_id", row.client_id);
    if (fErr) throw new Error(`Could not read the team's choices: ${fErr.message}`);
    return { name: competitiveDeckName(name, about.end), plan: planCompetitiveDeck({ ...about, feedback: feedback ?? [] }, measure) };
  },
};
