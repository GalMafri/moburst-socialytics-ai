// QA 2 Dec 2026, F1-05: Client setup > Strategy sources > Posts per week. The
// client's platforms are stored as "Twitter/X" (the setup chips and the
// lifecycle's platformsOf), while the week's plan names the platform "X"
// (_shared/calendar/evidence.ts platformName). The field keys its rows the way
// the planner does, so X is one row with the plan's rate, and a number typed
// there is one setting for the planner.
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PostingRhythmField } from '@/components/onboarding/PostingRhythmField';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
afterEach(cleanup);

it('shows X once, with the rate the plan follows, and never as not in the plan', () => {
  render(
    <PostingRhythmField
      platforms={['Instagram', 'Twitter/X']}
      value={{}}
      resolved={[{ platform: 'Instagram', average: 4, source: 'published_8w' }, { platform: 'X', average: 3, source: 'published_8w' }]}
      sources={{ platforms: 'published_90d' }}
      onChange={() => undefined}
    />,
  );
  expect(screen.queryByText(/Not in the plan/)).toBeNull();
  expect(screen.getAllByLabelText(/(X|Twitter\/X) posts per week/)).toHaveLength(1);
});

it('keeps one setting for X whichever name it was saved under', () => {
  const onChange = vi.fn();
  render(
    <PostingRhythmField
      platforms={['Twitter/X']}
      value={{ X: '2' }}
      resolved={[{ platform: 'X', average: 3, source: 'published_8w' }]}
      sources={{ platforms: 'published_90d' }}
      onChange={onChange}
    />,
  );
  const input = screen.getByLabelText(/(X|Twitter\/X) posts per week/);
  expect(input).toHaveValue(2);
  fireEvent.change(input, { target: { value: '5' } });
  expect(onChange).toHaveBeenLastCalledWith({ X: '5' });
});
