// @vitest-environment node
// 20261209080000_sprout_left_pages.sql, applied to PGlite (twice, as a rerun would): a client's page that the last weekly
// Sprout run no longer listed is switched off and marked with when it left, so the client stops counting as in Sprout.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261209080000_sprout_left_pages.sql"), "utf8");

const SETUP = `
create table public.clients (id uuid primary key, name text, demo_job_id uuid);
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text, status text, finished_at timestamptz, result jsonb);
create table public.sprout_profiles (id uuid primary key default gen_random_uuid(), client_id uuid, sprout_profile_id bigint,
  is_active boolean, assigned_at timestamptz);
`;
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const KEPT = id(1), LEFT = id(2), DEMO = id(3), NEW = id(4), OFF = id(5);

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.query(`insert into public.clients values ($1, 'Kept', null), ($2, 'Wendover', null), ($3, 'Demo', $4), ($5, 'New', null), ($6, 'Off', null)`,
    [KEPT, LEFT, DEMO, id(9), NEW, OFF]);
  await db.query(`insert into public.scheduled_jobs (kind, status, finished_at, result) values
    ('sprout_onboarding', 'done', now() - interval '1 day', '{"results":[{"profiles":[{"id":"100"}]},{"profiles":[{"id":"500"}]}]}'),
    ('sprout_onboarding', 'done', now() - interval '20 days', '{"results":[{"profiles":[{"id":"300"}]}]}')`);
  await db.query(`insert into public.sprout_profiles (client_id, sprout_profile_id, is_active, assigned_at) values
    ($1, 100, true, now() - interval '30 days'),
    ($2, 300, true, now() - interval '30 days'),
    ($3, 400, true, now() - interval '30 days'),
    ($4, 600, true, now() - interval '1 hour'),
    ($5, 700, false, now() - interval '30 days')`, [KEPT, LEFT, DEMO, NEW, OFF]);
  await db.exec(migration);
  await db.exec(migration);
});
afterAll(async () => { await db.close(); });

const rows = async () => Object.fromEntries((await db.query<{ sprout_profile_id: string; is_active: boolean; left: boolean }>(
  `select sprout_profile_id::text, is_active, left_sprout_at is not null as left from public.sprout_profiles`)).rows.map((r) => [r.sprout_profile_id, [r.is_active, r.left]]));

describe("pages that already left Sprout", () => {
  it("switches off only a page the last week's run did not list, and marks it", async () => {
    expect(await rows()).toEqual({
      "100": [true, false], // listed
      "300": [false, true], // listed only by a run older than 8 days: left
      "400": [true, false], // a demo copy's page
      "600": [true, false], // assigned after the last run
      "700": [false, false], // a person switched it off
    });
  });
});
