/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientCalendar from '@/pages/ClientCalendar';

// Hypothesis: a week whose plan failed with "has nothing to plan from yet" (no posts)
// should tell staff what Setup needs. weekPlanView returns the line (kind "stopped"),
// but WeekPlanBand returns null when the week has no posts, and the empty state only
// reads the line for status "canceled" (stoppedLine), so the line shows nowhere.
const f = vi.hoisted(() => ({ plans: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: true, isClient: false }) }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, actions }: any) => <main><div>{actions}</div>{children}</main> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }), getUser: async () => ({ data: { user: { id: 'me' } } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: (table: string) => {
    const rows = () => (table === 'calendar_plans' ? f.plans : []);
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, is: () => q, not: () => q, order: () => q, limit: () => q, gte: () => q, lte: () => q, gt: () => q, range: () => q,
      maybeSingle: async () => ({ data: table === 'clients' ? { id: 'c1', name: 'Faranak', timezone: 'UTC', archived_at: null } : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: rows(), error: null }).then(ok, fail),
    };
    return q;
  },
} }));

const WEEK = '2026-11-09';
const WHY = 'Faranak has nothing to plan from yet. Add its website or content pillars in Setup, then plan the week again.';
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-03T12:00:00Z')); });
afterEach(() => { cleanup(); vi.useRealTimers(); f.plans = []; });

describe('a week whose plan failed for lack of anything to plan from', () => {
  it('says what Setup needs on the calendar', async () => {
    f.plans = [{ id: 'p1', client_id: 'c1', week_start: WEEK, status: 'failed', trigger: 'button', error: WHY, pending_revision: null, revisions: [], ready_at: null, created_at: '2026-11-03T09:00:00Z', claimed_at: null, canceled_at: null }];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const { container } = render(
      <QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/clients/c1/calendar?week=${WEEK}`]}>
        <Routes><Route path="/clients/:id/calendar" element={<ClientCalendar />} /></Routes>
      </MemoryRouter></QueryClientProvider>,
    );
    await screen.findByText('No posts planned for this week');
    expect(container.textContent).toContain('nothing to plan from yet');
  });
});
