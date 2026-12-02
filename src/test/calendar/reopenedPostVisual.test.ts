// QA 2 Dec 2026, C1-03: after Regenerate visual (or Regenerate copy, which writes the visual too and clears the
// planner's "Idea"), a post reopened from a calendar row read before the save shows the saved visual, and the next
// design is made from it. The revision row the save wrote carries visual_direction (saveCopy.ts).
import { expect, it } from 'vitest';
import { calendarWithRevisions } from '@/lib/calendarRevision';

it('a reopened post carries the visual its last save wrote, not the one the stale calendar row holds', () => {
  const board = [{ day: 'Monday', date_label: 'Nov 24', posts: [
    { _calendarPostKey: 'post:k1', platform: 'Instagram', copy: 'Old copy', visual_direction: 'A flat lay of the old product', rationale: 'Describes the old picture' },
  ] }];
  // The revision row calendar-posts save_copy wrote (saveCopy.ts:180-184 keeps visual_direction on it).
  const revisions = [{ calendar_post_key: 'post:k1', post_copy: 'Old copy', version: 1, created_at: '2026-11-25T10:00:00Z', media_urls: null, visual_direction: 'A runner mid-stride at sunrise' } as never];
  const reopened = calendarWithRevisions(board, undefined, revisions)[0].posts[0] as Record<string, unknown>;
  expect(reopened.visual_direction).toBe('A runner mid-stride at sunrise');
});

it("a regenerated post no longer shows the planner's Idea, which described what was replaced", () => {
  const board = [{ day: 'Monday', date_label: 'Nov 24', posts: [
    { _calendarPostKey: 'post:k1', platform: 'Instagram', copy: 'Old copy', visual_direction: 'Old picture', rationale: 'Describes the old picture' },
  ] }];
  const revisions = [{ calendar_post_key: 'post:k1', post_copy: 'New copy', version: 1, created_at: '2026-11-25T10:00:00Z', media_urls: null, visual_direction: 'New picture', source: 'regeneration' } as never];
  const reopened = calendarWithRevisions(board, undefined, revisions)[0].posts[0] as Record<string, unknown>;
  expect(reopened.rationale).toBeNull();
});

it('a plain copy edit keeps the Idea and the visual the post has', () => {
  const board = [{ day: 'Monday', date_label: 'Nov 24', posts: [
    { _calendarPostKey: 'post:k1', platform: 'Instagram', copy: 'Old copy', visual_direction: 'Old picture', rationale: 'Why this post' },
  ] }];
  const revisions = [{ calendar_post_key: 'post:k1', post_copy: 'Edited copy', version: 1, created_at: '2026-11-25T10:00:00Z', media_urls: null, visual_direction: null, source: 'calendar' } as never];
  const reopened = calendarWithRevisions(board, undefined, revisions)[0].posts[0] as Record<string, unknown>;
  expect(reopened).toMatchObject({ copy: 'Edited copy', visual_direction: 'Old picture', rationale: 'Why this post' });
});
