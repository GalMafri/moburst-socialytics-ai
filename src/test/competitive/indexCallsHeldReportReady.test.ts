// K1-04: the staff landing page (CompetitiveIndex.tsx:38, 48-50, 62, 103-104) takes the newest non-failed
// competitive_reports row, without report_data, and describeReport (competitiveFlow.ts:156-162) calls any
// status='complete' row "Last report is ready to open". A held run (complete, but its figures failed the checks)
// is "Being redone" / "Not shared" on the run page and the report itself, and is hidden behind the last ready
// report on every other screen (newestReadyCompetitive.ts). Here it is announced as ready, and "Latest report"
// opens the held run instead of the last ready report.
import { expect, it } from 'vitest';
import { describeReport } from '@/lib/competitiveFlow';
import { competitiveRunStatus } from '@/lib/display';

const held = {
  id: 'r-held', status: 'complete', created_at: '2026-12-01T08:00:00Z',
  report_data: { provider_status: 2, aggregates: { companies: [{ name: 'Bader Law', post_count: 0, observed_post_count: 0 }] } },
};

it('a held report is not described as ready to open', () => {
  // Precondition: the run list and the report page show it as held.
  expect(competitiveRunStatus(held, { isStaff: true } as never).state).toBe('held');
  const outcome = describeReport(held as never);
  // Actual: { headline: "Last report is ready to open", ready: true }.
  expect(outcome.ready).toBe(false);
  expect(outcome.headline).not.toBe('Last report is ready to open');
});
