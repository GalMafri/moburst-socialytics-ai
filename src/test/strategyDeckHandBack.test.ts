// QA 2 Dec 2026, S1-02: "Go back to the written version" deletes the person's version
// (strategy_section_save_as), so the page's newest edit can move backwards or go away. A deck made with a
// person's version that was then handed back holds wording the page no longer shows: the deck is out of date
// ("Make a new deck"), never "Open the Google Slides deck" as if it matched the page. The deck records how many
// people's versions it was asked with (edits_count), so a hand-back of an older section is seen too.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({}), rpc: async () => ({}), functions: { invoke: async () => ({}) } } }));

import { deckState } from '@/components/strategy/StrategyExports';

const WRITTEN = '2026-11-25T08:00:00Z';
// The deck was asked for after Neria's goals edit (edits_at = that edit's time), and made on Nov 29.
const deck = {
  id: 'e1', status: 'done', url: 'https://docs.google.com/presentation/d/deck/edit',
  strategy_written_at: WRITTEN, edits_at: '2026-11-28T10:00:00Z', made_at: '2026-11-29T09:00:00Z', created_at: '2026-11-29T08:59:00Z',
};

describe('a deck made with a person version that was then handed back', () => {
  it('is out of date once the only person version it holds is handed back (newestEdit becomes null)', () => {
    // Before: the edit is on the page, the deck matches.
    expect(deckState({ connected: true, exports: [deck], writtenAt: WRITTEN, newestEdit: '2026-11-28T10:00:00Z' }).kind).toBe('made');
    // After "Go back to the written version": the edit row is deleted, so the page has no person version.
    expect(deckState({ connected: true, exports: [deck], writtenAt: WRITTEN, newestEdit: null }).kind).toBe('stale');
  });

  it('is out of date when one of two person versions is handed back (newestEdit falls to the older one)', () => {
    expect(deckState({ connected: true, exports: [deck], writtenAt: WRITTEN, newestEdit: '2026-11-20T10:00:00Z' }).kind).toBe('stale');
  });

  it('is out of date when an older section is handed back and the newest version stays', () => {
    const counted = { ...deck, edits_count: 2 };
    expect(deckState({ connected: true, exports: [counted], writtenAt: WRITTEN, newestEdit: '2026-11-28T10:00:00Z', edits: 2 }).kind).toBe('made');
    expect(deckState({ connected: true, exports: [counted], writtenAt: WRITTEN, newestEdit: '2026-11-28T10:00:00Z', edits: 1 }).kind).toBe('stale');
  });
});
