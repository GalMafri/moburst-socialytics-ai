// QA 2 Dec 2026, F1-04: a brand-new client (/clients/new/setup) has no id, so the Brand
// references card reads nothing and has nothing to show: no card is drawn,
// never an empty one with only its title and info icon.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AutomaticBrandReferences } from '@/components/onboarding/AutomaticBrandReferences';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: () => { throw new Error('a new client reads nothing'); },
  rpc: async () => ({ data: null, error: null }),
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
} }));
afterEach(cleanup);

it('draws no Brand references card for a client that does not exist yet', async () => {
  const { container } = render(<AutomaticBrandReferences clientId={undefined} savedVersion={0} onReady={() => undefined} />);
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByText('Brand references')).toBeNull();
  expect(container.textContent ?? '').toBe('');
});
