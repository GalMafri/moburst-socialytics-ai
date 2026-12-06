/* eslint-disable @typescript-eslint/no-explicit-any -- A query double. */
// One stand-in for the supabase client that any page can run on (the button
// harness, QA 6 Dec 2026). Reads answer from `tables` (filtered by eq, neq, in,
// is, gte, lte; any other filter is let through). Writes, function calls and
// rpc calls are recorded and, while `hang` is on, never answer: a paid or slow
// action in flight. rpc names that read (get_, is_, has_, list_, ...) always
// answer from `rpcs`, so a page can draw itself.

export interface Backend {
  tables: Record<string, any[]>;
  rpcs: Record<string, unknown>;
  /** A read a page needs to draw itself, by function name: its answer, or a function of the body that answers (undefined = not a read). */
  functions: Record<string, unknown>;
  /** Everything a press sent: writes, function calls, rpc calls, uploads. */
  calls: Array<{ kind: "write" | "function" | "rpc" | "upload"; name: string; body?: unknown }>;
  hang: boolean;
  /** Writes, functions and rpc calls answer with a refusal (a 4xx, which is never sent again). */
  fail: boolean;
  /** How long a function read takes to answer, in ms: a slow read the screen has to show as busy. */
  readDelay: number;
  userId: string;
}

export function backend(): Backend {
  return { tables: {}, rpcs: {}, functions: {}, calls: [], hang: true, fail: false, readDelay: 0, userId: "u-staff" };
}

const READ_RPC = /^(get_|is_|has_|can_|list_|read_|strategy_only|my_|current_)/;
const never = () => new Promise<never>(() => undefined);
const refused = () => ({ message: "refused", code: "42501", status: 403, context: { status: 403 } });
/** What a call that is not a plain read answers: nothing (in flight), a refusal, or success. */
const answerWrite = (b: Backend, ok: unknown) => (b.hang ? never() : Promise.resolve(b.fail ? { data: null, error: refused() } : { data: ok, error: null }));

export function makeSupabase(b: Backend) {
  const from = (table: string) => {
    const filters: Array<(r: any) => boolean> = [];
    let limit: number | null = null;
    let write: "insert" | "update" | "delete" | "upsert" | null = null;
    let values: unknown;
    const rows = () => {
      const all = (b.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return limit === null ? all : all.slice(0, limit);
    };
    const answer = (one: boolean) => {
      if (write) { b.calls.push({ kind: "write", name: `${table}.${write}`, body: values }); return answerWrite(b, null); }
      return Promise.resolve({ data: one ? rows()[0] ?? null : rows(), error: null });
    };
    const q: any = {
      select: () => q, order: () => q, range: () => q, not: () => q, or: () => q, ilike: () => q, like: () => q, contains: () => q, gt: () => q, lt: () => q, filter: () => q, match: () => q, textSearch: () => q, overlaps: () => q,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return q; },
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return q; },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return q; },
      gte: (c: string, v: string) => { filters.push((r) => r[c] != null && r[c] >= v); return q; },
      lte: (c: string, v: string) => { filters.push((r) => r[c] != null && r[c] <= v); return q; },
      limit: (n: number) => { limit = n; return q; },
      insert: (v: unknown) => { write = "insert"; values = v; return q; },
      update: (v: unknown) => { write = "update"; values = v; return q; },
      upsert: (v: unknown) => { write = "upsert"; values = v; return q; },
      delete: () => { write = "delete"; return q; },
      maybeSingle: () => answer(true),
      single: () => answer(true),
      then: (ok: any, bad: any) => answer(false).then(ok, bad),
    };
    return q;
  };
  const channel: any = { on: () => channel, subscribe: () => channel, unsubscribe: () => undefined };
  return {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: b.userId }, access_token: "jwt" } } }),
      getUser: async () => ({ data: { user: { id: b.userId } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
    from,
    rpc: (name: string, args?: unknown) => {
      if (READ_RPC.test(name) || name in b.rpcs) return Promise.resolve({ data: b.rpcs[name] ?? null, error: null });
      b.calls.push({ kind: "rpc", name, body: args });
      return answerWrite(b, b.rpcs[name] ?? null);
    },
    functions: {
      invoke: (name: string, opts?: { body?: unknown }) => {
        // A function with an answer in `functions` is a read the page needs to draw itself: it always answers, and is not what a press sent.
        if (name in b.functions) {
          const given = b.functions[name];
          const answer = typeof given === "function" ? (given as (body: unknown) => unknown)(opts?.body) : given;
          if (answer !== undefined) return new Promise((resolve) => setTimeout(() => resolve({ data: answer, error: null }), b.readDelay));
        }
        b.calls.push({ kind: "function", name, body: opts?.body });
        return answerWrite(b, { ok: true });
      },
    },
    channel: () => channel,
    removeChannel: () => undefined,
    storage: {
      from: (bucket: string) => ({
        upload: (path: string) => { b.calls.push({ kind: "upload", name: `${bucket}/${path}` }); return answerWrite(b, { path }); },
        remove: (paths: string[]) => { b.calls.push({ kind: "upload", name: `${bucket} remove ${paths.join(",")}` }); return answerWrite(b, []); },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://media.example/${bucket}/${path}` } }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://media.example/signed/${bucket}/${path}` }, error: null }),
        createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://media.example/signed/${bucket}/${p}` })), error: null }),
        list: async () => ({ data: [], error: null }),
        download: async () => ({ data: new Blob(["x"]), error: null }),
      }),
    },
  };
}
