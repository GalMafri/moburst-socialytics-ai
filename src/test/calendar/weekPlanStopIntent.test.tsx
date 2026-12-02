/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, C1-01: "Stop planning" tells the server it is a stop (intent "stop",
// 20261122131000_calendar_stop_plan_intent.sql), so a stop that reaches a plan which finished meanwhile (the 10 s
// poll had not shown it yet, or a quiet resend landed late) leaves that plan planned instead of removing it.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const f = vi.hoisted(() => ({ invokes: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: async (name: string, opts: any) => {
    f.invokes.push({ name, ...opts.body });
    return { data: { plan: { id: 'plan-9', client_id: 'c1', week_start: '2026-11-09', status: 'canceled', revisions: [] } }, error: null };
  } },
} }));

import { WeekPlanBand } from '@/components/calendar/WeekPlanControls';
afterEach(() => { cleanup(); f.invokes = []; });

const planning = { id: 'plan-9', client_id: 'c1', week_start: '2026-11-09', status: 'planning', trigger: 'button', error: null, pending_revision: null, revisions: [], ready_at: null, created_at: '2026-11-03T09:00:00Z', claimed_at: '2026-11-03T09:01:00Z', canceled_at: null } as any;

it('tells the server which button was pressed, so a stop never removes a plan that finished meanwhile', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={qc}><WeekPlanBand plan={planning} today="2026-11-03" canAct hasPosts={false} onChanged={vi.fn()} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Stop planning' }));
  await screen.findByText('Stop planning the week of Nov 9?');
  fireEvent.click(screen.getAllByRole('button', { name: 'Stop planning' }).at(-1)!);
  await waitFor(() => expect(f.invokes.length).toBe(1));
  expect(f.invokes[0]).toMatchObject({ action: 'stop_plan', plan_id: 'plan-9', intent: 'stop' });
});
