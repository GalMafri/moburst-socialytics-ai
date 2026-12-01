import { describe, expect, it } from 'vitest';
import { parseDesignVerdict, questionFor } from '../../../supabase/functions/advance-creative-plan/design-prompts/validateImage';

describe('structured creative review', () => {
  const clean = { has_hex_codes: false, has_logo: false, has_garbled_text: false, has_text: true, off_brand: false, has_unapproved_text: false, reason: '' };
  it('retains observed text without declaring it a defect', () => {
    expect(parseDesignVerdict(JSON.stringify(clean))).toEqual(clean);
  });
  it('retains the precise visible defect for correction', () => {
    const bad = { ...clean, off_brand: true, reason: 'White background violates the dark background rule.' };
    expect(parseDesignVerdict(JSON.stringify(bad))).toEqual(bad);
  });
  it('rejects missing or ambiguous checks instead of passing them', () => {
    for (const value of ['YES NO NO', '{}', JSON.stringify({ ...clean, off_brand: 'false' })]) {
      expect(parseDesignVerdict(value).skipped).toBe(true);
    }
  });
});

it('defines demonstrated false-positive boundaries without skipping review', () => {
 const prompt = questionFor('Never render an all-caps headline.');
 expect(prompt).toContain('is NOT all-caps');
 expect(prompt).toContain('is NEVER a blank placeholder');
 expect(prompt).toContain('actual controls');
 expect(prompt).toContain('Never render an all-caps headline.');
});

it('flags added platform labels as unapproved copy', () => {
 const result = parseDesignVerdict(JSON.stringify({has_hex_codes:false,has_logo:false,has_garbled_text:false,has_text:true,off_brand:false,has_unapproved_text:true,reason:'Extra Facebook Single Image label.'}));
 expect(result.has_unapproved_text).toBe(true);
});
