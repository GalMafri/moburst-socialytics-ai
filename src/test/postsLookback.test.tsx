/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// Client setup, "Past posts to learn from" (29 Dec 2026): how many months back a client's posts count for its
// writing style and artwork. A choice is saved at once and says the posts are read again; a refused one goes back.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...a: any[]) => f.rpc(...a) } }));
vi.mock('@/lib/quietSend', () => ({ sendQuietly: (send: () => Promise<unknown>) => send(), writeResendable: () => false }));
// The list itself is the design system's; here it is a plain select, so a choice can be made.
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, disabled, children }: any) => <select aria-label="How far back" value={value} disabled={disabled} onChange={(e) => onValueChange(e.target.value)}>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null, SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ value, children }: any) => <option value={value}>{children}</option>,
}));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

import { PostsLookback } from '@/components/onboarding/PostsLookback';

const box = () => screen.getByLabelText('How far back') as HTMLSelectElement;
const choose = (value: string) => fireEvent.change(box(), { target: { value } });
beforeEach(() => { f.rpc.mockReset(); });
afterEach(cleanup);

describe('how far back past posts count', () => {
  it('offers 1, 2, 3, 6 and 12 months and shows the saved one, 3 when none is known', () => {
    render(<PostsLookback clientId="c1" months={6} onSaved={() => undefined} />);
    expect(Array.from(box().options).map((o) => o.textContent)).toEqual(['Last month', 'Last 2 months', 'Last 3 months', 'Last 6 months', 'Last 12 months']);
    expect(box().value).toBe('6');
    cleanup();
    render(<PostsLookback clientId="c1" months={undefined} onSaved={() => undefined} />);
    expect(box().value).toBe('3');
  });

  it('saves a choice at once, says so while it does, and then that the posts are being read again', async () => {
    let answer!: (v: unknown) => void;
    f.rpc.mockReturnValue(new Promise((r) => { answer = r; }));
    const onSaved = vi.fn();
    render(<PostsLookback clientId="c1" months={3} onSaved={onSaved} />);
    choose('12');
    expect(f.rpc).toHaveBeenCalledWith('client_lookback_set', { p_client: 'c1', p_months: 12 });
    expect(box().value).toBe('12');
    expect(box().disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Saving…');
    await act(async () => { answer({ data: 12, error: null }); });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved. The posts are being read again.'));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(box().value).toBe('12');
  });

  it('goes back to the saved choice when it is refused, and says it is not saved', async () => {
    f.rpc.mockResolvedValue({ data: null, error: { message: 'no' } });
    const onSaved = vi.fn();
    render(<PostsLookback clientId="c1" months={3} onSaved={onSaved} />);
    choose('1');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Not saved yet.'));
    expect(box().value).toBe('3');
    expect(onSaved).not.toHaveBeenCalled();
  });
});
