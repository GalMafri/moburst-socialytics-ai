// @vitest-environment node
// 20261202160000_tl_linkedin_posting.sql, applied to PGlite: a thought
// leadership person's LinkedIn connection, the sign-ins under way and the
// per-piece post intents are for the server only (no browser role reads them);
// the member's token is kept only sealed, on the connection row; the migration
// never touches Vault (Lovable Cloud refuses migrations that do); one post
// intent per piece; removing the person takes the connection and its token
// with it; the file can be run twice.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const FILE = "20261202160000_tl_linkedin_posting.sql";
const migration = readFileSync(join(functionsDir, "..", "migrations", FILE), "utf8");

const A = "00000000-0000-4000-8000-000000000001";
const P1 = "00000000-0000-4000-8000-000000000020";
const P2 = "00000000-0000-4000-8000-000000000021";
const PC = "00000000-0000-4000-8000-000000000030";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
create function public.is_oauth_session() returns boolean language sql stable as $$ select false $$;
grant usage on schema public to anon, authenticated, service_role;
create table public.clients (id uuid primary key);
create table public.tl_people (id uuid primary key, client_id uuid not null references public.clients(id) on delete cascade, unique (id, client_id));
create table public.tl_pieces (id uuid primary key, person_id uuid not null, client_id uuid not null, unique (id, client_id),
  foreign key (person_id, client_id) references public.tl_people(id, client_id) on delete cascade);
insert into public.clients values ('${A}');
insert into public.tl_people values ('${P1}', '${A}'), ('${P2}', '${A}');
insert into public.tl_pieces values ('${PC}', '${P1}', '${A}');
`;

/* eslint-disable @typescript-eslint/no-explicit-any -- Rows of an ad hoc query. */
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(migration);
});
afterAll(async () => { await db.close(); });

const asRole = async (role: string, sql: string) => {
  await db.query("select set_config('request.jwt.claim.role', $1, false)", [role]);
  await db.exec(`set role ${role}`);
  try { return await db.query<any>(sql); } finally {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.role', '', false)");
  }
};

const TABLES = ["tl_linkedin_connections", "tl_linkedin_pending", "tl_linkedin_posts"];

describe(FILE, () => {
  it("can be applied again", async () => {
    await db.exec(migration);
  });

  it("keeps the tables from every browser role", async () => {
    for (const t of TABLES) {
      for (const role of ["anon", "authenticated"]) {
        await expect(asRole(role, `select * from public.${t}`), `${role} reads ${t}`).rejects.toThrow(/permission denied/);
      }
      const { rows } = await db.query<any>(`select relrowsecurity from pg_class where oid = 'public.${t}'::regclass`);
      expect(rows[0].relrowsecurity, t).toBe(true);
    }
  });

  it("never touches Vault", () => {
    expect(migration).not.toMatch(/vault/i);
  });

  it("keeps the token only sealed, on the connection row", async () => {
    const { rows } = await db.query<any>(`select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name = any($1) and column_name ~ 'token'`, [TABLES]);
    expect(rows).toEqual([{ table_name: "tl_linkedin_connections", column_name: "token_sealed" }]);
    await expect(db.exec(`insert into public.tl_linkedin_connections (person_id, client_id, token_sealed) values ('${P1}', '${A}', 'AQV-plain-token')`)).rejects.toThrow(/check/);
  });

  it("takes the connection and its sealed token with the person", async () => {
    await db.exec(`insert into public.tl_linkedin_connections (person_id, client_id, member_urn, expires_at, token_sealed) values ('${P2}', '${A}', 'urn:li:person:x', now() + interval '60 days', 'v1:aXY=:c2VhbGVk')`);
    await db.exec(`delete from public.tl_people where id = '${P2}'`);
    expect((await db.query<any>(`select count(*)::int as n from public.tl_linkedin_connections where person_id = '${P2}'`)).rows[0].n).toBe(0);
  });

  it("holds one post intent per piece, in a known state", async () => {
    await db.exec(`insert into public.tl_linkedin_posts (piece_id, client_id, person_id, status) values ('${PC}', '${A}', '${P1}', 'posting')`);
    await expect(db.exec(`insert into public.tl_linkedin_posts (piece_id, client_id, person_id, status) values ('${PC}', '${A}', '${P1}', 'posting')`)).rejects.toThrow(/duplicate key/);
    await expect(db.exec(`update public.tl_linkedin_posts set status = 'maybe' where piece_id = '${PC}'`)).rejects.toThrow(/check/);
  });

  it("has the OAuth write guards on every new table", () => {
    for (const t of TABLES) for (const op of ["insert", "update", "delete"]) {
      expect(migration).toContain(`create policy "OAuth sessions cannot ${op}" on public.${t}`);
    }
  });
});
