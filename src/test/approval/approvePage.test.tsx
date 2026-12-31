/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ApprovePage from '@/pages/ApprovePage';
import { CLOSED_LINE } from '../../../supabase/functions/_shared/calendar/approval';

// The client's approval page (Lital, 17 Dec 2026): anyone with the link sees
// the posts as they will go out, approves each one or asks for changes, and
// comments, with no sign-in. The answers reach Socialytics at once.

const f = vi.hoisted(() => ({ view: null as any, viewError: null as any, decides: [] as any[], decideAnswer: null as any }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: {
    invoke: async (_name: string, opts: any) => {
      const body = opts?.body ?? {};
      if (body.action === 'view') return f.viewError ? { data: null, error: f.viewError } : { data: f.view, error: null };
      f.decides.push(body);
      if (f.decideAnswer) return f.decideAnswer;
      return { data: { ok: true, entry: { id: `e${f.decides.length}`, post_key: body.post_key, kind: body.kind, comment: body.comment ?? null, author_name: body.author_name, created_at: `2026-12-2${f.decides.length}T10:00:00Z` }, approval: 'set' }, error: null };
    },
  },
} }));

const refusal = (status: number, error: string) => ({ message: 'non-2xx', context: { status, clone: () => ({ json: async () => ({ error }) }) } });

const post = (key: string, over: any = {}) => ({
  key, date: '2026-12-21', time: '9:00 AM EST', platform: 'Instagram', platformKey: 'instagram', format: 'Single image', isStory: false, textOnly: false,
  copy: `Copy of ${key}`, hashtags: ['#winter'], cta: 'Shop now', media: [{ url: `https://m/${key}.png`, kind: 'image' }], stories: [], ...over,
});

beforeEach(() => {
  localStorage.clear();
  f.viewError = null; f.decides = []; f.decideAnswer = null;
  f.view = {
    ok: true,
    client: { name: 'Kitcaster', logo_url: 'https://m/logo.png', logo_background: '#ffffff' },
    link: { date_from: '2026-12-21', date_to: '2026-12-27', expires_at: '2027-01-19T00:00:00Z' },
    snapshot: {
      days: [{ date: '2026-12-21', label: 'Monday, Dec 21', posts: [post('k1', { stories: [post('st1', { isStory: true, format: 'Story', copy: 'Swipe up' })] }), post('k2', { platform: 'LinkedIn', media: [{ url: 'https://m/k2.mp4', kind: 'video' }] })] }],
      counts: { posts: 2, stories: 1 },
      platforms: ['Instagram', 'LinkedIn'],
    },
    entries: [],
  };
});

const page = (token = 'tok1') => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/approve/${token}`]}>
        <Routes><Route path="/approve/:token" element={<ApprovePage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return qc;
};

const card = async (copy: string) => (await screen.findByText(copy)).closest('[data-post-card]') as HTMLElement;
const giveName = (name = 'Dana') => {
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
};

// 17 Dec 2026 (Lital): each post in the calendar PDF links to itself here.
describe('a link to one post', () => {
  it('opens the page at that post', async () => {
    const seen: string[] = [];
    const before = (Element.prototype as any).scrollIntoView;
    (Element.prototype as any).scrollIntoView = function (this: Element) { seen.push(this.id); };
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/approve/tok1#post-k2']}>
            <Routes><Route path="/approve/:token" element={<ApprovePage />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const k2 = await card('Copy of k2');
      expect(k2.id).toBe('post-k2');
      await waitFor(() => expect(seen).toEqual(['post-k2']));
    } finally {
      (Element.prototype as any).scrollIntoView = before;
    }
  });

  // 17 Dec 2026, on the live page: the page scrolled to the post as soon as it was drawn, then the pictures above it
  // loaded and pushed it 574 pixels down. It is kept in place as each picture loads, until the reader scrolls.
  it('keeps the post in place while the pictures above it load, until the reader scrolls', async () => {
    const seen: string[] = [];
    const before = (Element.prototype as any).scrollIntoView;
    (Element.prototype as any).scrollIntoView = function (this: Element) { seen.push(this.id); };
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/approve/tok1#post-k2']}>
            <Routes><Route path="/approve/:token" element={<ApprovePage />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await card('Copy of k2');
      await waitFor(() => expect(seen).toEqual(['post-k2']));
      const picture = document.createElement('img');
      document.body.appendChild(picture);
      act(() => { picture.dispatchEvent(new Event('load')); });
      expect(seen).toEqual(['post-k2', 'post-k2']);
      act(() => { window.dispatchEvent(new Event('wheel')); });
      act(() => { picture.dispatchEvent(new Event('load')); });
      expect(seen).toEqual(['post-k2', 'post-k2']);
      picture.remove();
    } finally {
      (Element.prototype as any).scrollIntoView = before;
    }
  });
});

describe('the approval page', () => {
  it('shows the client, the dates and every post and Story as sent', async () => {
    page();
    expect(await screen.findByRole('heading', { name: 'Kitcaster' })).toBeInTheDocument();
    expect(screen.getByText('0 of 3 posts answered')).toBeInTheDocument();
    expect(screen.getByText('Dec 21 to 27, 2026')).toBeInTheDocument();
    expect(screen.getByText('2 posts and 1 Story')).toBeInTheDocument();
    expect(screen.getByText('Monday, Dec 21')).toBeInTheDocument();
    expect(screen.getByText('Copy of k1')).toBeInTheDocument();
    expect(screen.getByText('Swipe up')).toBeInTheDocument();
    expect(screen.getAllByText('#winter', { exact: false }).length).toBeGreaterThan(0);
    expect(document.querySelector('video[src="https://m/k2.mp4"]')).not.toBeNull();
    expect(document.querySelector('img[src="https://m/k1.png"]')).not.toBeNull();
  });

  it('shows only the closed line for a closed or expired link', async () => {
    f.viewError = refusal(404, CLOSED_LINE);
    page('gone');
    expect(await screen.findByText(CLOSED_LINE)).toBeInTheDocument();
    expect(screen.queryByText('Copy of k1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('asks for a name before the first answer, sends it, and keeps it for the next one', async () => {
    page();
    const first = await card('Copy of k1');
    fireEvent.click(within(first).getAllByRole('button', { name: 'Approve' })[0]);
    giveName('Dana');
    await waitFor(() => expect(f.decides).toEqual([{ action: 'decide', token: 'tok1', post_key: 'k1', kind: 'approve', comment: null, author_name: 'Dana' }]));
    expect(await within(first).findByText(/Approved by Dana/)).toBeInTheDocument();
    expect(localStorage.getItem('approval-name:tok1')).toBe('Dana');

    const second = await card('Copy of k2');
    fireEvent.click(within(second).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(f.decides).toHaveLength(2));
    expect(screen.queryByLabelText('Your name')).toBeNull();
  });

  it('holds Ask for changes until it says what to change', async () => {
    localStorage.setItem('approval-name:tok1', 'Dana');
    page();
    const second = await card('Copy of k2');
    const ask = within(second).getByRole('button', { name: 'Ask for changes' });
    expect(ask).toBeDisabled();
    fireEvent.change(within(second).getByLabelText('Comment'), { target: { value: 'Use the red version' } });
    expect(ask).toBeEnabled();
    fireEvent.click(ask);
    await waitFor(() => expect(f.decides[0]).toMatchObject({ post_key: 'k2', kind: 'changes', comment: 'Use the red version', author_name: 'Dana' }));
    expect(await within(second).findByText(/Changes asked by Dana/)).toBeInTheDocument();
    expect(within(second).getByText('Use the red version')).toBeInTheDocument();
  });

  it('answers a Story on its own', async () => {
    localStorage.setItem('approval-name:tok1', 'Dana');
    page();
    const story = await card('Swipe up');
    fireEvent.click(within(story).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(f.decides[0]).toMatchObject({ post_key: 'st1', kind: 'approve' }));
  });

  it('shows the newest answer on a post the client answered twice', async () => {
    f.view.entries = [
      { post_key: 'k2', kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-20T09:00:00Z' },
      { post_key: 'k2', kind: 'changes', comment: 'Brighter', author_name: 'Lee', created_at: '2026-12-21T09:00:00Z' },
    ];
    page();
    const second = await card('Copy of k2');
    expect(within(second).getByText(/Changes asked by Lee/)).toBeInTheDocument();
    expect(within(second).queryByText(/Approved by Dana/)).toBeNull();
  });

  // Review 17 Dec 2026: an answer read again with the page (focus, reconnect) is listed once.
  it('lists an answer once after the page reads the link again', async () => {
    localStorage.setItem('approval-name:tok1', 'Dana');
    const qc = page();
    const second = await card('Copy of k2');
    fireEvent.change(within(second).getByLabelText('Comment'), { target: { value: 'Love it' } });
    fireEvent.click(within(second).getByRole('button', { name: 'Add comment' }));
    expect(await within(second).findByText('Love it')).toBeInTheDocument();
    // A new answer from the server, as a fresh read brings it (not the object the page already holds).
    f.view = { ...f.view, entries: [{ post_key: 'k2', kind: 'comment', comment: 'Love it', author_name: 'Dana', created_at: '2026-12-21T10:00:00Z' }] };
    await act(() => qc.refetchQueries());
    await waitFor(() => expect(within(second).getAllByText('Love it')).toHaveLength(1));
  });

  it('says on the card when an answer was refused', async () => {
    localStorage.setItem('approval-name:tok1', 'Dana');
    f.decideAnswer = { data: null, error: refusal(429, 'This link has taken all the answers it can. Ask your Moburst team for a new one.') };
    page();
    const first = await card('Copy of k1');
    fireEvent.click(within(first).getAllByRole('button', { name: 'Approve' })[0]);
    expect(await within(first).findByText('This link has taken all the answers it can. Ask your Moburst team for a new one.')).toBeInTheDocument();
  });

  // Lital, 17 Dec 2026: after the client answers, the choices are replaced by "Change my answer".
  it('swaps Approve and Ask for changes for one Change my answer button once a post has a decision', async () => {
    f.view.entries = [{ post_key: 'k2', kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-20T09:00:00Z' }];
    page();
    const second = await card('Copy of k2');
    expect(within(second).getByText(/Approved by Dana/)).toBeInTheDocument();
    expect(within(second).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(second).queryByRole('button', { name: 'Ask for changes' })).toBeNull();
    expect(within(second).getByRole('button', { name: 'Change my answer' })).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Add comment' })).toBeInTheDocument();
    // The post with no answer still has its choices.
    const first = await card('Copy of k1');
    expect(within(first).getAllByRole('button', { name: 'Approve' }).length).toBeGreaterThan(0);
    expect(within(first).queryByRole('button', { name: 'Change my answer' })).toBeNull();
  });

  it('brings the choices back with Change my answer, and swaps them again after a new answer', async () => {
    localStorage.setItem('approval-name:tok1', 'Dana');
    f.view.entries = [{ post_key: 'k2', kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-20T09:00:00Z' }];
    page();
    const second = await card('Copy of k2');
    fireEvent.click(within(second).getByRole('button', { name: 'Change my answer' }));
    expect(within(second).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(within(second).getByRole('button', { name: 'Ask for changes' })).toBeInTheDocument();
    expect(within(second).queryByRole('button', { name: 'Change my answer' })).toBeNull();
    fireEvent.change(within(second).getByLabelText('Comment'), { target: { value: 'Use the red version' } });
    fireEvent.click(within(second).getByRole('button', { name: 'Ask for changes' }));
    expect(await within(second).findByText(/Changes asked by Dana/)).toBeInTheDocument();
    expect(await within(second).findByRole('button', { name: 'Change my answer' })).toBeInTheDocument();
    expect(within(second).queryByRole('button', { name: 'Ask for changes' })).toBeNull();
  });

  it('keeps the comments listed and Add comment available after a decision', async () => {
    f.view.entries = [
      { post_key: 'k2', kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-20T09:00:00Z' },
      { post_key: 'k2', kind: 'comment', comment: 'Love the colours', author_name: 'Lee', created_at: '2026-12-21T09:00:00Z' },
    ];
    page();
    const second = await card('Copy of k2');
    expect(within(second).getByText('Love the colours')).toBeInTheDocument();
    const add = within(second).getByRole('button', { name: 'Add comment' });
    expect(add).toBeDisabled();
    fireEvent.change(within(second).getByLabelText('Comment'), { target: { value: 'One more thing' } });
    expect(add).toBeEnabled();
  });

  it('counts the posts answered and thanks the client when all are', async () => {
    f.view.entries = ['k1', 'st1', 'k2'].map((k) => ({ post_key: k, kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-20T09:00:00Z' }));
    page();
    expect(await screen.findByText('All 3 posts answered. Thank you.')).toBeInTheDocument();
  });

  it('counts one post as one', async () => {
    f.view.snapshot.days[0].posts = [post('k1')];
    page();
    expect(await screen.findByText('0 of 1 post answered')).toBeInTheDocument();
    cleanup();
    f.view.entries = [{ post_key: 'k1', kind: 'approve', comment: null, author_name: 'Dana', created_at: '2026-12-20T09:00:00Z' }];
    page();
    expect(await screen.findByText('Post answered. Thank you.')).toBeInTheDocument();
  });
});
