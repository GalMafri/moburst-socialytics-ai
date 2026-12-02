// @vitest-environment node
// 20261202160000_tl_linkedin_posting.sql, applied to PGlite with a stand-in
// Vault: a thought leadership person's LinkedIn connection, the sign-ins under
// way and the per-piece post intents are for the server only (no browser role
// reads them); the member's token lives in Vault, saved, read and cleared only
// by the service role; one post intent per piece; removing a connection, or the
// person, takes the token with it; the file can be run twice.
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
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text);
create function vault.create_secret(s text, n text, d text) returns uuid language sql as $$ insert into vault.secrets (secret, name, description) values (s, n, d) returning id $$;
create function vault.update_secret(i uuid, s text) returns void language sql as $$ update vault.secrets set secret = s where id = i $$;
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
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

  it("saves, reads and clears a person's token in Vault for the server only", async () => {
    await asRole("service_role", `select public.tl_linkedin_token_save('${P1}', 'token-one')`);
    await asRole("service_role", `select public.tl_linkedin_token_save('${P1}', 'token-two')`);
    const read = await asRole("service_role", `select public.tl_linkedin_token_read('${P1}') as t`);
    expect(read.rows[0].t).toBe("token-two");
    const { rows } = await db.query<any>(`select count(*)::int as n from vault.secrets where name = 'socialytics_tl_linkedin_${P1}'`);
    expect(rows[0].n).toBe(1);
    for (const role of ["anon", "authenticated"]) {
      await expect(asRole(role, `select public.tl_linkedin_token_read('${P1}')`)).rejects.toThrow();
      await expect(asRole(role, `select public.tl_linkedin_token_save('${P1}', 'x')`)).rejects.toThrow();
      await expect(asRole(role, `select public.tl_linkedin_token_clear('${P1}')`)).rejects.toThrow();
    }
    await asRole("service_role", `select public.tl_linkedin_token_clear('${P1}')`);
    expect((await asRole("service_role", `select public.tl_linkedin_token_read('${P1}') as t`)).rows[0].t).toBeNull();
  });

  it("keeps no token in a table column", async () => {
    const { rows } = await db.query<any>(`select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name = any($1) and column_name ~ 'token'`, [TABLES]);
    expect(rows).toEqual([]);
  });

  it("takes the token with the connection, and the connection with the person", async () => {
    await asRole("service_role", `select public.tl_linkedin_token_save('${P2}', 'token-p2')`);
    await db.exec(`insert into public.tl_linkedin_connections (person_id, client_id, member_urn, expires_at) values ('${P2}', '${A}', 'urn:li:person:x', now() + interval '60 days')`);
    await db.exec(`delete from public.tl_people where id = '${P2}'`);
    expect((await db.query<any>(`select count(*)::int as n from public.tl_linkedin_connections where person_id = '${P2}'`)).rows[0].n).toBe(0);
    expect((await db.query<any>(`select count(*)::int as n from vault.secrets where name = 'socialytics_tl_linkedin_${P2}'`)).rows[0].n).toBe(0);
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
