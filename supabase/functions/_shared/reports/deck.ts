// supabase/functions/_shared/reports/deck.ts
//
// A monthly report's deck, built from the report as it is stored and shown: its figures (sprout_performance), its
// text as the screens show it (shownSocial with the report's confirmed insights), its trends and its dates. The report
// run builds its deck here, and the report_deck job (run-scheduled-jobs/reports/rebuildDeck.ts) builds it again
// here after a correction, so a deck always says what the report page says.
//
// QA 10 Dec 2026 (Sinéad, BetterBee and Pay The Pyper): decks were written once when a report was made and never
// again, so 80 corrected reports kept decks with the figures and sentences the corrections had replaced.
//
// deckSource is the deck's fingerprint: the deck's prompt with a fixed date. A report stores the fingerprint of the
// deck it has (report_data.deck_source); a deck is made again only when the fingerprint changed.

import { buildPresentationContent } from "../pipelines/social/nodes.ts";
import { reportCompanyNames, shownSocial, type ShownInsightsRow } from "./shownFields.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored report JSON
type Any = any;

/** The deck's prompt for a stored report (its report_data), with the text the screens show. */
export function deckPresentation(report: Any, insights: ShownInsightsRow | null | undefined, now: Date): Any {
  const clientData = {
    client_name: report?.client_name,
    sprout: report?.sprout_performance ?? {},
    context: report?.context ?? {},
    report_window: { current_month: report?.report_period?.current_month ?? {} },
  };
  const shown = shownSocial(report?.ai_analysis, insights ?? null, { companyNames: reportCompanyNames(report) }).analysis ?? report?.ai_analysis ?? {};
  const trends = report?.industry_trends?.themes?.length ? report.industry_trends : null;
  return buildPresentationContent(clientData, shown, now, trends);
}

/** The date a fingerprint is taken at: the deck's "generated" date is not part of what it says. */
const SOURCE_DATE = new Date(0);

/** The fingerprint of the deck a stored report should have (sha-256 of its prompt, dated SOURCE_DATE). */
export async function deckSource(report: Any, insights: ShownInsightsRow | null | undefined): Promise<string> {
  const text = String(deckPresentation(report, insights, SOURCE_DATE)?.presentation_content ?? "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
