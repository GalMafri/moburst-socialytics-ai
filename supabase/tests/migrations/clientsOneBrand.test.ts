// @vitest-environment node
// 20261202100000_clients_one_per_brand.sql, applied twice to PGlite. One brand is
// one client, whichever way a client is made (Client setup, the Sprout onboarding,
// anything later): Parure (16 Nov) and Parure La Plee (30 Nov 2026) were one brand
// made twice by hand. A new or restored active client may not share an active
// client's name or website (host and path); demo clients are left out.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261202100000_clients_one_per_brand.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.clients (
  id uuid primary key default gen_random_uuid(), name text not null, website_url text, archived_at timestamptz,
  demo_job_id uuid, field_sources jsonb, origin jsonb, created_at timestamptz default now());
create table public.sprout_profiles (client_id uuid, sprout_profile_id bigint, profile_name text, native_name text, network_type text, native_link text, is_active boolean,
  unique (client_id, sprout_profile_id));
create table public.sprout_profile_removals (client_id uuid, sprout_profile_id bigint);
`;

let db: PGlite;
const add = (name: string, site: string | null, extra = "") =>
  db.query<{ id: string }>(`insert into public.clients (name, website_url${extra ? ", demo_job_id" : ""}) values ($1, $2${extra ? ", gen_random_uuid()" : ""}) returning id`, [name, site]);
const refused = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return (e as Error).message; }
  return null;
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(`insert into public.clients (name, website_url) values
    ('Parure', 'https://parure.app/'), ('Moburst', 'Moburst.com'),
    ('Kitcaster by Moburst', 'https://www.moburst.com/services/organic/podcast-booking/'), ('Faranak', null)`);
  await db.exec(`insert into public.clients (name, website_url, archived_at) values ('Parure La Plee', 'www.parure.appParure La Plee', now())`);
  await db.exec(migration);
  await db.exec(migration);
}, 30_000);
afterAll(async () => { await db.close(); });

describe("client_site_key", () => {
  it("reads a website as host and path, and nothing that is not an address", async () => {
    const { rows } = await db.query<{ k: string | null }>(`select public.client_site_key(v) k from unnest(array[
      'https://parure.app/', 'parure.app', 'HTTP://WWW.Parure.app//', 'https://www.moburst.com/services/organic/podcast-booking/?a=1',
      'www.parure.appParure La Plee', 'parure', '', null]) v`);
    expect(rows.map((r) => r.k)).toEqual(["parure.app", "parure.app", "parure.app", "moburst.com/services/organic/podcast-booking", null, null, null, null]);
  });
});

describe("one brand, one client", () => {
  it("refuses a new client with an active client's website, and names it", async () => {
    expect(await refused(add("Parure La Plee", "parure.app"))).toBe("Parure is already a client.");
  });
  it("refuses a new client with an active client's name, whatever the case and spacing", async () => {
    expect(await refused(add("  faranak ", null))).toBe("Faranak is already a client.");
  });
  it("keeps a different page on the same site, and a new brand, apart", async () => {
    expect((await add("Uproar", "https://uproar.moburst.com/")).rows).toHaveLength(1);
    expect((await add("Moburst Podcasts", "https://www.moburst.com/podcasts")).rows).toHaveLength(1);
    expect((await add("New brand", null)).rows).toHaveLength(1);
  });
  it("leaves demo clients out", async () => {
    expect((await add("Parure", "https://parure.app", "demo")).rows).toHaveLength(1);
  });
  it("refuses to bring back an archived client while its brand is an active client", async () => {
    await db.exec(`update public.clients set website_url = 'https://parure.app' where name = 'Parure La Plee'`);
    expect(await refused(db.exec(`update public.clients set archived_at = null where name = 'Parure La Plee'`))).toBe("Parure is already a client.");
  });
  it("lets an existing client change its own details", async () => {
    await db.exec(`update public.clients set name = 'Parure', website_url = 'https://parure.app/en' where name = 'Parure' and demo_job_id is null`);
    const { rows } = await db.query<{ n: number }>(`select count(*)::int n from public.clients where name = 'Parure' and demo_job_id is null`);
    expect(rows[0].n).toBe(1);
  });
});

describe("sprout_onboard_client", () => {
  it("answers that the brand is already a client instead of failing", async () => {
    const { rows } = await db.query<{ r: { created: boolean; reason: string; client_id: string } }>(
      `select public.sprout_onboard_client('Faranak', null, '[{"id":"123","name":"Faranak","network_type":"instagram"}]'::jsonb) r`);
    expect(rows[0].r.created).toBe(false);
    expect(rows[0].r.reason).toBe("exists");
    const { rows: c } = await db.query<{ id: string }>(`select id from public.clients where name = 'Faranak'`);
    expect(rows[0].r.client_id).toBe(c[0].id);
  });
  it("still makes a client for a new brand", async () => {
    const { rows } = await db.query<{ r: { created: boolean } }>(
      `select public.sprout_onboard_client('Brand New Co', 'https://brandnew.co', '[{"id":"456","name":"Brand New Co","network_type":"instagram"}]'::jsonb) r`);
    expect(rows[0].r.created).toBe(true);
  });
});
