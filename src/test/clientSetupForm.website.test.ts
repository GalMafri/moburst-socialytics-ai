// 2 Dec 2026: Parure La Plee was saved with the website "www.parure.appParure La Plee"
// (the name typed into the website field). Client setup took any text, so the brand,
// logo and competitor steps all ran with no site to read. A website is either empty
// (the client has none) or a web address.
import { describe, expect, it } from 'vitest';
import { websiteProblem } from '@/lib/clientSetupForm';

describe('websiteProblem', () => {
  it('accepts no website at all', () => {
    expect(websiteProblem('')).toBeNull();
    expect(websiteProblem('   ')).toBeNull();
  });
  it.each(['https://parure.app/', 'parure.app', 'www.baderlaw.com', 'http://example.co.uk/en/', 'https://shop.example.com/path?x=1'])('accepts %s', (v) => {
    expect(websiteProblem(v)).toBeNull();
  });
  it.each(['www.parure.appParure La Plee', 'Parure La Plee', 'parure', 'ftp://parure.app', 'https://', 'parure.app/ Parure', 'https://parure.a'])('turns down %s', (v) => {
    expect(websiteProblem(v)).toBe('Enter a web address, like https://example.com, or leave this empty.');
  });
});
