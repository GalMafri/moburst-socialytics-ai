import { describe, expect, it } from 'vitest';
import { normaliseDesignSystem } from '../../supabase/functions/build-design-system/design-system/build.ts';

describe('normalising a read design system', () => {
  const draft = { font: { family: 'DM Sans', body_weight: 400, casing: 'sentence' }, colors: { ink: '#FFFFFF', surface: '#1e2535', accent: 'notahex', background: '#0d1117', frame: ['#ff4444', 'bad', '#4444ff'] }, card: { style: 'glass', alpha: 7, radius_em: 1, border_alpha: 0.18 }, frame: { style: 'gradient', width_pct: 1 }, logo: { position: 'top-center', width_pct: { portrait: 90, square: 22, landscape: 18 } }, imagery: { style: 's', subjects: 'x', never: ['a'] }, templates: [
    { id: 'A Bad Id!', name: 'One', formats: ['4:5'], hero: 'generated', headline: { region: 'center', width_pct: 78, max_lines: 4 }, hero_region: 'background', card: true, frame: true, notes: '' },
    { id: 'two', name: 'Two', formats: ['16:9', 'nope'], hero: 'generated', headline: { region: 'left', width_pct: 48, max_lines: 5 }, hero_region: 'right', card: false, frame: false, notes: '' },
    { id: 'three', name: 'Three', formats: ['1:1'], hero: 'photo', headline: { region: 'left', width_pct: 55, max_lines: 4 }, hero_region: 'right', card: true, frame: false, notes: '' },
  ] };
  it('clamps numbers, drops bad colours and unknown formats, and keeps the logo asset path', () => {
    const s = normaliseDesignSystem(draft, ['p1', 'p2', 'p3'], 'logos/c/v1.png');
    expect(s.tokens.colors.ink).toBe('#ffffff');
    expect(s.tokens.colors.accent).toBe('#3bd4ff');
    expect(s.tokens.colors.frame).toEqual(['#ff4444', '#4444ff']);
    expect(s.tokens.card.alpha).toBe(1);
    expect(s.tokens.logo.width_pct.portrait).toBe(45);
    expect(s.tokens.logo.asset_path).toBe('logos/c/v1.png');
    expect(s.templates.map((t) => t.id)).toEqual(['a-bad-id-', 'two', 'three']);
    expect(s.templates[1].formats).toEqual(['16:9']);
    expect(s.sources).toEqual(['p1', 'p2', 'p3']);
  });
  it('refuses fewer than three layouts or repeated ids', () => {
    expect(() => normaliseDesignSystem({ ...draft, templates: draft.templates.slice(0, 2) }, [], 'x')).toThrow(/at least three/);
    expect(() => normaliseDesignSystem({ ...draft, templates: [draft.templates[1], draft.templates[1], draft.templates[2]] }, [], 'x')).toThrow(/repeat/);
  });
});
