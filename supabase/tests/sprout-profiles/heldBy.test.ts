// @vitest-environment node
// Which client holds each Sprout account, as sprout-profiles answers it to
// Client setup (QA 2 Dec 2026, F1-10). One Sprout account belongs to one
// client (20261202161000_sprout_profile_one_client.sql): the list says who
// holds each account, so the page shows it as used by that client and does
// not offer it to another. An account is held while its row is in use or
// parked by the one-account-per-network rule; a row a person switched off,
// and an archived or demo client's row, hold nothing.
import { describe, expect, it } from "vitest";
import { readHolders } from "../../functions/sprout-profiles/sprout/heldBy";
import { fakeDb } from "../support/lifecycleFakeDb";

const clients = [
  { id: "c-parure", name: "Parure", archived_at: null, demo_job_id: null },
  { id: "c-moburst", name: "Moburst", archived_at: null, demo_job_id: null },
  { id: "c-old", name: "Old brand", archived_at: "2026-11-01T00:00:00Z", demo_job_id: null },
  { id: "c-demo", name: "Parure demo", archived_at: null, demo_job_id: "j1" },
];

describe("readHolders", () => {
  it("names the live client that uses or parked each account, and no one for a free one", async () => {
    const db = fakeDb({
      clients,
      sprout_profiles: [
        { client_id: "c-parure", sprout_profile_id: 100, is_active: true, parked_at: null },
        { client_id: "c-moburst", sprout_profile_id: 200, is_active: false, parked_at: "2026-11-18T00:00:00Z" },
        { client_id: "c-moburst", sprout_profile_id: 300, is_active: false, parked_at: null },
        { client_id: "c-old", sprout_profile_id: 400, is_active: true, parked_at: null },
        { client_id: "c-demo", sprout_profile_id: 500, is_active: true, parked_at: null },
        { client_id: "c-parure", sprout_profile_id: 600, is_active: null, parked_at: null },
      ],
    });
    const held = await readHolders(db, ["100", "200", "300", "400", "500", "600", "700"]);
    expect(Object.fromEntries(held)).toEqual({
      100: { client_id: "c-parure", client_name: "Parure" },
      200: { client_id: "c-moburst", client_name: "Moburst" },
      600: { client_id: "c-parure", client_name: "Parure" },
    });
  });

  it("answers nothing, quietly, when the rows cannot be read", async () => {
    const db = fakeDb({ clients });
    const from = db.from.bind(db);
    db.from = (table: string) => {
      const q = from(table);
      if (table === "sprout_profiles") q.then = (res: (r: unknown) => unknown) => Promise.resolve(res({ data: null, error: { message: "down" } }));
      return q;
    };
    expect((await readHolders(db, ["100"])).size).toBe(0);
  });
});
