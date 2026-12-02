/**
 * The client last chosen on the Dashboard, for the tab (QA 2 Dec 2026, F2-06).
 * The sidebar's Dashboard link and the logo go to a bare "/", so a choice kept
 * only in the address (?client=) or in the screen's state was lost on the way
 * back, and the Dashboard opened on the first client by name. A browser that
 * refuses site data throws on sessionStorage; the choice is then simply not kept.
 */

const KEY = "socialytics.dashboard.client";

/** The id of the client last chosen in this tab, or null. */
export function rememberedClient(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Keeps the chosen client for the next visit to the Dashboard in this tab. */
export function rememberClient(id: string): void {
  try {
    window.sessionStorage.setItem(KEY, id);
  } catch {
    // Site data refused: the Dashboard opens on its first client, as before.
  }
}
