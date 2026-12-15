/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 15 Dec 2026, C-V2: the delete of a learning never looked at its answer, so a refusal was silent.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { useCompetitiveLearnings } from '@/hooks/useInsightFeedback';

const f = vi.hoisted(() => ({ error: null as any, rows: [{ id: 'l1' }] as any[] }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
  from: () => {
    const q: any = { select: () => q, eq: () => q, order: () => q, delete: () => q, then: (ok: any, bad: any) => Promise.resolve({ data: f.error ? null : f.rows, error: f.error }).then(ok, bad) };
    return q;
  },
} }));
afterEach(cleanup);

const wrapper = ({ children }: any) => React.createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }) }, children);

describe('remove on a learning says whether the delete was accepted', () => {
  it('answers false when the delete is refused', async () => {
    f.error = { code: '42501', message: 'permission denied' };
    const { result } = renderHook(() => useCompetitiveLearnings('c1', true), { wrapper });
    let ok: unknown;
    await act(async () => { ok = await result.current.remove('l1'); });
    expect(ok).toBe(false);
  });
  it('answers false when the rules filter the delete away: no error, no row back', async () => {
    f.error = null; f.rows = [];
    const { result } = renderHook(() => useCompetitiveLearnings('c1', true), { wrapper });
    let ok: unknown;
    await act(async () => { ok = await result.current.remove('l1'); });
    f.rows = [{ id: 'l1' }];
    expect(ok).toBe(false);
  });
  it('answers true when it is accepted', async () => {
    f.error = null;
    const { result } = renderHook(() => useCompetitiveLearnings('c1', true), { wrapper });
    let ok: unknown;
    await act(async () => { ok = await result.current.remove('l1'); });
    expect(ok).toBe(true);
  });
});
