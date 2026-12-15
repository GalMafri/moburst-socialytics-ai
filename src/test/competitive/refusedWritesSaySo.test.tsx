/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, C-V1 and C-V2: a refused vote or Remove on the competitive report changed nothing a person could see.
import React from 'react';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { render, screen, act, cleanup, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import CompetitiveReportView from '@/pages/CompetitiveReportView';

const fixture = vi.hoisted(() => ({ vote: null as any, remove: null as any, insights: null as any, data: null as any }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, canRunAnalysis: true, canDelete: false }) }));
vi.mock('@/hooks/useInsightFeedback', () => ({
  useInsightFeedback: () => ({ rows: [], verdictFor: () => null, vote: (...a: any[]) => fixture.vote(...a), editFor: () => null, saveEdit: vi.fn(), resetEdit: vi.fn() }),
  useCompetitiveLearnings: () => ({ learnings: [{ id: 'l1', kind: 'avoid', text: 'Long captions', created_at: '2026-12-01T00:00:00Z' }], remove: (...a: any[]) => fixture.remove(...a) }),
  partitionGaps: (gaps: unknown[]) => ({ visible: gaps, hidden: [] }),
}));
vi.mock('@/components/competitive/PostVisual', () => ({ usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, normalizePlatform: (x: string) => x, platformLabel: (x: string) => x }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock('@/components/reports/ReportActions', () => ({ ReportActions: () => null }));
vi.mock('@/components/reports/ExportPdfButton', () => ({ ExportPdfButton: () => null }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => {
  let single = false;
  const q: any = { select: () => q, eq: () => q, neq: () => q, order: () => q, limit: () => q, range: () => q, maybeSingle() { single = true; return q; },
    then(resolve: any) {
      if (table === 'clients') return Promise.resolve({ data: { id: 'client', name: 'QA client' }, error: null }).then(resolve);
      if (table === 'report_insights') return Promise.resolve({ data: fixture.insights, error: null }).then(resolve);
      const row = { id: 'report', client_id: 'client', status: 'complete', created_at: new Date().toISOString(), date_range_start: '2026-09-01', date_range_end: '2026-09-30', duration_minutes: 12, report_data: fixture.data };
      return Promise.resolve({ data: single ? row : [row], error: null }).then(resolve);
    } };
  return q;
} } }));

const bucket = { post_count: 6, cadence_per_week: 1.4, engagement_rate_avg: 0.012, engagement_avg: 40, impressions_total: 900, top_posts: [], media_type_mix: [], top_hashtags: [], by_weekday: {}, by_hour: {} };
const metrics = { posts: { current: 6, previous: 5 }, audience: { current: 1200, previous: 1100 }, engagement: { current: 240, previous: 200 }, estimated_impressions: { current: 900, previous: 800 } };
const gap = (text: string) => ({ gap: text, platform: 'all', why_it_matters: 'Because.', suggested_play: 'Test it.', facts: ['F1'] });

let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  fixture.data = {
    period: { start: '2026-09-01', end: '2026-09-30' },
    aggregates: { companies: [
      { ...bucket, company_id: 'c1', name: 'QA client', url: null, is_client: true, channel_mix: [], rivaliq_metrics: metrics },
      { ...bucket, company_id: 'c2', name: 'Competitor', url: null, is_client: false, channel_mix: [], rivaliq_metrics: metrics },
    ] },
    ai_analysis: {},
  };
  fixture.insights = {
    report_id: 'report', confirmed_at: '2026-10-01T00:00:00Z',
    facts: [{ id: 'F1', key: 'ranking|all|followers|QA client', kind: 'ranking', platform: 'all', metric: 'followers', company: 'QA client', unit: 'count', value: 1200, score: 2, numbers: [1200, 1200, 1200, 1, 2], sentence: '', basis: 'Followers: QA client 1,200', sources: ['sprout'] }],
    fields: { kind: 'competitive', summary: [{ text: 'QA client leads.', facts: ['F1'] }], gaps: [gap('First suggestion'), gap('Second suggestion')] },
  };
  fixture.vote = vi.fn(async () => {});
  fixture.remove = vi.fn(async () => true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(() => { cleanup(); client.clear(); vi.useRealTimers(); });
async function tick(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
async function mount() {
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/clients/client/reports/report']}><Routes><Route path='/clients/:id/reports/:reportId' element={<CompetitiveReportView />} /></Routes></MemoryRouter></QueryClientProvider>);
  await tick(20); await tick(20);
}
/** The nearest ancestor of a suggestion's text that holds its buttons: its card, never the other suggestion's. */
const card = (text: string) => {
  let el: HTMLElement | null = screen.getByText(text);
  while (el && !within(el).queryByRole('button', { name: /Implement/ })) el = el.parentElement;
  return el as HTMLElement;
};

it('Implement says Not saved yet in its own card when the vote is refused, and Not for us does the same', async () => {
  fixture.vote = vi.fn(async () => { throw new Error('refused'); });
  await mount();
  const first = card('First suggestion');
  await act(async () => { fireEvent.click(within(first).getByRole('button', { name: /Implement/ })); });
  await tick(20);
  expect(within(first).getByText('Not saved yet.')).toBeInTheDocument();
  expect(within(card('Second suggestion')).queryByText('Not saved yet.')).toBeNull();
  expect(within(first).getByRole('button', { name: /Implement/ })).not.toHaveAttribute('aria-busy', 'true');
  await act(async () => { fireEvent.click(within(first).getByRole('button', { name: 'Hide this suggestion' })); });
  await tick(20);
  expect(within(first).getByText('Not saved yet.')).toBeInTheDocument();
});

it('a vote that goes through clears the line', async () => {
  fixture.vote = vi.fn(async () => { throw new Error('refused'); });
  await mount();
  const first = card('First suggestion');
  await act(async () => { fireEvent.click(within(first).getByRole('button', { name: /Implement/ })); });
  await tick(20);
  expect(within(first).getByText('Not saved yet.')).toBeInTheDocument();
  fixture.vote = vi.fn(async () => {});
  await act(async () => { fireEvent.click(within(first).getByRole('button', { name: /Implement/ })); });
  await tick(20);
  expect(within(first).queryByText('Not saved yet.')).toBeNull();
});

it('Remove on a learning is busy while it is sent, and says Not removed yet when the delete is refused', async () => {
  let finish!: (ok: boolean) => void;
  fixture.remove = vi.fn(() => new Promise<boolean>((r) => { finish = r; }));
  await mount();
  const remove = screen.getByRole('button', { name: 'Remove' });
  await act(async () => { fireEvent.click(remove); });
  expect(screen.getByRole('button', { name: 'Remove' })).toHaveAttribute('aria-busy', 'true');
  await act(async () => { finish(false); });
  await tick(20);
  expect(screen.getByText('Not removed yet.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove' })).not.toHaveAttribute('aria-busy', 'true');
});

it('Remove that goes through shows no line', async () => {
  await mount();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove' })); });
  await tick(20);
  expect(screen.queryByText('Not removed yet.')).toBeNull();
});
