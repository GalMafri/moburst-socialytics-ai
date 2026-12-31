import React from 'react';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import CompetitiveReportView from '@/pages/CompetitiveReportView';
import { CompetitiveSnapshot } from '@/components/competitive/CompetitiveSnapshot';

const fixture = vi.hoisted(() => ({ status: 'running', reads: 0, createdAt: '', data: null as any, listed: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, canRunAnalysis: true }) }));
vi.mock('@/hooks/useInsightFeedback', () => ({ useInsightFeedback: () => ({ rows: [], verdictFor: () => null, vote: vi.fn(), editFor: () => null, saveEdit: vi.fn(), resetEdit: vi.fn() }), useCompetitiveLearnings: () => ({ learnings: [], remove: vi.fn() }), partitionGaps: () => ({ visible: [], hidden: [] }) }));
vi.mock('@/components/competitive/PostVisual', () => ({ usePostPreviews: () => ({ previews: {} }), PostVisual: () => null, normalizePlatform: (x: string) => x, platformLabel: (x: string) => x }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children }: any) => <main>{children}</main> }));
vi.mock('@/components/reports/ReportActions', () => ({ ReportActions: () => null }));
vi.mock('@/components/reports/ExportPdfButton', () => ({ ExportPdfButton: () => <button>Export PDF</button> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => {
  let single = false;
  const query: any = { select: () => query, eq: () => query, neq: () => query, not: () => query, order: () => query, limit: () => query, range: () => query,
    maybeSingle() { single = true; return query; },
    then(resolve: any) {
      if (table === 'clients') return Promise.resolve({ data: { name: 'QA client' } }).then(resolve);
      // A list read answers nothing, except when a test asks for the withheld analysis as the only complete one (it is not ready, so the snapshot has none to show).
      if (!single) return Promise.resolve({ data: table === 'competitive_reports' && fixture.listed ? [{ id: 'report', status: 'complete', created_at: fixture.createdAt, date_range_start: '2026-08-24', date_range_end: '2026-09-22', report_data: fixture.data }] : [] }).then(resolve);
      fixture.reads++;
      return Promise.resolve({ data: { id: 'report', status: fixture.status, created_at: fixture.createdAt, date_range_start: '2026-08-24', date_range_end: '2026-09-22', report_data: fixture.data || (fixture.status === 'failed' ? { error: 'Observed provider failure' } : {}) } }).then(resolve);
    },
  }; return query;
} } }));
let client: QueryClient;
beforeEach(() => { vi.useFakeTimers(); fixture.status = 'running'; fixture.listed = false; fixture.reads = 0; fixture.data = null; fixture.createdAt = new Date().toISOString(); client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }); });
afterEach(() => { cleanup(); client.clear(); vi.useRealTimers(); });
async function tick(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
function mount() { render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/clients/client/report']}><Routes><Route path='/clients/:id/:reportId' element={<CompetitiveReportView />} /></Routes></MemoryRouter></QueryClientProvider>); }
it.each(['complete', 'failed'])('refreshes a running report into %s without a page reload and then stops polling', async (status) => {
  mount(); await tick(20);
  expect(screen.getByText(/Competitive analysis in progress/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Export PDF' })).toBeNull();
  fixture.status = status; await tick(5100);
  expect(screen.queryByText(/Competitive analysis in progress/)).toBeNull();
  // A run that did not finish is made again by the product: the page shows nothing of it, and never the stored error.
  if (status === 'failed') { expect(screen.getByText('Report not available')).toBeInTheDocument(); expect(screen.queryByText('Observed provider failure')).toBeNull(); }
  else expect(screen.getByRole('heading', { name: 'QA client vs. the field' })).toBeInTheDocument();
  const reads = fixture.reads; await tick(15000); expect(fixture.reads).toBe(reads);
});

it('holds mismatched completed reports without exposing narrative, export or diagnostic paragraphs',async()=>{
 fixture.status='complete';fixture.data={schema_note:'RivalIQ returned no in-period posts for Phiture.',aggregates:{companies:[{name:'SplitMetrics',post_count:16,rivaliq_metrics:{posts:{current:21}}}]},ai_analysis:{executive_summary:'Unverified summary'}};
 mount();await tick(20);await tick(20);
 expect(screen.getByText('Its source figures did not pass the checks, so it is not shared. The product makes it again once a day, and it is shared when its figures pass.')).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Export PDF'})).toBeNull();
 expect(screen.queryByText('Unverified summary')).toBeNull();
 expect(screen.queryByText('RivalIQ returned no in-period posts for Phiture.')).toBeNull();
});
it('company cards link to their supporting posts, and the platform filter is not repeated on them',async()=>{
 const post={url:'https://example.com/post',text:'Example creative',engagement:4,channel:'instagram',reach:1000};
 const bucket={post_count:1,cadence_per_week:0.2,engagement_rate_avg:0.01,engagement_avg:4,impressions_total:20,top_posts:[post],media_type_mix:[{key:'photo',count:1}],top_hashtags:[{key:'#example',count:1}],by_weekday:{},by_hour:{}};
 fixture.status='complete';fixture.data={period:{start:'2026-08-24',end:'2026-09-22'},aggregates:{companies:[{...bucket,company_id:'rival',name:'Example Rival',in_confirmed_top3:true,channel_mix:[{key:'instagram',count:1}],by_channel:{instagram:bucket},rivaliq_metrics:{posts:{current:1}}}]},ai_analysis:{}};
 mount();await tick(20);
 expect(screen.queryByText('Reach')).toBeNull();
 expect(screen.getAllByText('Followers at publication').length).toBeGreaterThan(0);
 expect(screen.getAllByText('1,000').length).toBeGreaterThan(0);
 expect(screen.getByRole('link',{name:'View Example Rival posts'})).toHaveAttribute('href','#company-posts-rival');
 expect(document.getElementById('company-posts-rival')).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'instagram · 1 analyzed'})).toBeNull();
 expect(screen.queryByText('top 3')).toBeNull();
});

it('shows nothing of a competitive attempt that did not finish: no failure, no retry, no reason', async () => {
 fixture.status='failed'; fixture.createdAt=new Date(Date.now()-89*60000).toISOString();
 fixture.data={provider_status:2,quality_check:{state:'needs_review',reasons:['RivalIQ is still collecting source data.']}};
 mount(); await tick(20);
 expect(screen.getByText('Report not available')).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:/Run now|Retry/})).toBeNull();
 expect(screen.queryByText(/still collecting|failed|did not pass/i)).toBeNull();
});
it('keeps a withheld analysis out of the analytics summary and monthly-report context', async () => {
 fixture.listed = true;
 fixture.status='complete'; fixture.data={quality_check:{state:'needs_review',reasons:['Verify source period']},ai_analysis:{executive_summary:'Unsupported summary',gaps_for_client:[{gap:'Unsupported gap'}]}};
 render(<QueryClientProvider client={client}><MemoryRouter><CompetitiveSnapshot clientId='client' takeaways={['Unsupported takeaway']} /></MemoryRouter></QueryClientProvider>);
 await tick(20); await tick(20); await tick(20); // the analysis is read, then the schedule
 // No ready analysis and nothing scheduled: the snapshot says so in a sentence (QA 15 Dec 2026, C-R2: it was blank, which read as a broken tab), never a setup step.
 expect(screen.getByText('No competitive analysis yet')).toBeInTheDocument();
 expect(screen.getByText('It appears here once one is ready.')).toBeInTheDocument();
 for (const text of ['Unsupported summary','Unsupported gap','Unsupported takeaway']) expect(screen.queryByText(text)).toBeNull();
 expect(screen.queryByText(/set up|confirm a competitor|run the/i)).toBeNull();
});
