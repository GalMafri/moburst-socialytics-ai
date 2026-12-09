// @vitest-environment node
// The switch that keeps Satellite spend off until a person approves it, and the caps on how much a person may ask for.
import { describe, expect, it } from "vitest";
import { capsInput, capsOf, DEFAULT_CAPS, setSpend, SPEND_OFF, spendOn, spendState } from "../../../functions/_shared/satellite/spend.ts";
import { eqs, fakeDb, op, type FakeCall } from "../../support/dbFake";

const settings = (rows: Record<string, string | undefined>) => (call: FakeCall) => {
  if (call.table === "app_settings" && op(call, "select")) return { data: rows[String(eqs(call).key)] === undefined ? null : { value: rows[String(eqs(call).key)] } };
  if (call.table === "satellite_sites") return { count: 3 };
  return { data: null };
};

describe("Satellite spend", () => {
  it("reads the switch and caps, with defaults when a row is missing", async () => {
    expect(await spendOn(fakeDb(settings({})).db)).toBe(false);
    expect(await spendOn(fakeDb(settings({ satellite_spend_approved: "false" })).db)).toBe(false);
    expect(await spendOn(fakeDb(settings({ satellite_spend_approved: "true" })).db)).toBe(true);
    expect(await spendOn(fakeDb(settings({ satellite_spend_approved: " TRUE " })).db)).toBe(true);

    expect(await capsOf(fakeDb(settings({})).db)).toEqual({ sites: 10, posts_per_week: 5, platforms: 4 });
    expect(DEFAULT_CAPS).toEqual({ sites: 10, posts_per_week: 5, platforms: 4 });
    expect(await capsOf(fakeDb(settings({ satellite_caps: '{"sites":20,"posts_per_week":7,"platforms":6}' })).db)).toEqual({ sites: 20, posts_per_week: 7, platforms: 6 });
    // A value that is not a whole number in range falls back to its default; the others are kept.
    expect(await capsOf(fakeDb(settings({ satellite_caps: '{"sites":0,"posts_per_week":"x","platforms":3}' })).db)).toEqual({ sites: 10, posts_per_week: 5, platforms: 3 });
    expect(await capsOf(fakeDb(settings({ satellite_caps: "not json" })).db)).toEqual(DEFAULT_CAPS);

    await expect(spendOn(fakeDb(() => ({ error: { message: "down" } })).db)).rejects.toThrow(/down/);
    expect(SPEND_OFF).toBe("Satellite publishing is off in Socialytics.");
  });

  it("counts the linked sites of clients that are not archived", async () => {
    const { db, calls } = fakeDb(settings({ satellite_spend_approved: "true" }));
    expect(await spendState(db)).toEqual({ on: true, caps: DEFAULT_CAPS, linked_sites: 3 });
    const count = calls.find((c) => c.table === "satellite_sites")!;
    expect(op(count, "select")).toEqual(["client_id, clients!inner(archived_at)", { count: "exact", head: true }]);
    expect(op(count, "is")).toEqual(["clients.archived_at", null]);
  });

  it("takes caps only as whole numbers in their ranges", () => {
    expect(capsInput(undefined)).toEqual({});
    expect(capsInput({ sites: 500, posts_per_week: 14, platforms: 6 })).toEqual({ sites: 500, posts_per_week: 14, platforms: 6 });
    expect(capsInput({ posts_per_week: 1 })).toEqual({ posts_per_week: 1 });
    expect(() => capsInput({ sites: 501 })).toThrow("Sites must be a whole number from 1 to 500.");
    expect(() => capsInput({ posts_per_week: 0 })).toThrow("Posts per week must be a whole number from 1 to 14.");
    expect(() => capsInput({ platforms: 2.5 })).toThrow("Platforms must be a whole number from 1 to 6.");
    expect(() => capsInput({ sites: "5" })).toThrow(/Sites/);
    expect(() => capsInput({ other: 1 })).toThrow("Caps are sites, posts_per_week and platforms.");
    expect(() => capsInput([1])).toThrow("Caps are sites, posts_per_week and platforms.");
  });

  it("writes the switch and the caps merged with the stored ones, then answers the state", async () => {
    const now = new Date("2026-12-09T10:00:00Z");
    const { db, calls } = fakeDb(settings({ satellite_spend_approved: "false", satellite_caps: '{"sites":20,"posts_per_week":7,"platforms":6}' }));
    await setSpend(db, { on: true, caps: { platforms: 3 } }, now);
    const upserts = calls.filter((c) => c.table === "app_settings" && op(c, "upsert")).map((c) => op(c, "upsert"));
    expect(upserts).toEqual([
      [{ key: "satellite_spend_approved", value: "true", updated_at: now.toISOString() }, { onConflict: "key" }],
      [{ key: "satellite_caps", value: '{"sites":20,"posts_per_week":7,"platforms":3}', updated_at: now.toISOString() }, { onConflict: "key" }],
    ]);
  });

  it("writes nothing it was not given", async () => {
    const { db, calls } = fakeDb(settings({}));
    await setSpend(db, {}, new Date());
    expect(calls.filter((c) => op(c, "upsert"))).toEqual([]);
  });
});
