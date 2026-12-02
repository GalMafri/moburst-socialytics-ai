/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, F1-03: Client setup > Sprout Social > Public profiles. A
// person often pastes the profile's link into Handle. The form saves the
// handle and address the link names, on the link's own network, so the reads
// can address it (profileAddress.ts readerHandle). A team entry outranks the
// Sprout and website ones (social-read/profiles.ts wantedProfiles): one the
// reads cannot address would stop the client's own profile being read, so a
// link that is no profile, or a handle the reads cannot use, is not saved and
// the form says why.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PublicProfiles } from '@/components/clients/PublicProfiles';
import { readerHandle } from '../../../supabase/functions/_shared/competitive/profileAddress';

const f = vi.hoisted(() => ({ calls: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: () => { const q: any = { select: () => q, eq: () => Promise.resolve({ data: [], error: null }) }; return q; },
  rpc: async (name: string, args: any) => { f.calls.push({ name, args }); return { data: null, error: null }; },
} }));
afterEach(() => { cleanup(); f.calls = []; });

it('saves a pasted Instagram profile link as a handle the reads can use', async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PublicProfiles clientId="c1" /></QueryClientProvider>);
  fireEvent.change(await screen.findByLabelText('Handle'), { target: { value: 'https://www.instagram.com/acme.brand/' } });
  fireEvent.click(screen.getByRole('button', { name: /Add/ }));
  await waitFor(() => expect(f.calls).toHaveLength(1));
  const { p_platform, p_handle, p_url } = f.calls[0].args;
  // What the reads key on for what was saved: "" means the profile is never read.
  expect(readerHandle(p_platform, p_handle, p_url || null)).toBe('acme.brand');
});

const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PublicProfiles clientId="c1" /></QueryClientProvider>);
const add = async (value: string) => {
  fireEvent.change(await screen.findByLabelText('Handle'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: /Add/ }));
};

it('saves a pasted TikTok link on TikTok while Instagram is chosen', async () => {
  mount();
  await add('https://www.tiktok.com/@acme.brand?lang=en');
  await waitFor(() => expect(f.calls).toHaveLength(1));
  expect(f.calls[0].args).toMatchObject({ p_platform: 'tiktok', p_handle: 'acme.brand', p_url: 'https://www.tiktok.com/@acme.brand' });
});

it('saves nothing for a link that is not a profile, and says so', async () => {
  mount();
  await add('https://www.instagram.com/p/C1234567/');
  expect(await screen.findByText(/not a profile/i)).toBeInTheDocument();
  expect(f.calls).toHaveLength(0);
});

it('saves nothing for a handle the reads cannot use, and says so', async () => {
  mount();
  await add('acme brand!');
  expect(await screen.findByText(/not an Instagram handle/i)).toBeInTheDocument();
  expect(f.calls).toHaveLength(0);
});

it('still saves a plain handle as it is', async () => {
  mount();
  await add('@acme.brand');
  await waitFor(() => expect(f.calls).toHaveLength(1));
  expect(f.calls[0].args).toMatchObject({ p_platform: 'instagram', p_handle: 'acme.brand' });
});
