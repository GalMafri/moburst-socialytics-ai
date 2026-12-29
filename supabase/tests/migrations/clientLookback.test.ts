// @vitest-environment node
// 20261229130000_client_lookback.sql, applied twice to PGlite (29 Dec 2026): how many months back a client's past
// posts count. Only Moburst staff who can reach the client may change it, never a connected app. A change reads the
// posts again right away: one voice job when the client has a writing style already, and its design references check.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261229130000_client_lookback.sql"), "utf8");
const C = "00000000-0000-4000-8000-0000000000c1";
const NEW = "00000000-0000-4000-8000-0000000000c2";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.clients (id uuid primary key, social_voice jsonb);
create table public.scheduled_jobs (id serial primary key, kind text, client_id uuid, dedupe_key text unique, priority int, available_at timestamptz, status text default 'queued');
create table public.requested (client_id uuid, step text);
create function public.is_oauth_session() returns boolean language sql as $$ select current_setting('test.oauth', true) = 'on' $$;
create function public.is_moburst_staff() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
create function public.can_access_client(_client_id uuid) returns boolean language sql as $$ select current_setting('test.access', true) = 'on' $$;
create function public.lifecycle_request(p_client uuid, p_step text) returns void language sql as $$ insert into public.requested values (p_client, p_step) $$;
create table public.looks (client_id uuid, at timestamptz);
create function public.lifecycle_enqueue(p_client uuid, p_priority smallint default 30, p_at timestamptz default now()) returns void language sql as $$ insert into public.looks values (p_client, p_at) $$;
insert into public.clients values ('${C}', '{"built_at": "2026-12-07T08:00:00Z"}'), ('${NEW}', null);
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(migration);
  await db.exec(migration);
}, 30_000);
afterAll(async () => { await db.close(); });

async function as(who: { staff?: boolean; access?: boolean; oauth?: boolean }) {
  await db.exec(`
    select set_config('test.staff', '${who.staff ? "on" : "off"}', false);
    select set_config('test.access', '${who.access ? "on" : "off"}', false);
    select set_config('test.oauth', '${who.oauth ? "on" : "off"}', false);`);
}
const set = (months: number | null, client = C) => db.query<{ client_lookback_set: number }>(`select public.client_lookback_set('${client}', ${months})`);
const refusal = async (months: number | null, client = C) => { try { await set(months, client); return null; } catch (e) { return (e as { code?: string }).code; } };
const months = async (client = C) => (await db.query<{ m: number }>(`select posts_lookback_months as m from public.clients where id = '${client}'`)).rows[0].m;
const jobs = async () => (await db.query<{ kind: string; client_id: string; priority: number }>(`select kind, client_id, priority from public.scheduled_jobs`)).rows;
const requested = async () => (await db.query<{ step: string }>(`select step from public.requested`)).rows.map((r) => r.step);

beforeEach(async () => {
  await db.exec(`delete from public.scheduled_jobs; delete from public.requested; delete from public.looks; update public.clients set posts_lookback_months = 3;`);
  await as({ staff: true, access: true });
});

describe("client_lookback_set", () => {
  it("starts every client at 3 months, and holds only 1, 2, 3, 6 or 12", async () => {
    expect(await months(NEW)).toBe(3);
    for (const bad of [0, 4, 24, null]) expect(await refusal(bad), String(bad)).toBe("22023");
    await expect(db.exec(`update public.clients set posts_lookback_months = 5`)).rejects.toThrow();
    for (const ok of [1, 2, 6, 12, 3]) { await set(ok); expect(await months()).toBe(ok); }
  });

  it("reads the posts again right away: the writing style and the artwork", async () => {
    await set(12);
    expect(await jobs()).toEqual([{ kind: "voice_profile", client_id: C, priority: 14 }]);
    expect(await requested()).toEqual(["design_refs"]);
  });

  it("looks at the client again ten minutes later, so a check that was running for the old period is followed by one for the new", async () => {
    await set(6);
    const { rows } = await db.query<{ later: boolean }>(`select at between now() + interval '9 minutes' and now() + interval '11 minutes' as later from public.looks where client_id = '${C}'`);
    expect(rows).toEqual([{ later: true }]);
  });

  it("queues one read of the writing style while one is waiting, and another once that one has started", async () => {
    await set(12);
    await set(6);
    expect(await jobs()).toHaveLength(1);
    await db.exec(`update public.scheduled_jobs set status = 'running'`);
    await set(1);
    expect(await jobs()).toHaveLength(2);
  });

  it("starts nothing when the choice is the one already saved, and no writing style for a client that has none yet", async () => {
    await set(3);
    expect(await jobs()).toEqual([]);
    expect(await requested()).toEqual([]);
    await set(6, NEW);
    expect(await jobs()).toEqual([]);
    expect(await requested()).toEqual(["design_refs"]);
  });

  it("refuses a client user, staff who cannot reach the client, and a connected app", async () => {
    for (const who of [{ staff: false, access: true }, { staff: true, access: false }, { staff: true, access: true, oauth: true }]) {
      await as(who);
      expect(await refusal(12)).toBe("42501");
    }
    expect(await months()).toBe(3);
    expect(await jobs()).toEqual([]);
  });

  it("is not for signed-out visitors", async () => {
    const { rows } = await db.query<{ anon: boolean; person: boolean }>(`select has_function_privilege('anon', 'public.client_lookback_set(uuid, integer)', 'execute') as anon, has_function_privilege('authenticated', 'public.client_lookback_set(uuid, integer)', 'execute') as person`);
    expect(rows[0]).toEqual({ anon: false, person: true });
  });
});
