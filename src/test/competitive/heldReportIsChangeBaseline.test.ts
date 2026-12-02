// K1-01: "Since the last report" on a competitive report (CompetitiveReportView.tsx:279-293, 349-350) takes every
// status='complete' row as a baseline candidate and pickComparableReport (competitiveChanges.ts:185-205) never asks
// whether that row passed its source checks. A held report (RivalIQ still collecting, every company at 0 posts) is
// "Not shared" everywhere else, yet it becomes the previous period here, and every company then "posts 100% more often".
// Clients read complete rows through RLS, so they see change cards measured against a report nobody shared with them.
import { expect, it } from 'vitest';
import { companiesFromReport, diffCompanies, pickComparableReport } from '@/lib/competitiveChanges';
import { competitiveReportQuality } from '../../../supabase/functions/_shared/competitive/reportEvidence';

const company = (id: string, name: string, isClient: boolean, posts: number, cadence: number) => ({
  company_id: id, name, is_client: isClient, post_count: posts, observed_post_count: posts, cadence_per_week: cadence,
  engagement_avg: posts ? 40 : 0, channel_mix: [], media_type_mix: [],
});

const october = {
  id: 'oct-held', date_range_start: '2026-10-01', date_range_end: '2026-10-31',
  report_data: {
    provider_status: 2, landscape: { id: 'L1' }, period: { start: '2026-10-01', end: '2026-10-31' },
    aggregates: { companies: [company('c', 'Bader Law', true, 0, 0), company('r1', 'Reyes Law Group', false, 0, 0)] },
  },
};
const november = {
  id: 'nov', date_range_start: '2026-11-01', date_range_end: '2026-11-30',
  report_data: {
    provider_status: 1, landscape: { id: 'L1' }, period: { start: '2026-11-01', end: '2026-11-30' },
    aggregates: { companies: [company('c', 'Bader Law', true, 12, 2.8), company('r1', 'Reyes Law Group', false, 20, 4.7)] },
  },
};

it('a held (not shared) report is never the baseline for "Since the last report"', () => {
  // Precondition: October did not pass its checks; every other competitive screen hides it.
  expect(competitiveReportQuality(october.report_data).ready).toBe(false);
  const previous = pickComparableReport(november, [october]);
  // Expected: no comparable report (October was never shared). Actual: October is picked...
  expect(previous).toBeNull();
  // ...and the page then claims "Bader Law posts 100% more often" against a month of zeros.
  const changes = previous ? diffCompanies(companiesFromReport(previous.report_data), companiesFromReport(november.report_data)) : [];
  expect(changes.map((c) => c.headline)).toEqual([]);
});
