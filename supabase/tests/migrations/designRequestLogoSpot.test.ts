// @vitest-environment node
// 20261202120000_design_request_logo_spot.sql, applied twice to PGlite: a
// design request keeps the logo spot chosen for it on Regenerate, one of the
// six spots or none, and the client's own settings are left alone.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { SPOTS } from "../../functions/_shared/design/logoSpot";

const migration = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations", "20261202120000_design_request_logo_spot.sql"), "utf8");

describe("design_requests.logo_spot", () => {
  it("holds one of the six spots or nothing, and refuses anything else", async () => {
    const db = new PGlite();
    await db.exec(`
      create table public.design_requests (id text primary key, client_id text not null, note text);
      create table public.design_brand_settings (client_id text primary key, placement jsonb not null);
      insert into public.design_requests values ('old', 'c1', null);
      insert into public.design_brand_settings values ('c1', '{"anchor":"center","width":0.3,"top":0.05}');
    `);
    await db.exec(migration);
    await db.exec(migration);

    const { rows: old } = await db.query<{ logo_spot: string | null }>("select logo_spot from public.design_requests where id = 'old'");
    expect(old[0].logo_spot).toBeNull();
    for (const [i, spot] of SPOTS.entries()) {
      await db.query("insert into public.design_requests (id, client_id, logo_spot) values ($1, 'c1', $2)", [`r${i}`, spot]);
    }
    for (const bad of ["middle", "Top-Left", "end", ""]) {
      await expect(db.query("insert into public.design_requests (id, client_id, logo_spot) values ($1, 'c1', $2)", [`bad-${bad}`, bad])).rejects.toThrow(/design_requests_logo_spot_check/);
    }
    const { rows: settings } = await db.query<{ placement: unknown }>("select placement from public.design_brand_settings");
    expect(settings[0].placement).toEqual({ anchor: "center", width: 0.3, top: 0.05 });
    await db.close();
  });
});
