// 2 Dec 2026: Parure (Gal, 16 Nov) and Parure La Plee (Neria, 30 Nov) are one brand,
// same Instagram, two clients. Client setup never looked for a client already there.
// A client is the same one when its website (address and path) or its name matches
// another active client's.
import { describe, expect, it } from 'vitest';
import { existingClient } from '@/lib/clientSetupForm';

const clients = [
  { id: 'parure', name: 'Parure', website_url: 'https://parure.app/' },
  { id: 'moburst', name: 'Moburst', website_url: 'Moburst.com' },
  { id: 'kitcaster', name: 'Kitcaster by Moburst', website_url: 'https://www.moburst.com/services/organic/podcast-booking/' },
  { id: 'faranak', name: 'Faranak', website_url: null },
];

describe('existingClient', () => {
  it('finds the client with the same website, however it is written', () => {
    expect(existingClient({ name: 'Parure La Plee', website_url: 'parure.app' }, clients, null)).toEqual({ id: 'parure', name: 'Parure', by: 'website' });
    expect(existingClient({ name: 'X', website_url: 'http://www.Parure.app' }, clients, null)?.id).toBe('parure');
  });
  it('finds the client with the same name, whatever the case and spacing', () => {
    expect(existingClient({ name: '  faranak ', website_url: '' }, clients, null)).toEqual({ id: 'faranak', name: 'Faranak', by: 'name' });
  });
  it('keeps a different page on the same site apart', () => {
    expect(existingClient({ name: 'Uproar', website_url: 'https://www.moburst.com/uproar/' }, clients, null)).toBeNull();
    expect(existingClient({ name: 'Kitcaster', website_url: 'https://www.moburst.com/services/organic/podcast-booking' }, clients, null)?.id).toBe('kitcaster');
  });
  it('never matches the client being edited, an empty website, or a website that is not an address', () => {
    expect(existingClient({ name: 'Parure', website_url: 'https://parure.app' }, clients, 'parure')).toBeNull();
    expect(existingClient({ name: 'New brand', website_url: '' }, clients, null)).toBeNull();
    expect(existingClient({ name: 'New brand', website_url: 'www.parure.appParure La Plee' }, clients, null)).toBeNull();
  });
  // QA 2 Dec 2026, F1-01: the database rule never refuses a client changing its own
  // details, so an existing client is held back only by a name or website it changed.
  it('never holds an existing client back for the name and website it already had', () => {
    const saved = { name: 'Parure La Plee', website_url: 'parure.app' };
    expect(existingClient(saved, clients, 'plee', saved)).toBeNull();
    expect(existingClient({ ...saved, website_url: 'https://www.parure.app/' }, clients, 'plee', saved)).toBeNull();
  });
  it('still finds the other client when an existing client changes to its name or website', () => {
    const saved = { name: 'Acme', website_url: 'acme.com' };
    expect(existingClient({ ...saved, name: 'Faranak' }, clients, 'acme', saved)).toEqual({ id: 'faranak', name: 'Faranak', by: 'name' });
    expect(existingClient({ ...saved, website_url: 'parure.app' }, clients, 'acme', saved)?.id).toBe('parure');
  });
});
