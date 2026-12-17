// @vitest-environment node
// 20261217100000_calendar_approval_links.sql (Lital, 17 Dec 2026: an approval
// link for a client's calendar week). Two tables: the links, each with a frozen
// snapshot of the posts it was sent with, and the client's answers. Staff read
// the links; staff and the client's own users read the answers; nobody writes
// either except the calendar-approval function with the service role.
//
// Read as text, then applied to PGlite twice (as a rerun would) and used as
// each role: a person who is not staff never sees a link (its token is the
// key to the page), and a client user sees only their own client's answers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const FILE = "20261217100000_calendar_approval_links.sql";
const raw = readFileSync(join(functionsDir, "..", "migrations", FILE), "utf8");
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

describe(`${FILE}, as text`, () => {
  it("turns on row security for both tables", () => {
    expect(sql).toContain("alter table public.calendar_approval_links enable row level security");
    expect(sql).toContain("alter table public.calendar_approval_feedback enable row level security");
  });

  it("lets staff read the links, and staff or the client's users read the answers, and nothing else", () => {
    expect(sql).toMatch(/create policy "[^"]+" on public\.calendar_approval_links for select to authenticated using \(public\.is_moburst_staff\(\)\)/);
    expect(sql).toMatch(/create policy "[^"]+" on public\.calendar_approval_feedback for select to authenticated using \(public\.is_moburst_staff\(\) or public\.is_client_member\(client_id\)\)/);
    // The only write policies are the restrictive OAuth guards every table carries (schema-guards.test.ts): they grant nothing.
    const writes = [...sql.matchAll(/create policy "([^"]+)"[^;]*?for (insert|update|delete|all)\b[^;]*;/g)];
    expect(writes.length).toBe(6);
    for (const w of writes) expect(w[0]).toMatch(/^create policy "OAuth sessions cannot (insert|update|delete)" on public\.calendar_approval_(links|feedback) as restrictive for /);
    expect(sql).toContain("revoke all on public.calendar_approval_links from anon");
    expect(sql).toContain("revoke all on public.calendar_approval_feedback from anon");
  });

  it("holds the limits the design fixed", () => {
    expect(sql).toMatch(/token text not null unique/);
    expect(sql).toContain("interval '30 days'");
    expect(sql).toMatch(/check \(kind in \('approve', ?'changes', ?'comment'\)\)/);
    expect(sql).toMatch(/char_length\(comment\) <= 2000/);
    expect(sql).toMatch(/char_length\(author_name\) between 1 and 80/);
  });

  it("never touches a design's rejected fields", () => {
    expect(sql).not.toContain("rejected_at");
    expect(sql).not.toContain("rejection_");
  });
});

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table public.who (id uuid, staff boolean, client uuid);
create function auth.uid() returns uuid language sql stable as $$ select id from public.who limit 1 $$;
create table public.clients (id uuid primary key, name text);
create table auth.users (id uuid primary key);
create function public.is_oauth_session() returns boolean language sql stable as $$ select false $$;
create function public.is_moburst_staff() returns boolean language sql stable as $$ select coalesce((select staff from public.who limit 1), false) $$;
create function public.is_client_member(_client_id uuid) returns boolean language sql stable as $$ select coalesce((select client = _client_id from public.who limit 1), false) $$;
grant usage on schema public to anon, authenticated;
grant select on public.who to anon, authenticated;
`;

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const ME = "33333333-3333-4333-8333-333333333333";

describe(`${FILE}, applied`, () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SETUP);
    await db.exec(raw);
    await db.exec(raw);
    await db.exec(`insert into public.clients values ('${A}', 'A'), ('${B}', 'B');`);
    await db.exec(`
      insert into public.calendar_approval_links (id, client_id, token, date_from, date_to, snapshot)
        values ('aaaaaaaa-0000-4000-8000-000000000001', '${A}', 'tok-a', '2026-12-21', '2026-12-27', '{}'),
               ('aaaaaaaa-0000-4000-8000-000000000002', '${B}', 'tok-b', '2026-12-21', '2026-12-27', '{}');
      insert into public.calendar_approval_feedback (link_id, client_id, post_key, kind, comment, author_name)
        values ('aaaaaaaa-0000-4000-8000-000000000001', '${A}', 'k1', 'approve', null, 'Dana'),
               ('aaaaaaaa-0000-4000-8000-000000000002', '${B}', 'k9', 'changes', 'Shorter', 'Lee');`);
  });
  afterAll(async () => { await db.close(); });

  const as = async (who: { staff: boolean; client: string | null }, query: string) => {
    await db.exec(`delete from public.who; insert into public.who values ('${ME}', ${who.staff}, ${who.client ? `'${who.client}'` : "null"});`);
    await db.exec("set role authenticated");
    try {
      return (await db.query<Record<string, unknown>>(query)).rows;
    } finally {
      await db.exec("reset role");
    }
  };

  it("gives a link thirty days", async () => {
    const rows = (await db.query<{ days: number }>("select extract(day from expires_at - created_at)::int as days from public.calendar_approval_links limit 1")).rows;
    expect(rows[0].days).toBe(30);
  });

  it("shows staff every link and every answer", async () => {
    expect(await as({ staff: true, client: null }, "select token from public.calendar_approval_links")).toHaveLength(2);
    expect(await as({ staff: true, client: null }, "select id from public.calendar_approval_feedback")).toHaveLength(2);
  });

  it("shows a client user no link and only their own client's answers", async () => {
    expect(await as({ staff: false, client: A }, "select token from public.calendar_approval_links")).toEqual([]);
    expect(await as({ staff: false, client: A }, "select post_key from public.calendar_approval_feedback")).toEqual([{ post_key: "k1" }]);
  });

  it("lets nobody signed in write an answer", async () => {
    await expect(as({ staff: true, client: null }, `insert into public.calendar_approval_feedback (link_id, client_id, post_key, kind, author_name) values ('aaaaaaaa-0000-4000-8000-000000000001', '${A}', 'k2', 'comment', 'X')`)).rejects.toThrow();
  });

  it("refuses an answer of a kind it does not know, or a comment over 2000 characters", async () => {
    await expect(db.exec(`insert into public.calendar_approval_feedback (link_id, client_id, post_key, kind, author_name) values ('aaaaaaaa-0000-4000-8000-000000000001', '${A}', 'k2', 'reject', 'X')`)).rejects.toThrow();
    await expect(db.exec(`insert into public.calendar_approval_feedback (link_id, client_id, post_key, kind, comment, author_name) values ('aaaaaaaa-0000-4000-8000-000000000001', '${A}', 'k2', 'comment', repeat('x', 2001), 'X')`)).rejects.toThrow();
  });
});
