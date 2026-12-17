/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { NewPostDialog } from '@/components/calendar/NewPostDialog';

// New post, several at once: one theme, a count, a day and platform for each,
// exact copy where it is pasted, references for the designer.

const f = vi.hoisted(() => ({
  inserts: [] as any[], invokes: [] as any[], uploads: [] as any[], toast: vi.fn(), navigate: vi.fn(),
  failTopic: null as string | null,
}));
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
vi.mock('sonner', () => ({ toast: { success: f.toast, error: vi.fn(), warning: vi.fn() } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => f.navigate }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
  storage: { from: () => ({ upload: async (path: string) => { f.uploads.push(path); return { data: { path }, error: null }; } }) },
  functions: { invoke: async (_name: string, opts: any) => {
    f.invokes.push(opts.body);
    if (f.failTopic && String(opts.body.topic).includes(f.failTopic)) return { data: null, error: { message: 'refused', status: 400, context: { status: 400 } } };
    return { data: { post: { platform: opts.body.platform, format: 'Image', pillar: 'Education', caption_angle: `Written for ${opts.body.topic.split('\n')[0]}`, concept: 'c', hashtags: '#x #y' } }, error: null };
  } },
  from: () => {
    const q: any = {
      select: () => q, eq: () => q, not: () => q, ilike: () => q, order: () => q,
      limit: async () => ({ data: [{ posting_time: '18:00', platform: 'Instagram' }], error: null }),
      insert: async (rows: any) => { f.inserts.push(...(Array.isArray(rows) ? rows : [rows])); return { error: null }; },
    };
    return q;
  },
} }));
afterEach(() => { cleanup(); f.inserts = []; f.invokes = []; f.uploads = []; f.failTopic = null; vi.clearAllMocks(); });

function open(platforms = ['Instagram', 'LinkedIn']) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<MemoryRouter><QueryClientProvider client={qc}><NewPostDialog clientId="c1" platforms={platforms} defaultDate="2026-12-21" /></QueryClientProvider></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: /New post/ }));
}
async function severalPosts() {
  fireEvent.click(await screen.findByRole('radio', { name: 'Several posts' }));
  await screen.findByLabelText('Theme or idea');
}

describe('New post, several at once', () => {
  it('offers one post or several, one post being what it opens on', async () => {
    open();
    expect(await screen.findByRole('radio', { name: 'One post' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByLabelText('Theme or idea')).toBeNull();
    await severalPosts();
    expect(screen.getByRole('radio', { name: 'Several posts' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('How many posts')).toHaveValue(3);
    expect(screen.getByLabelText('Post 3 exact copy')).toBeInTheDocument();
  });

  it('asks for the theme before it will add anything, and says so', async () => {
    open();
    await severalPosts();
    const add = screen.getByRole('button', { name: /Add 3 posts to calendar/ });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(/theme/i);
  });

  it('writes the posts that have no copy around the theme, and uses pasted copy exactly as it is', async () => {
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('Theme or idea'), { target: { value: 'Our new visibility guide' } });
    const copy = 'Exactly this.\n\nNot a word changed  ✔';
    fireEvent.change(screen.getByLabelText('Post 2 exact copy'), { target: { value: copy } });
    fireEvent.click(screen.getByRole('button', { name: /Add 3 posts to calendar/ }));
    await waitFor(() => expect(f.inserts).toHaveLength(3));
    // The writer was asked for the two without copy, never for the pasted one.
    expect(f.invokes).toHaveLength(2);
    expect(f.invokes.every((b) => b.topic.includes('Our new visibility guide'))).toBe(true);
    expect(f.invokes[0].topic).not.toEqual(f.invokes[1].topic);
    const byDate = Object.fromEntries(f.inserts.map((r) => [r.post_date, r]));
    expect(Object.keys(byDate).sort()).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
    expect(byDate['2026-12-22'].copy).toBe(copy);
    expect(byDate['2026-12-22'].platform).toBe('LinkedIn');
    expect(byDate['2026-12-21'].copy).toMatch(/^Written for Our new visibility guide/);
    expect(f.inserts.every((r) => r.client_id === 'c1' && r.source === 'ad_hoc' && typeof r.id === 'string')).toBe(true);
    expect(new Set(f.inserts.map((r) => r.id)).size).toBe(3);
    // The Instagram posts take the time Instagram posts use.
    expect(byDate['2026-12-21'].posting_time).toBe('18:00');
    await waitFor(() => expect(f.toast).toHaveBeenCalled());
    expect(f.toast.mock.calls[0][0]).toBe('3 posts added to the calendar');
    f.toast.mock.calls[0][1].action.onClick();
    expect(f.navigate).toHaveBeenCalledWith('/clients/c1/calendar?week=2026-12-21');
  });

  it('never asks the writer for anything when every post has its copy', async () => {
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('How many posts'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Theme or idea'), { target: { value: 'Launch week' } });
    fireEvent.change(screen.getByLabelText('Post 1 exact copy'), { target: { value: 'One' } });
    fireEvent.change(screen.getByLabelText('Post 2 exact copy'), { target: { value: 'Two' } });
    fireEvent.click(screen.getByRole('button', { name: /Add 2 posts to calendar/ }));
    await waitFor(() => expect(f.inserts).toHaveLength(2));
    expect(f.invokes).toHaveLength(0);
  });

  it('stops at twelve posts and says why', async () => {
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('How many posts'), { target: { value: '40' } });
    expect(screen.getByLabelText('How many posts')).toHaveValue(12);
    expect(screen.getByLabelText('Post 12 exact copy')).toBeInTheDocument();
    expect(screen.getByText(/Up to 12 posts at once/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Post 13 exact copy')).toBeNull();
  });

  it('uploads the references and puts them on every post for the designer', async () => {
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('How many posts'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Theme or idea'), { target: { value: 'Launch week' } });
    const file = new File(['x'], 'Boat Shot.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Add design references'), { target: { files: [file] } });
    expect(await screen.findByText('Boat Shot.png')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add 2 posts to calendar/ }));
    await waitFor(() => expect(f.inserts).toHaveLength(2));
    expect(f.uploads).toHaveLength(1);
    expect(f.uploads[0]).toMatch(/^c1\/post-references\/[^/]+\/.*Boat-Shot\.png$/);
    for (const r of f.inserts) expect(r.raw.reference_paths).toEqual([f.uploads[0]]);
  });

  it('says in plain words when a file cannot be used, and keeps the rest', async () => {
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('Add design references'), { target: { files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' }), new File(['x'], 'ok.jpg', { type: 'image/jpeg' })] } });
    expect(await screen.findByText('notes.pdf is not a picture or a video.')).toBeInTheDocument();
    expect(screen.getByText('ok.jpg')).toBeInTheDocument();
    expect(screen.queryByText('notes.pdf')).toBeNull();
  });

  it('lets a reference be taken off again', async () => {
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('Add design references'), { target: { files: [new File(['x'], 'ok.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove ok.jpg' }));
    expect(screen.queryByText('ok.jpg')).toBeNull();
  });

  it('adds the posts that were written and keeps the ones that were not, with a line saying so', async () => {
    f.failTopic = 'post 2 of 3';
    open();
    await severalPosts();
    fireEvent.change(screen.getByLabelText('Theme or idea'), { target: { value: 'Launch week' } });
    fireEvent.click(screen.getByRole('button', { name: /Add 3 posts to calendar/ }));
    await waitFor(() => expect(f.inserts).toHaveLength(2));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('2 posts added. 1 could not be written yet and is kept here.');
    expect(screen.getByLabelText('How many posts')).toHaveValue(1);
    expect(f.inserts.map((r) => r.post_date).sort()).toEqual(['2026-12-21', '2026-12-23']);
    expect(document.body.textContent).not.toMatch(/refused|400|undefined/);
  });
});
