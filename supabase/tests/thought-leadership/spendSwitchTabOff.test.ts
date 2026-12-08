// @vitest-environment node
// B8-03: spend.switch (global, on) queues a tl_read for waiting people of every spend-allowed client, including a client
// whose thought leadership tab is off. The job carries requested_by_staff: true, and stillRunnable lets a staff-requested
// job past the "switch_off" check, so the paid Apify read runs for a company that does not use thought leadership.
import { describe, expect, it, vi } from "vitest";
import { memDb } from "./memDb.ts";
import { tlActions } from "../../functions/thought-leadership/actions/table.ts";
import { stillRunnable } from "../../functions/thought-leadership-jobs/jobs.ts";
import type { TlCaller } from "../../functions/thought-leadership/access.ts";

vi.mock("../../functions/_shared/supabase.ts", () => ({ createClient: () => { throw new Error("no client in these tests"); } }));

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OFF = u(1), P_NEW = u(20);
const ADMIN: TlCaller = { userId: u(10), staff: true, admin: true };
const NOW = new Date("2026-12-08T10:00:00Z");

describe("turning the global spend switch on", () => {
  it("does not read people of a client whose thought leadership tab is off", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "false" }],
      clients: [{ id: OFF, name: "Tab Off Co", archived_at: null, thought_leadership_enabled: false, tl_spend_allowed: true }],
      tl_people: [{ id: P_NEW, client_id: OFF, kind: "person", linkedin_slug: "someone", status: "new", archived_at: null }],
      tl_proof: [], scheduled_jobs: [],
    }, { now: () => NOW });
    await tlActions({ now: () => NOW })["spend.switch"]!(m.db, ADMIN, { clientId: null, linkedUserId: null, switchOn: false }, { on: true });
    const reads = m.rows("scheduled_jobs").filter((j) => j.kind === "tl_read");
    // the job as queued would be runnable (a paid read) even though the client's tab is off
    const runnable = reads.length ? await stillRunnable(m.db, reads[0] as never, {}) : "none";
    expect(reads).toEqual([]);
    expect(runnable === null ? "paid read runs" : "no paid read").toBe("no paid read");
  });

  it("still reads the waiting people of a client whose tab is on", async () => {
    const m = memDb({
      app_settings: [{ key: "tl_spend_approved", value: "false" }],
      clients: [{ id: OFF, name: "Tab On Co", archived_at: null, thought_leadership_enabled: true, tl_spend_allowed: true }],
      tl_people: [{ id: P_NEW, client_id: OFF, kind: "person", linkedin_slug: "someone", status: "new", archived_at: null }],
      tl_proof: [], scheduled_jobs: [],
    }, { now: () => NOW });
    await tlActions({ now: () => NOW })["spend.switch"]!(m.db, ADMIN, { clientId: null, linkedUserId: null, switchOn: false }, { on: true });
    expect(m.rows("scheduled_jobs").filter((j) => j.kind === "tl_read")).toHaveLength(1);
  });
});
