/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CalendarExportButton } from '@/components/calendar/export/CalendarExportButton';

// The calendar's Export PDF (social team, 2 Dec 2026): staff choose the week
// on screen or their own dates and the networks, and get a PDF for the
// client's approval. It only reads what the calendar already reads, and it
// never reports a failure: a press that cannot work is held with its reason.

const f = vi.hoisted(() => ({
  iterations: [] as any[],
  strategy: null as any,
  edits: [] as any[],
  client: { name: 'Pay The Pyper', logo_url: 'https://x/logo.png', design_brand_settings: { logo_path: null, background: '#ffffff' } } as any,
  reads: [] as string[],
  writes: [] as string[],
  toast: vi.fn(),
  invokes: [] as any[],
  invokeAnswer: null as any,
}));
vi.mock('sonner', () => ({ toast: { success: f.toast, error: f.toast, warning: f.toast } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: {
    invoke: async (name: string, opts: any) => {
      f.invokes.push({ name, body: opts?.body });
      if (f.invokeAnswer) return f.invokeAnswer;
      return { data: { ok: true, link: { id: 'l1', token: 'tok1', expires_at: '2027-01-08T00:00:00Z' } }, error: null };
    },
  },
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://store/${p}` } }) }) },
  from: (table: string) => {
    f.reads.push(table);
    const rows = () => (table === 'post_iterations' ? f.iterations : table === 'content_strategy_edits' ? f.edits : []);
    const write = () => { f.writes.push(table); return q; };
    const q: any = {
      select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, range: () => q,
      insert: write, update: write, upsert: write, delete: write,
      maybeSingle: async () => ({ data: table === 'clients' ? f.client : table === 'content_strategies' ? f.strategy : null, error: null }),
      then: (ok: any, fail: any) => Promise.resolve({ data: rows(), error: null }).then(ok, fail),
    };
    return q;
  },
} }));

const post = (over: any) => ({ id: over.post_key, client_id: 'c1', report_id: null, post_date: '2026-12-08', posting_time: '09:00', platform: 'Instagram', format: 'Single image', pillar: null, copy: 'Copy', hashtags: [], cta: null, visual_direction: null, rationale: null, language: 'en', reasons: [], source: 'plan', plan_id: null, story_of: null, raw: null, created_at: '2026-12-01T00:00:00Z', ...over });
const POSTS = [
  post({ post_key: 'ig', copy: 'Winter drop is here. '.repeat(40) }),
  post({ post_key: 'li', platform: 'LinkedIn', post_date: '2026-12-10', copy: 'We are hiring.' }),
  post({ post_key: 'story', format: 'Story', story_of: 'ig', copy: 'Swipe up.' }),
  post({ post_key: 'x', platform: 'X', copy: 'Not for now.' }),
  post({ post_key: 'next', post_date: '2026-12-15', copy: 'Next week.' }),
];

let printed: { html: string; closed: boolean } | null;
beforeEach(() => {
  f.iterations = []; f.edits = []; f.reads = []; f.writes = []; f.toast.mockClear(); f.invokes = []; f.invokeAnswer = null;
  f.strategy = { platforms: [{ platform: 'Instagram', state: 'posting' }, { platform: 'LinkedIn', state: 'posting' }, { platform: 'X', state: 'not_now' }], sections: {} };
  printed = null;
  vi.spyOn(window, 'open').mockImplementation(() => {
    const doc = { html: '', closed: false };
    printed = doc;
    return { document: { write: (h: string) => { doc.html += h; }, close: () => { doc.closed = true; } }, focus: () => {} } as any;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const open = (posts = POSTS) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <CalendarExportButton clientId="c1" clientName="Pay The Pyper" week="2026-12-07" timeZone="UTC" posts={posts as any} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /Export PDF/ }));
  return screen.getByRole('dialog');
};

describe('the Export PDF button', () => {
  it('reads nothing until it is opened', () => {
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><CalendarExportButton clientId="c1" clientName="Pay The Pyper" week="2026-12-07" timeZone="UTC" posts={POSTS as any} /></QueryClientProvider>);
    expect(screen.getByRole('button', { name: /Export PDF/ })).toBeEnabled();
    expect(f.reads).toEqual([]);
  });

  it('starts on the week on screen with every network that has posts, Not now left out', async () => {
    const dialog = open();
    expect(within(dialog).getByText(/Dec 7 to 13, 2026/)).toBeInTheDocument();
    expect(await within(dialog).findByRole('checkbox', { name: 'Instagram' })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: 'LinkedIn' })).toBeChecked();
    expect(within(dialog).queryByRole('checkbox', { name: 'X' })).toBeNull();
    expect(within(dialog).getByText('2 posts and 1 Story')).toBeInTheDocument();
  });

  it('counts only the networks left ticked', async () => {
    const dialog = open();
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'LinkedIn' }));
    expect(within(dialog).getByText('1 post and 1 Story')).toBeInTheDocument();
  });

  it('takes a range of dates', async () => {
    const dialog = open();
    await within(dialog).findByRole('checkbox', { name: 'Instagram' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose dates' }));
    fireEvent.change(within(dialog).getByLabelText('To'), { target: { value: '2026-12-20' } });
    expect(within(dialog).getByText('3 posts and 1 Story')).toBeInTheDocument();
  });

  it('holds the export with its reason when nothing is chosen', async () => {
    const dialog = open();
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Instagram' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'LinkedIn' }));
    const go = within(dialog).getByRole('button', { name: 'Export' });
    expect(go).toBeDisabled();
    expect(within(dialog).getByText('Check at least one network to export.')).toBeInTheDocument();
  });

  it('holds the export with its reason for dates that hold no posts', async () => {
    const dialog = open([]);
    await waitFor(() => expect(within(dialog).getByText('No posts in these dates yet.')).toBeInTheDocument());
    expect(within(dialog).getByRole('button', { name: 'Export' })).toBeDisabled();
  });

  it('writes the PDF page with the full copy, the Story under its post and nothing from a Not now network', async () => {
    f.iterations = [{ id: 'd1', calendar_post_key: 'ig', platform: 'Instagram', post_copy: 'x', variant_angle: 'Design option 1', media_urls: ['https://x/ig.png'], is_selected: true, created_at: '2026-12-02T00:00:00Z' }];
    const dialog = open();
    await within(dialog).findByRole('checkbox', { name: 'Instagram' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(printed?.closed).toBe(true));
    const html = printed!.html;
    expect(html).toContain('Winter drop is here. '.repeat(40).trimEnd());
    expect(html).toContain('We are hiring.');
    expect(html).toContain('Swipe up.');
    expect(html.indexOf('Swipe up.')).toBeGreaterThan(html.indexOf('Winter drop is here.'));
    expect(html.indexOf('Swipe up.')).toBeLessThan(html.indexOf('We are hiring.'));
    expect(html).not.toContain('Not for now.');
    expect(html).not.toContain('Next week.');
    expect(html).toContain('https://x/ig.png');
    expect(html).toContain('Pay The Pyper');
    expect(f.writes).toEqual([]);
  });

  // 17 Dec 2026 (Lital): the PDF's posts link to the client's approval page, so
  // approving, asking for changes and commenting reach the calendar.
  it('makes an approval link for the same posts and links each post in the PDF to it', async () => {
    const dialog = open();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    // The window opens on the press itself, before anything is awaited, so the browser lets it open.
    expect(window.open).toHaveBeenCalled();
    await waitFor(() => expect(printed?.closed).toBe(true));
    expect(f.invokes).toHaveLength(1);
    expect(f.invokes[0].name).toBe('calendar-approval');
    expect(f.invokes[0].body).toMatchObject({ action: 'create', client_id: 'c1', date_from: '2026-12-07', date_to: '2026-12-13', platforms: expect.arrayContaining(['instagram', 'linkedin']) });
    expect(f.invokes[0].body.snapshot.counts).toEqual({ posts: 2, stories: 1 });
    expect(printed!.html).toContain(`${window.location.origin}/approve/tok1#post-ig`);
    expect(printed!.html).toContain(`${window.location.origin}/approve/tok1#post-li`);
  });

  it('still writes the PDF, with the place to tick Approved, when the link is refused', async () => {
    f.invokeAnswer = { data: null, error: { message: 'non-2xx', context: { status: 403, clone: () => ({ json: async () => ({ error: 'No.' }) }) } } };
    const dialog = open();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(printed?.closed).toBe(true));
    expect(printed!.html).toContain('We are hiring.');
    expect(printed!.html).not.toContain('/approve/');
    expect(printed!.html).toContain('class="box"');
    expect(f.toast).toHaveBeenCalledWith(expect.stringMatching(/without approval links/));
  });

  it('says how to let the window open when the browser blocks it, with no error toast', async () => {
    (window.open as any).mockImplementation(() => null);
    const dialog = open();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Allow pop-ups for this site, then export again.');
    expect(f.toast).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('button', { name: 'Export' })).toBeEnabled();
  });

  it('works for a client with no strategy and no connected accounts', async () => {
    f.strategy = null;
    const dialog = open();
    expect(await within(dialog).findByRole('checkbox', { name: 'X' })).toBeChecked();
    expect(within(dialog).getByText('3 posts and 1 Story')).toBeInTheDocument();
  });
});
