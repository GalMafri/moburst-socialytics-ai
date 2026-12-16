// @vitest-environment node
// 20261216150000_design_refs_refresh_now.sql, applied twice to PGlite (16 Dec 2026): the
// "Check posts now" button on Client setup runs a client's design references check now.
// Only Moburst staff who can reach the client may, never a connected app, and a press
// while a check is running is refused. It queues the check through lifecycle_request,
// the one path the weekly check and the setup page already use (stubbed here; it
// records each request).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261216150000_design_refs_refresh_now.sql"), "utf8");
const C = "00000000-0000-4000-8000-0000000000c1";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.client_lifecycle_steps (client_id uuid, step text, status text, attempted_at timestamptz,
  next_attempt_at timestamptz, result jsonb, primary key (client_id, step));
create table public.requested (client_id uuid, step text);
create function public.is_oauth_session() returns boolean language sql as $$ select current_setting('test.oauth', true) = 'on' $$;
create function public.is_moburst_staff() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
create function public.can_access_client(_client_id uuid) returns boolean language sql as $$ select current_setting('test.access', true) = 'on' $$;
create function public.lifecycle_request(p_client uuid, p_step text) returns void language sql as $$ insert into public.requested values (p_client, p_step) $$;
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
async function step(status: string, attemptedMinutesAgo: number, extra: { nextInMinutes?: number; waitingFor?: string } = {}) {
  const next = extra.nextInMinutes === undefined ? "null" : `now() + interval '${extra.nextInMinutes} minutes'`;
  const result = extra.waitingFor ? `'{"waiting_for": "${extra.waitingFor}"}'::jsonb` : "null";
  await db.exec(`insert into public.client_lifecycle_steps values ('${C}', 'design_refs', '${status}', now() - interval '${attemptedMinutesAgo} minutes', ${next}, ${result})`);
}
const press = () => db.query(`select public.design_refs_refresh('${C}')`);
const requested = async () => (await db.query<{ step: string }>(`select step from public.requested`)).rows.map((r) => r.step);
const refusal = async () => { try { await press(); return null; } catch (e) { return e as { code?: string; message: string }; } };

beforeEach(async () => {
  await db.exec(`delete from public.client_lifecycle_steps; delete from public.requested;`);
  await as({ staff: true, access: true });
});

describe("design_refs_refresh", () => {
  it("queues the client's design references check for staff who can reach the client", async () => {
    await step("done", 60 * 24 * 3);
    await press();
    expect(await requested()).toEqual(["design_refs"]);
  });

  it("queues a check for a client that was never checked", async () => {
    await press();
    expect(await requested()).toEqual(["design_refs"]);
  });

  it("refuses a client user, staff who cannot reach the client, and a connected app", async () => {
    for (const who of [{ staff: false, access: true }, { staff: true, access: false }, { staff: true, access: true, oauth: true }]) {
      await as(who);
      expect((await refusal())?.code).toBe("42501");
    }
    expect(await requested()).toEqual([]);
  });

  it("refuses a press while a check is running, and queues nothing", async () => {
    await step("running", 5);
    expect((await refusal())?.code).toBe("55P03");
    expect(await requested()).toEqual([]);
  });

  it("refuses a press while a check that needs more than one run goes on", async () => {
    await step("waiting", 1, { nextInMinutes: 1, waitingFor: "in_progress" });
    expect((await refusal())?.code).toBe("55P03");
    expect(await requested()).toEqual([]);
  });

  it("starts a check again when the last one died or stalled", async () => {
    await step("running", 40);
    await press();
    await db.exec(`delete from public.client_lifecycle_steps;`);
    await step("waiting", 180, { nextInMinutes: -120, waitingFor: "in_progress" });
    await press();
    expect(await requested()).toEqual(["design_refs", "design_refs"]);
  });

  it("queues a check while the step waits for more designed posts", async () => {
    await step("waiting", 60, { nextInMinutes: 60 * 24 * 6, waitingFor: "designed_posts" });
    await press();
    expect(await requested()).toEqual(["design_refs"]);
  });
});
