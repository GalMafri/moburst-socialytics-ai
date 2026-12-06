// @vitest-environment node
// 20261206090000_sprout_profile_one_client.sql, applied twice to PGlite. One
// Sprout account belongs to one client (owner, 2 Dec 2026; QA 2 Dec 2026,
// F1-10): Client setup let staff assign an account another client held, and
// both clients then read and published to it. An account is held by a client
// while its row is in use, or parked by the one-account-per-network rule (a
// parked row stays the client's, _shared/lifecycle/accounts.ts). A row a
// person switched off holds nothing, and neither does an archived or demo
// client's row. Bringing an archived client back is refused while another
// client uses one of its accounts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261206090000_sprout_profile_one_client.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.clients (
  id uuid primary key default gen_random_uuid(), name text not null, archived_at timestamptz, demo_job_id uuid);
create table public.sprout_profiles (
  id uuid primary key default gen_random_uuid(), client_id uuid not null references public.clients(id) on delete cascade,
  sprout_profile_id bigint not null, profile_name text default '', native_name text default '', network_type text not null default 'instagram',
  native_link text default '', is_active boolean default true, assigned_at timestamptz default now(), parked_at timestamptz, parked_reason text,
  unique (client_id, sprout_profile_id));
`;

let db: PGlite;
const ids: Record<string, string> = {};
const assign = (client: string, profile: number, extra: { is_active?: boolean | null; parked?: boolean } = {}) =>
  db.query(`insert into public.sprout_profiles (client_id, sprout_profile_id, profile_name, is_active, parked_at) values ($1, $2, $3, $4, $5)`,
    [ids[client], profile, `Profile ${profile}`, extra.is_active === undefined ? true : extra.is_active, extra.parked ? new Date().toISOString() : null]);
const refused = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as Error).message; }
  return null;
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  for (const name of ["Parure", "Moburst", "Faranak", "Northwind", "Uproar"]) {
    ids[name] = (await db.query<{ id: string }>(`insert into public.clients (name) values ($1) returning id`, [name])).rows[0].id;
  }
  ids.Old = (await db.query<{ id: string }>(`insert into public.clients (name, archived_at) values ('Old brand', now()) returning id`)).rows[0].id;
  ids.Demo = (await db.query<{ id: string }>(`insert into public.clients (name, demo_job_id) values ('Parure demo', gen_random_uuid()) returning id`)).rows[0].id;
  // Rows already there before the rule: an archived client's account in use, a parked one, one a person switched off.
  await assign("Old", 500);
  await assign("Moburst", 600, { is_active: false, parked: true });
  await assign("Faranak", 700, { is_active: false });
  await assign("Parure", 100);
  await db.exec(migration);
  await db.exec(migration);
}, 30_000);
afterAll(async () => { await db.close(); });

describe("one Sprout account, one client", () => {
  it("refuses an account another client uses, and names that client", async () => {
    expect(await refused(assign("Moburst", 100))).toBe('The Sprout account "Profile 100" is already used by Parure.');
  });
  it("lets the client that holds an account save it again", async () => {
    await db.query(`insert into public.sprout_profiles (client_id, sprout_profile_id, network_type, is_active) values ($1, 100, 'instagram', true)
      on conflict (client_id, sprout_profile_id) do update set profile_name = 'Parure IG'`, [ids.Parure]);
    const { rows } = await db.query<{ n: number }>(`select count(*)::int n from public.sprout_profiles where sprout_profile_id = 100`);
    expect(rows[0].n).toBe(1);
  });
  it("counts an account the one-per-network rule parked as still its client's", async () => {
    expect(await refused(assign("Northwind", 600))).toBe('The Sprout account "Profile 600" is already used by Moburst.');
  });
  it("frees an account a person switched off", async () => {
    expect(await refused(assign("Northwind", 700))).toBeNull();
  });
  it("frees an archived client's accounts for a live client", async () => {
    expect(await refused(assign("Uproar", 500))).toBeNull();
  });
  it("never counts a demo client's row", async () => {
    expect(await refused(assign("Demo", 100))).toBeNull();
  });
  it("refuses to switch an account back on while another client uses it", async () => {
    await assign("Faranak", 800, { is_active: false });
    await assign("Uproar", 800);
    expect(await refused(db.query(`update public.sprout_profiles set is_active = true where client_id = $1 and sprout_profile_id = 800`, [ids.Faranak])))
      .toBe('The Sprout account "Profile 800" is already used by Uproar.');
  });
  it("refuses to bring back an archived client while another client uses one of its accounts", async () => {
    expect(await refused(db.query(`update public.clients set archived_at = null where id = $1`, [ids.Old])))
      .toBe('The Sprout account "Profile 500" is already used by Uproar.');
  });
  it("frees the accounts of a client that is archived", async () => {
    await assign("Parure", 900);
    await db.query(`update public.clients set archived_at = now() where id = $1`, [ids.Parure]);
    expect(await refused(assign("Northwind", 900))).toBeNull();
  });
  it("holds the rule under the unique index too, whatever a row says of its client", async () => {
    await assign("Northwind", 1000);
    // A write that claims the client is not live is read from clients instead.
    expect(await refused(db.query(`insert into public.sprout_profiles (client_id, sprout_profile_id, network_type, client_live) values ($1, 1000, 'instagram', false)`, [ids.Uproar])))
      .toBe('The Sprout account "1000" is already used by Northwind.');
    const { rows } = await db.query<{ indexdef: string }>(`select indexdef from pg_indexes where indexname = 'sprout_profiles_one_client'`);
    expect(rows[0].indexdef).toMatch(/UNIQUE INDEX/);
  });
});
