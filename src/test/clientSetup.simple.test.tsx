/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// 31 Dec 2026 (Lital: "simplify the client onboarding screens"): a new client is a name, a website and one
// optional document. An existing client's setup is four tabs with nothing above them; what the system fills in
// or nobody changes sits under Advanced, and an old link opens the tab that now holds its content.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClientSetup from '@/pages/ClientSetup';
import { setupTab } from '@/lib/setupTabs';

const f = vi.hoisted(() => ({ client: null as any, inserts: [] as any[] }));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ canManageClients: true, isMoburstStaff: true, isAdmin: true }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: ({ children, title, actions, meta }: any) => <main><h1>{title}</h1>{meta}<div data-testid="header-actions">{actions}</div>{children}</main> }));
vi.mock('@/components/onboarding/AutomaticBrandReferences', () => ({ AutomaticBrandReferences: () => <div>Brand references card</div> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'person-1' } } }) },
  rpc: async () => ({ data: [], error: null }),
  functions: { invoke: async (name: string) => (name === 'sprout-profiles' ? { data: { profiles: [{ id: 11, name: 'Bader IG', network_type: 'fb_instagram_account' }, { id: 12, name: 'Another brand', network_type: 'facebook' }] }, error: null } : { data: {}, error: null }) },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }), getPublicUrl: () => ({ data: { publicUrl: 'https://x/logo.png' } }) }) },
  from: (table: string) => {
    let one = false;
    const answer = async () => {
      if (table === 'clients') return { data: one ? f.client : [], error: null };
      if (table === 'sprout_profiles' && !one) return { data: [{ sprout_profile_id: 11, profile_name: 'Bader IG', network_type: 'fb_instagram_account', is_active: true }], error: null };
      return { data: one ? null : [], error: null };
    };
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, in: () => q, is: () => q, eq: () => q,
      insert: (p: any) => { f.inserts.push(p); return q; }, update: () => q, upsert: () => q, delete: () => q,
      maybeSingle: () => { one = true; return answer(); }, single: () => { one = true; return answer(); },
      then: (res: any, rej: any) => answer().then(res, rej),
    };
    return q;
  },
} }));

const mount = (path: string) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><Routes><Route path="/clients/:id/setup" element={<ClientSetup />} /></Routes></MemoryRouter></QueryClientProvider>);
};
beforeEach(() => {
  f.inserts = [];
  f.client = { id: 'c1', name: 'Bader Law', website_url: 'https://baderlaw.com', timezone: 'America/New_York', brand_identity: { primary_color: '#112233' }, primary_platforms: ['Instagram'], content_pillars: [], social_keywords: [], field_sources: {} };
});
afterEach(cleanup);

/** The tab panel a tab name opens. */
const panel = (name: string) => within(document.getElementById(screen.getByRole('tab', { name }).getAttribute('aria-controls')!)!);

describe('adding a client', () => {
  it('asks for a name and a website, offers one document, and shows no tabs', async () => {
    mount('/clients/new/setup');
    expect(await screen.findByRole('heading', { name: 'Add client' })).toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    expect(screen.getByText('Upload a strategy')).toBeInTheDocument();
    expect(screen.getByTestId('header-actions')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Add client' })).toBeDisabled();
  });

  it('sends only what the person gave', async () => {
    mount('/clients/new/setup');
    fireEvent.change(await screen.findByLabelText('Client name *'), { target: { value: 'Harbor Kites' } });
    fireEvent.change(screen.getByLabelText('Website URL'), { target: { value: 'https://harborkites.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add client' }));
    await waitFor(() => expect(f.inserts).toHaveLength(1));
    const { id, created_by, ...rest } = f.inserts[0];
    expect(id).toBeTruthy();
    expect(created_by).toBe('person-1');
    expect(rest).toEqual({ name: 'Harbor Kites', website_url: 'https://harborkites.com' });
  });
});

describe("a client's setup", () => {
  it('is four tabs with nothing above them, and one Save in the header', async () => {
    mount('/clients/c1/setup');
    await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Bader Law'));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Basics', 'Brand and copy', 'Competitors', 'Advanced']);
    expect(screen.getByRole('tab', { name: 'Basics' })).toHaveAttribute('aria-selected', 'true');
    for (const moved of ['Brand references card', 'Past posts to learn from', 'Share Facebook and Instagram posts']) {
      expect(screen.getByText(moved).closest('[role=tabpanel]'), moved).not.toBeNull();
    }
    expect(within(screen.getByTestId('header-actions')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Save']);
  });

  it('keeps every setting, each under the tab a person looks in', async () => {
    mount('/clients/c1/setup');
    await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Bader Law'));
    expect(panel('Basics').getByLabelText('Website URL')).toBeInTheDocument();
    expect(panel('Basics').getByText('Logo file')).toBeInTheDocument();
    expect(panel('Basics').getByText('Social accounts')).toBeInTheDocument();
    expect(await panel('Basics').findByRole('switch', { name: 'Monthly social report on or off' })).toBeInTheDocument();
    for (const label of ['Brief text', 'Brand notes', 'Keyword phrase to add', 'Content pillar to add']) expect(panel('Brand and copy').getByLabelText(label), label).toBeInTheDocument();
    expect(panel('Brand and copy').getByText('Brand references card')).toBeInTheDocument();
    expect(panel('Competitors').getByLabelText('Competitor notes')).toBeInTheDocument();
    for (const label of ['Client time zone', 'Primary color']) expect(panel('Advanced').getByLabelText(label), label).toBeInTheDocument();
    for (const text of ['Primary platforms', 'Geographic focus', 'Content languages', 'Brand voice preset', 'Past posts to learn from', 'Share Facebook and Instagram posts', 'Public profiles', 'Claude project']) expect(panel('Advanced').getByText(text), text).toBeInTheDocument();
  });

  it('no longer asks for a brand book, whose link nothing read', async () => {
    const { container } = mount('/clients/c1/setup');
    await waitFor(() => expect(screen.getByLabelText('Client name *')).toHaveValue('Bader Law'));
    expect(container.textContent).not.toMatch(/brand book|Logo source/i);
  });

  it('shows the connected accounts, and the whole list only when asked', async () => {
    mount('/clients/c1/setup');
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /^Assign/ })).toBeNull();
    const change = screen.getByRole('button', { name: 'Change accounts' });
    expect(change).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(change);
    expect(await screen.findByRole('checkbox', { name: 'Assign Another brand' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the list' }));
    expect(screen.queryByRole('checkbox', { name: /^Assign/ })).toBeNull();
  });
});

describe('links to the old tabs', () => {
  it('open the tab that holds their content now', () => {
    expect(['info', 'sprout', 'schedule'].map(setupTab)).toEqual(['basics', 'basics', 'basics']);
    expect(['strategy', 'brief'].map(setupTab)).toEqual(['brand', 'brand']);
    expect(['competitors', 'designs'].map(setupTab)).toEqual(['competitors', 'advanced']);
    expect(['basics', 'brand', 'advanced'].map(setupTab)).toEqual(['basics', 'brand', 'advanced']);
    expect([null, '', 'nonsense', 'constructor'].map(setupTab)).toEqual(['basics', 'basics', 'basics', 'basics']);
  });

  it('show it selected', async () => {
    mount('/clients/c1/setup?tab=designs');
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Advanced' })).toHaveAttribute('aria-selected', 'true'));
  });
});
