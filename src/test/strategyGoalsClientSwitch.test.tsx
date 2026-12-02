/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, S1-01: a strategy card's sheet, typed form and last save belong to the client they were opened
// for. When the page moves to another client whose strategy is already loaded (the switcher, or browser Back),
// the card is the same component with another clientId: the sheet closes, nothing typed for the first client is
// saved onto the second, and the second client's card never shows the first client's saved version.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';

const f = vi.hoisted(() => ({ rpcs: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: () => { const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (ok: any) => ok({ data: [], error: null }) }; return q; },
  rpc: async (name: string, args: any) => {
    f.rpcs.push({ name, ...args });
    return { data: { section_key: args.p_key, text: args.p_text, value: args.p_value ?? null, editor_name: 'Neria', edited_at: '2026-12-02T09:00:00Z', source: 'app' }, error: null };
  },
} }));

import { GoalCards } from '@/components/strategy/GoalCards';

const goal = (title: string, platform: string) => ({ title, why: 'Why.', platform, metric: 'posts_per_week', direction: 'above', baseline: 1, by: '2027-02-23' });
const A = { clientId: 'client-a', sectionKey: 'goals', product: { items: [goal('Acme goal', 'Instagram')] }, onSaved: () => {} };
const B = { clientId: 'client-b', sectionKey: 'goals', product: { items: [goal('Bolt goal', 'Instagram')] }, onSaved: () => {} };

beforeEach(() => { f.rpcs = []; });
afterEach(cleanup);

describe('the goals sheet across a client switch', () => {
  it('never saves the words typed for client A onto client B', async () => {
    const view = render(<GoalCards {...A} />);
    fireEvent.click(view.getByRole('button', { name: 'Edit the goals' }));
    const sheet = within(await view.findByRole('dialog'));
    fireEvent.change(sheet.getByLabelText('Goal 1'), { target: { value: 'Typed for Acme' } });
    // The route moves to client B (cached): the same card is re-rendered with B's props.
    view.rerender(<GoalCards {...B} />);
    const save = view.queryByRole('button', { name: 'Save' });
    if (save) fireEvent.click(save);
    await new Promise((r) => setTimeout(r, 20));
    expect(f.rpcs.filter((r) => r.p_client === 'client-b' && String(r.p_text).includes('Typed for Acme'))).toEqual([]);
  });

  it('does not show client A\'s just-saved goals on client B\'s card', async () => {
    const view = render(<GoalCards {...A} />);
    fireEvent.click(view.getByRole('button', { name: 'Edit the goals' }));
    const sheet = within(await view.findByRole('dialog'));
    fireEvent.change(sheet.getByLabelText('Goal 1'), { target: { value: 'Saved for Acme' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(f.rpcs).toHaveLength(1));
    // Switch before A's read of people's versions comes back (B has no person version for goals either).
    view.rerender(<GoalCards {...B} />);
    expect(within(view.getByTestId('strategy-goals')).queryByText('Saved for Acme')).toBeNull();
  });
});
