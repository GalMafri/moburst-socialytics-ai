/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CalendarExportButton } from '@/components/calendar/export/CalendarExportButton';

// Hypothesis: the export reads post_iterations in ONE request (no readAll / range). The database answers at most
// 1,000 rows to one request (src/lib/readAll.ts says so), newest first here, so for a client with more than 1,000
// live design and copy-edit rows the oldest posts lose their copy edits and designs in the PDF sent for approval.
// The double below behaves like PostgREST: with no range() call it returns the first 1,000 rows only.
const f = vi.hoisted(() => ({ iterations: [] as any[] }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://store/${p}` } }) }) },
  from: (table: string) => {
    let from = 0, to = 999;
    const q: any = {
      select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q,
      range: (a: number, b: number) => { from = a; to = Math.min(b, a + 999); return q; },
      maybeSingle: async () => ({ data: table === 'clients' ? { name: 'Pay The Pyper', logo_url: null, design_brand_settings: null } : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: table === 'post_iterations' ? f.iterations.slice(from, to + 1) : [], error: null }).then(ok, fail),
    };
    return q;
  },
} }));

const post = (over: any) => ({ id: over.post_key, client_id: 'c1', report_id: null, post_date: '2026-12-08', posting_time: '09:00', platform: 'Instagram', format: 'Single image', pillar: null, copy: 'Original copy', hashtags: [], cta: null, visual_direction: null, rationale: null, language: 'en', reasons: [], source: 'plan', plan_id: null, story_of: null, raw: null, created_at: '2026-12-01T00:00:00Z', ...over });

beforeEach(() => {
  // 1,000 newer design rows for other posts, newest first, then the one older copy edit of the post in the week.
  const newer = Array.from({ length: Number(process.env.E8_N ?? 1000) }, (_, i) => ({ id: `d${i}`, calendar_post_key: `other-${i}`, platform: 'Instagram', post_copy: 'x', media_urls: [`https://x/${i}.png`], is_selected: true, created_at: new Date(Date.UTC(2026, 11, 1) - i * 1000).toISOString() }));
  const edit = { id: 'e1', calendar_post_key: 'mine', platform: 'Instagram', post_copy: 'EDITED BY THE TEAM', version: 1, media_urls: null, created_at: '2026-06-01T00:00:00Z' };
  f.iterations = [...newer, edit];
  vi.spyOn(window, 'open').mockImplementation(() => { (window as any).__printed = { html: '' }; return { document: { write: (h: string) => { (window as any).__printed.html += h; }, close: () => {} }, focus: () => {} } as any; });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the calendar PDF for a client with a long design history', () => {
  it('holds the copy as the team last edited it', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(<QueryClientProvider client={qc}><CalendarExportButton clientId="c1" clientName="Pay The Pyper" week="2026-12-07" timeZone="UTC" posts={[post({ post_key: 'mine', _calendarPostKey: undefined })] as any} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Export PDF/ }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByRole('checkbox', { name: 'Instagram' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect((window as any).__printed?.html).toBeTruthy());
    expect((window as any).__printed.html).toContain('EDITED BY THE TEAM');
  });
});
