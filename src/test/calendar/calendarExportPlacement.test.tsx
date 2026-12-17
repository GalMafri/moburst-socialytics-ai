/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientCalendar from '@/pages/ClientCalendar';

// Export PDF sits in the calendar's header for staff, beside New post, and
// is handed the week on screen and the posts the page already read. A
// client's own users do not get it: the export is what staff send them.

const f = vi.hoisted(() => ({ staff: true, exportProps: null as any, approvalProps: null as any }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isMoburstStaff: f.staff, isClient: !f.staff }) }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, actions }: any) => <main><div data-testid="actions">{actions}</div>{children}</main> }));
vi.mock('@/components/calendar/NewPostDialog', () => ({ NewPostDialog: () => <button type="button">New post</button> }));
vi.mock('@/components/reports/calendar/ContentIdeasTab', () => ({ ContentIdeasTab: () => <div data-testid="board" /> }));
vi.mock('@/components/calendar/CalendarHeaderControls', async (orig) => ({ ...(await orig<any>()), ClientPicker: () => null }));
vi.mock('@/components/calendar/export/CalendarExportButton', () => ({ CalendarExportButton: (p: any) => { f.exportProps = p; return <button type="button">Export PDF</button>; } }));
vi.mock('@/components/calendar/export/SendForApprovalButton', () => ({ SendForApprovalButton: (p: any) => { f.approvalProps = p; return <button type="button">Send for approval</button>; } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null } }) },
  functions: { invoke: async () => ({ data: {}, error: null }) },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, neq: () => q, in: () => q, is: () => q, not: () => q, order: () => q, limit: () => q, range: () => q,
      maybeSingle: async () => ({ data: table === 'clients' ? { id: 'c1', name: 'Kitcaster', timezone: 'America/New_York', archived_at: null } : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: table === 'calendar_posts' ? [{ id: 'p', post_key: 'k', client_id: 'c1', post_date: '2026-11-04', platform: 'LinkedIn', copy: 'Copy', created_at: '2026-11-01T00:00:00Z' }] : [], error: null }).then(ok, fail),
    };
    return q;
  },
} }));

const page = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/clients/c1/calendar?week=2026-11-02']}>
        <Routes><Route path="/clients/:id/calendar" element={<ClientCalendar />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-03T12:00:00Z')); f.staff = true; f.exportProps = null; f.approvalProps = null; });
afterEach(() => { vi.useRealTimers(); });

describe('Export PDF on the calendar', () => {
  it('is in the header for staff, with the week on screen, the client and its posts', async () => {
    page();
    expect(await screen.findByRole('button', { name: 'Export PDF' })).toBeInTheDocument();
    expect(f.exportProps).toMatchObject({ clientId: 'c1', clientName: 'Kitcaster', week: '2026-11-02', timeZone: 'America/New_York' });
    expect(f.exportProps.posts.map((p: any) => p.post_key)).toEqual(['k']);
  });

  it('is not offered to a client user', async () => {
    f.staff = false;
    page();
    expect(await screen.findByTestId('board')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export PDF' })).toBeNull();
  });

  it('offers staff Send for approval beside it, with the same week, client and posts', async () => {
    page();
    expect(await screen.findByRole('button', { name: 'Send for approval' })).toBeInTheDocument();
    expect(f.approvalProps).toMatchObject({ clientId: 'c1', clientName: 'Kitcaster', week: '2026-11-02', timeZone: 'America/New_York' });
    expect(f.approvalProps.posts.map((p: any) => p.post_key)).toEqual(['k']);
  });

  it('does not offer Send for approval to a client user', async () => {
    f.staff = false;
    page();
    expect(await screen.findByTestId('board')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
  });
});
