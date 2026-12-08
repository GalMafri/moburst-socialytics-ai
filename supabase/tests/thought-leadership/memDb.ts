// A small in-memory stand-in for the supabase-js client for the thought
// leadership tests: a copy of supabase/tests/social-read/memDb.ts (which stays
// as it is) with what these jobs need on top:
//   - scheduled_jobs keeps the migration's defaults (queued, no attempts,
//     three tries) and its one-open-job indexes: inserting a second open job
//     of a kind for the same person, piece or client answers a Postgres-style
//     unique violation ({ code: "23505" }) and writes nothing;
//   - neq, lt, gt, gte, ilike, contains and not(column, "is", null) filters,
//     and delete();
//   - with options.now, a scheduled_jobs row inserted without created_at gets
//     that time (the column's default), so limits counted on it can be tested;
//   - rpc, answered by the handlers a test passes;
//   - storage.from(bucket).list(folder), .upload(path, body, { upsert }),
//     .download(path) and .remove(paths) over a set of object paths per
//     bucket (a seeded path downloads as a few JPEG bytes, an uploaded one as
//     what was uploaded).
// A write is read back only with .select(), single() refuses anything but
// one row, upsert works on the named conflict columns. Every write is kept in
// `writes`.

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;
type DbError = { message: string; code?: string };

let seq = 0;
const newId = () => `id-${++seq}`;

// "payload->>person_id" (PostgREST JSON paths) reads like "payload.person_id".
const field = (r: Row, key: string): unknown => key.replace(/->>?/g, ".").split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Row)[k] : undefined), r);

const OPEN = ["queued", "running"];
/** What each kind's one-open-job index is on (migration 20261130090000). */
const ONE_OPEN: Record<string, (r: Row) => unknown> = {
  tl_read: (r) => field(r, "payload.person_id"),
  tl_learn: (r) => field(r, "payload.person_id"),
  tl_plan: (r) => field(r, "payload.person_id"),
  tl_pref: (r) => field(r, "payload.person_id"),
  tl_draft: (r) => field(r, "payload.piece_id"),
  tl_image: (r) => field(r, "payload.piece_id"),
  tl_proof: (r) => r.client_id,
};
const DEFAULTS: Record<string, Row> = {
  scheduled_jobs: { status: "queued", attempts: 0, max_attempts: 3, lease_until: null, reason: null, result: null, started_at: null, finished_at: null },
};

export interface MemDbOptions {
  /** Object paths per storage bucket. */
  files?: Record<string, string[]>;
  /** rpc handlers by function name. */
  rpc?: Record<string, (args: Record<string, unknown>) => unknown>;
  /** The time a scheduled_jobs insert without created_at is given (off unless set). */
  now?: () => Date;
}

export function memDb(seed: Record<string, Row[]> = {}, options: MemDbOptions = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [t, rows] of Object.entries(seed)) tables[t] = rows.map((r) => ({ ...(DEFAULTS[t] ?? {}), ...r }));
  const writes: Array<{ table: string; op: string; rows: Row[] }> = [];
  const table = (t: string) => (tables[t] ??= []);
  const files: Record<string, Set<string>> = {};
  for (const [bucket, paths] of Object.entries(options.files ?? {})) files[bucket] = new Set(paths);
  const bucketFiles = (b: string) => (files[b] ??= new Set());
  const bodies = new Map<string, Uint8Array>();
  const SEEDED = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);

  /** The one-open-job indexes on scheduled_jobs: the row an insert would collide with. */
  const collides = (rows: Row[], r: Row): boolean => {
    const key = ONE_OPEN[String(r.kind)];
    if (!key || !OPEN.includes(String(r.status))) return false;
    return rows.some((x) => x.kind === r.kind && OPEN.includes(String(x.status)) && key(x) != null && key(x) === key(r));
  };

  function from(name: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: Row[] = [];
    let patch: Row = {};
    let conflict: string[] = [];
    let ignoreDuplicates = false;
    let returning = false;
    let columns = "*";
    let single: "one" | "maybe" | null = null;
    let limit: number | null = null;
    const filters: Filter[] = [];

    const run = (): { data: unknown; error: DbError | null } => {
      const rows = table(name);
      let out: Row[] = [];
      if (op === "insert") {
        out = payload.map((r) => ({ id: newId(), ...(DEFAULTS[name] ?? {}), ...r }));
        if (name === "scheduled_jobs" && options.now) for (const r of out) r.created_at ??= options.now().toISOString();
        if (name === "scheduled_jobs") {
          const after: Row[] = [...rows];
          for (const r of out) {
            if (collides(after, r)) {
              return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint "scheduled_jobs_one_open_${String(r.kind)}"` } };
            }
            after.push(r);
          }
        }
        rows.push(...out);
      } else if (op === "upsert") {
        for (const r of payload) {
          const hit = rows.find((x) => conflict.every((c) => x[c] === r[c]));
          if (hit) {
            if (ignoreDuplicates) continue;
            Object.assign(hit, r);
            out.push(hit);
          } else {
            const row = { id: newId(), ...(DEFAULTS[name] ?? {}), ...r };
            rows.push(row);
            out.push(row);
          }
        }
      } else if (op === "update") {
        out = rows.filter((r) => filters.every((f) => f(r)));
        for (const r of out) Object.assign(r, patch);
      } else if (op === "delete") {
        out = rows.filter((r) => filters.every((f) => f(r)));
        tables[name] = rows.filter((r) => !out.includes(r));
      } else {
        const joined = /clients!inner\(/.test(columns)
          ? rows.map((r) => ({ ...r, clients: table("clients").find((c) => c.id === r.client_id) })).filter((r) => r.clients)
          : rows;
        out = joined.filter((r) => filters.every((f) => f(r)));
        if (limit !== null) out = out.slice(0, limit);
      }
      if (op !== "select") writes.push({ table: name, op, rows: out.map((r) => ({ ...r })) });
      const data = op === "select" || returning ? out.map((r) => ({ ...r })) : null;
      if (single) {
        if (single === "one" && (!data || data.length !== 1)) return { data: null, error: { message: `expected one row, got ${data?.length ?? 0}` } };
        return { data: data?.[0] ?? null, error: null };
      }
      return { data, error: null };
    };

    const b = {
      select(cols = "*") {
        columns = cols;
        if (op !== "select") returning = true;
        return b;
      },
      insert(rows: Row | Row[]) {
        op = "insert";
        payload = Array.isArray(rows) ? rows : [rows];
        return b;
      },
      upsert(rows: Row | Row[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
        op = "upsert";
        payload = Array.isArray(rows) ? rows : [rows];
        conflict = (o.onConflict ?? "id").split(",").map((s) => s.trim());
        ignoreDuplicates = !!o.ignoreDuplicates;
        return b;
      },
      update(p: Row) {
        op = "update";
        patch = p;
        return b;
      },
      delete() {
        op = "delete";
        return b;
      },
      eq(k: string, v: unknown) {
        filters.push((r) => field(r, k) === v);
        return b;
      },
      neq(k: string, v: unknown) {
        filters.push((r) => field(r, k) !== v);
        return b;
      },
      lt(k: string, v: string | number) {
        filters.push((r) => field(r, k) != null && (field(r, k) as string | number) < v);
        return b;
      },
      gt(k: string, v: string | number) {
        filters.push((r) => field(r, k) != null && (field(r, k) as string | number) > v);
        return b;
      },
      gte(k: string, v: string | number) {
        filters.push((r) => field(r, k) != null && (field(r, k) as string | number) >= v);
        return b;
      },
      /** Case-insensitive match; % matches any run of characters. */
      ilike(k: string, pattern: string) {
        const re = new RegExp(`^${pattern.split("%").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
        filters.push((r) => typeof field(r, k) === "string" && re.test(field(r, k) as string));
        return b;
      },
      /** An array column holding every given value. */
      contains(k: string, vs: unknown[]) {
        filters.push((r) => Array.isArray(field(r, k)) && vs.every((v) => (field(r, k) as unknown[]).includes(v)));
        return b;
      },
      in(k: string, vs: unknown[]) {
        filters.push((r) => vs.includes(field(r, k)));
        return b;
      },
      is(k: string, v: unknown) {
        filters.push((r) => (field(r, k) ?? null) === v);
        return b;
      },
      not(k: string, operator: string, v: unknown) {
        if (operator !== "is" || v !== null) throw new Error(`memDb: not(${k}, ${operator}, ${String(v)}) is not modelled`);
        filters.push((r) => (field(r, k) ?? null) !== null);
        return b;
      },
      order() {
        return b;
      },
      limit(n: number) {
        limit = n;
        return b;
      },
      single() {
        single = "one";
        return b;
      },
      maybeSingle() {
        single = "maybe";
        return b;
      },
      then<T>(resolve: (v: { data: unknown; error: DbError | null }) => T, reject?: (e: unknown) => T) {
        try {
          return Promise.resolve(resolve(run()));
        } catch (e) {
          return reject ? Promise.resolve(reject(e)) : Promise.reject(e);
        }
      },
    };
    return b;
  }

  async function rpc(fn: string, args: Record<string, unknown> = {}) {
    const handler = options.rpc?.[fn];
    if (!handler) return { data: null, error: { message: `memDb: no rpc handler for ${fn}` } };
    return { data: await handler(args), error: null };
  }

  const storage = {
    from(bucket: string) {
      const set = bucketFiles(bucket);
      return {
        /** The files and folders directly in `folder`, as storage-js lists them (a folder's id is null). */
        async list(folder = "", o: { limit?: number } = {}) {
          const prefix = folder.replace(/\/+$/, "");
          const start = prefix ? `${prefix}/` : "";
          const seen = new Map<string, { name: string; id: string | null }>();
          for (const p of set) {
            if (!p.startsWith(start)) continue;
            const rest = p.slice(start.length);
            const slash = rest.indexOf("/");
            const name = slash < 0 ? rest : rest.slice(0, slash);
            if (!seen.has(name)) seen.set(name, { name, id: slash < 0 ? `obj-${p}` : null });
          }
          const data = [...seen.values()].slice(0, o.limit ?? 100);
          return { data, error: null };
        },
        /** Stores an object; a path already there is refused unless upsert is set, as storage-js does. */
        async upload(path: string, body: unknown, o: { contentType?: string; upsert?: boolean } = {}) {
          if (set.has(path) && !o.upsert) return { data: null, error: { message: "The resource already exists" } };
          set.add(path);
          if (body instanceof Uint8Array) bodies.set(`${bucket}/${path}`, body);
          writes.push({ table: `storage:${bucket}`, op: "upload", rows: [{ name: path, contentType: o.contentType ?? null, size: (body as { length?: number } | null)?.length ?? null }] });
          return { data: { path }, error: null };
        },
        /** An object's bytes as a Blob, as storage-js answers; a missing path is an error. */
        async download(path: string) {
          if (!set.has(path)) return { data: null, error: { message: "Object not found" } };
          return { data: new Blob([bodies.get(`${bucket}/${path}`) ?? SEEDED]), error: null };
        },
        async remove(paths: string[]) {
          const removed = paths.filter((p) => set.delete(p));
          writes.push({ table: `storage:${bucket}`, op: "remove", rows: removed.map((name) => ({ name })) });
          return { data: removed.map((name) => ({ name })), error: null };
        },
      };
    },
  };

  return { db: { from, rpc, storage }, tables, writes, rows: (t: string) => table(t), files: (bucket: string) => [...bucketFiles(bucket)].sort() };
}
