/* eslint-disable @typescript-eslint/no-explicit-any -- Partial Supabase doubles. */
// QA 2 Dec 2026, C1-04 (and C3-02): the calendar names the network "X" (platformName, calendarPlatforms, New post)
// and Sprout names an X profile's network type "twitter". Send to Sprout offers the client's X profile for an X post.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const ASSIGNED = [{ id: 'sp-x', client_id: 'c1', sprout_profile_id: 7001, network_type: 'twitter', profile_name: 'Brand on X', is_active: true }];
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: async () => ({ data: { profiles: [] }, error: null }) },
  from: (table: string) => {
    const q: any = { select: () => q, eq: () => q, neq: () => q, is: () => q, in: () => q, order: () => q, limit: () => q,
      then: (ok: any, fail: any) => Promise.resolve({ data: table === 'sprout_profiles' ? ASSIGNED : [], error: null }).then(ok, fail) };
    return q;
  },
} }));

import { SchedulePostModal } from '@/components/reports/SchedulePostModal';
afterEach(cleanup);

it("finds the client's X profile for an X post", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const post = { _calendarPostKey: 'post:x1', platform: 'X', format: 'Single image', copy: 'Short and sharp.', date_label: '2026-12-08', posting_time: '10:00' };
  render(<QueryClientProvider client={qc}><SchedulePostModal open onOpenChange={() => {}} post={post} clientId="c1" clientTimezone="Asia/Jerusalem" /></QueryClientProvider>);
  // The dialog has loaded the assigned profiles once the loading line is gone.
  await screen.findByText(/It arrives in Sprout as a draft/);
  await vi.waitFor(() => expect(screen.queryByText(/Loading profiles/)).toBeNull());
  expect(screen.queryByText('This client has no X account in Sprout.')).toBeNull();
  expect(screen.getByText('Brand on X')).toBeInTheDocument();
});
