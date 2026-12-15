/* eslint-disable @typescript-eslint/no-explicit-any -- A query double. */
// A small stand-in for the supabase client the Thought leadership screens use:
// table reads filtered by eq, neq, in, is, gte and lte, the function call, the
// session and the public image address. The sweep answers as the function
// does, with spend (on unless a test turns it off).

export interface FakeState {
  userId: string | null;
  tables: Record<string, any[]>;
  invoked: Array<{ name: string; body: Record<string, unknown> }>;
  answer: (body: Record<string, unknown>) => { data: unknown; error: unknown };
  spend: boolean;
  /** Tables whose reads have not answered yet (they never resolve while listed). */
  slow?: Set<string>;
  /** Tables whose reads answer with an error. */
  failing?: Set<string>;
  /** Calls to the function (other than the sweep) are recorded and never answer: a paid or slow action in flight. */
  hang?: boolean;
}

export function fakeState(): FakeState {
  return { userId: "u-staff", tables: {}, invoked: [], answer: () => ({ data: { ok: true }, error: null }), spend: true };
}

export function makeSupabase(state: FakeState) {
  const from = (table: string) => {
    const filters: Array<(r: any) => boolean> = [];
    let limit: number | null = null;
    const rows = () => {
      const all = (state.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return limit === null ? all : all.slice(0, limit);
    };
    const q: any = {
      select: () => q,
      order: () => q,
      range: () => q,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return q; },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return q; },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return q; },
      gte: (c: string, v: string) => { filters.push((r) => r[c] != null && r[c] >= v); return q; },
      lte: (c: string, v: string) => { filters.push((r) => r[c] != null && r[c] <= v); return q; },
      limit: (n: number) => { limit = n; return q; },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (ok: any, bad: any) => (state.slow?.has(table) ? new Promise(() => undefined) : state.failing?.has(table) ? Promise.resolve({ data: null, error: new Error("offline") }) : Promise.resolve({ data: rows(), error: null })).then(ok, bad),
    };
    return q;
  };
  return {
    auth: {
      getSession: async () => ({ data: { session: state.userId ? { user: { id: state.userId }, access_token: "jwt" } : null } }),
      getUser: async () => ({ data: { user: state.userId ? { id: state.userId } : null } }),
    },
    from,
    functions: {
      invoke: async (name: string, opts: { body: Record<string, unknown> }) => {
        state.invoked.push({ name, body: opts.body });
        if (opts.body.action === "client.sweep") return { data: { pieces: 0, people: 0, images: 0, spend: state.spend }, error: null };
        if (state.hang) return new Promise<never>(() => undefined);
        return state.answer(opts.body);
      },
    },
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://media.example/${path}` } }) }) },
  };
}

/** Every text node on the page, joined: what a person reads. */
export const pageText = () => document.body.textContent ?? "";

/** Words about the tool's own state, limits or setup that never belong on a screen. */
export const TOOL_STATE = /not configured|unavailable|limit reached|spend|switched off|turned off|quota|api key/i;
