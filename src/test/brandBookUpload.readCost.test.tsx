/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// QA 2 Dec 2026, F1-06 / F1-07: Client setup > Brief > Brand documents. "Read
// the brand book" and "Read the page" start paid work (extract-brand-from-file:
// an OpenAI call, feature brand.extract_file; research-brand-identity:
// brand.research).
//  F1-06: both send the client's id, so the functions charge the spend to it.
//  F1-07: a reader that answered 500 (after its paid call) is not sent again:
//         one click pays for one read.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrandBookUpload } from '@/components/onboarding/BrandBookUpload';

const f = vi.hoisted(() => ({ invokes: [] as any[], reply: null as any, replies: [] as any[] }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: async (name: string, opts: any) => { f.invokes.push({ name, body: opts?.body }); return f.replies.shift() ?? f.reply ?? { data: { brand_identity: { primary_color: '#112233' } }, error: null }; } },
  storage: { from: () => ({ upload: async () => ({ error: null }) }) },
} }));
afterEach(() => { cleanup(); f.invokes = []; f.reply = null; f.replies = []; vi.useRealTimers(); });

const mount = () => render(
  <BrandBookUpload clientId="c1" clientName="Acme" brandBookUrl="https://acme.com/brand" brandBookFilePath="Acme/c1-book.pdf"
    onBrandBookUrlChange={() => undefined} onBrandBookFilePathChange={() => undefined} onBrandIdentityExtracted={() => undefined} />,
);

it('F1-06: names the client the paid brand book read is for', async () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: /Read the brand book/ }));
  await waitFor(() => expect(f.invokes).toHaveLength(1));
  // The buttons are held while a read runs.
  await waitFor(() => expect(screen.getByRole('button', { name: /Read the page/ })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: /Read the page/ }));
  await waitFor(() => expect(f.invokes).toHaveLength(2));
  for (const call of f.invokes) expect(call.body.client_id).toBe('c1');
});

it('F1-07: pays for one read per click when the reader answers 500', async () => {
  vi.useFakeTimers();
  // The function's own answer when the model's reply does not parse (extract-brand-from-file/index.ts: status 500).
  f.reply = { data: null, error: Object.assign(new Error('Edge Function returned a non-2xx status code'), { name: 'FunctionsHttpError', context: { status: 500 } }) };
  mount();
  fireEvent.click(screen.getByRole('button', { name: /Read the brand book/ }));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(f.invokes).toHaveLength(1);
});

it('sends no client id for a client that does not exist yet', async () => {
  render(
    <BrandBookUpload clientName="Acme" brandBookUrl="https://acme.com/brand" brandBookFilePath=""
      onBrandBookUrlChange={() => undefined} onBrandBookFilePathChange={() => undefined} onBrandIdentityExtracted={() => undefined} />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Read the page/ }));
  await waitFor(() => expect(f.invokes).toHaveLength(1));
  expect('client_id' in f.invokes[0].body).toBe(false);
});

it('still sends a read again when it never reached the reader', async () => {
  vi.useFakeTimers();
  // No connection: the reader never got the call, so nothing was paid.
  f.replies = [{ data: null, error: Object.assign(new Error('Failed to send a request to the Edge Function'), { name: 'FunctionsFetchError' }) }];
  mount();
  fireEvent.click(screen.getByRole('button', { name: /Read the brand book/ }));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(f.invokes).toHaveLength(2);
});
