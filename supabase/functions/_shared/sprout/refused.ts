// supabase/functions/_shared/sprout/refused.ts
//
// A page that left the agency's Sprout account while the client still lists it.
// Sprout answers every read that names it with 403 "Unauthorized customer
// profile IDs in request: [id, ...]" (live check, 8 Dec 2026: Wendover's
// LinkedIn page). One such page must never fail a client's whole read, so every
// Sprout read that sends a list of profile ids goes through readLeavingOutRefused:
// it drops the pages Sprout refuses, reads the rest and names the ones left out.

/** Sprout refused the request because it names pages the account no longer has; ids are those pages. */
export class RefusedProfiles extends Error {
  constructor(readonly ids: number[], message: string) { super(message); }
}

/** The page ids in Sprout's "Unauthorized customer profile IDs in request: [1, 2]" answer. */
export function refusedProfileIds(status: number, text: string): number[] {
  if (status !== 403) return [];
  const m = /Unauthorized customer profile IDs[^[]*\[([^\]]*)\]/i.exec(text);
  return m ? m[1].split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0) : [];
}

/** The error a reader throws for a failed Sprout answer that names refused pages, or null when it names none. */
export function refusedProfiles(status: number, text: string, message: string): RefusedProfiles | null {
  const ids = refusedProfileIds(status, text);
  return ids.length ? new RefusedProfiles(ids, message) : null;
}

/**
 * Runs read with the pages Sprout accepts. A RefusedProfiles error drops the pages it names (only ones this read sent,
 * each once) and reads again with the rest. result is null when no page is left; refused names the pages left out.
 * Any other error is the read's own and is thrown.
 */
export async function readLeavingOutRefused<T>(
  ids: Array<string | number>,
  read: (live: string[]) => Promise<T>,
  already: Iterable<string | number> = [],
): Promise<{ result: T | null; live: string[]; refused: string[] }> {
  const refused = new Set<string>([...already].map(String));
  for (;;) {
    const live = ids.map(String).filter((id) => !refused.has(id));
    if (live.length === 0) return { result: null, live, refused: [...refused] };
    try {
      return { result: await read(live), live, refused: [...refused] };
    } catch (err) {
      const fresh = err instanceof RefusedProfiles ? err.ids.map(String).filter((id) => live.includes(id)) : [];
      if (!fresh.length) throw err;
      for (const id of fresh) refused.add(id);
    }
  }
}
