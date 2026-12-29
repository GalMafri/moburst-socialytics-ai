// @vitest-environment node
// One deck job with Google faked, for a strategy and for a report: the template drawn once, a new copy filled with one
// batchUpdate, shared as editor with the person who asked and no email, its link saved; the still cover when Google
// does not take the animated one; a copy that did not fill goes to the trash; Google not connected ends the deck at
// once; the chart images are removed after. A deck whose worker died is closed by what its job says, never by the clock.
import { describe, expect, it } from "vitest";
import { runDeck, TEMPLATE_VERSION, type DeckJobDeps } from "../../functions/deck-jobs/deck/job";
import { ARCHETYPES } from "../../functions/deck-jobs/deck/template";
import { strategySource } from "../../functions/deck-jobs/decks/strategy";
import { reportSource } from "../../functions/deck-jobs/decks/report";
import type { GoogleApi } from "../../functions/deck-jobs/google/api";
import { closeAbandonedAll, closeStalledDecks } from "../../functions/run-scheduled-jobs/decks/stalled";
import { GoogleNotConnected } from "../../functions/_shared/google/oauth";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types";
import { fakeDb } from "../support/lifecycleFakeDb";
import { fakePresentation } from "../support/fakeSlides";
import { measure, textsOf } from "./deckHarness";

// deno-lint-ignore no-explicit-any
type Any = any;
const NOW = new Date("2026-12-29T10:00:00.000Z");
const job = (over: Partial<ScheduledJob> = {}) => ({ id: "j1", kind: "strategy_deck", client_id: "c1", payload: { export_id: "e1" }, attempts: 1, max_attempts: 3, ...over }) as ScheduledJob;

/** Drive and Slides, holding each presentation as Google would. */
function google(opts: { noAnimatedCover?: boolean; lose?: string } = {}) {
  const calls: string[] = [];
  const bodies: Any[] = [];
  const files = new Map<string, ReturnType<typeof fakePresentation>>();
  const trashed = new Set<string>();
  const shared: Any[] = [];
  let n = 0;
  const api: GoogleApi = {
    async json(method: string, url: string, body?: Any) {
      calls.push(`${method} ${url.replace(/^https:\/\/[^/]+/, "")}`);
      bodies.push(body);
      const file = /(?:files|presentations)\/([\w-]+)/.exec(url)?.[1];
      if (url.endsWith(":batchUpdate")) {
        if (opts.noAnimatedCover && JSON.stringify(body).includes("cover.gif")) throw Object.assign(new Error("The image is too large."), { status: 400 });
        const replies = files.get(file!)!.apply(body.requests);
        if (opts.lose) body.requests.forEach((r: Any, i: number) => { if (r.replaceAllText?.containsText.text === opts.lose) replies[i] = { replaceAllText: {} }; });
        return { replies } as never;
      }
      if (url.includes("slides.googleapis.com")) return files.get(file!)!.read() as never;
      if (url.includes("/copy?")) { const id = `copy${++n}`; files.set(id, fakePresentation(files.get(file!)!.slides)); return { id } as never; }
      if (url.includes("/permissions")) { shared.push([file, body]); return { id: "ok" } as never; }
      if (method === "PATCH") { trashed.add(file!); return { id: file } as never; }
      if (method === "POST") {
        if (body.mimeType.endsWith("folder")) return { id: "folder1" } as never;
        const id = `slides${++n}`; files.set(id, fakePresentation()); return { id } as never;
      }
      return { id: file, trashed: trashed.has(file!) } as never;
    },
    async raw() { throw new Error("Nothing is uploaded."); },
  };
  return { api, calls, bodies, files, trashed, shared };
}

function deps(g: ReturnType<typeof google>, over: Partial<DeckJobDeps> = {}) {
  const stored: string[] = [];
  const removed: string[] = [];
  const d: DeckJobDeps = {
    now: () => NOW, accessToken: async () => "ya29.token", api: () => g.api, measure: async () => measure,
    png: async () => new Uint8Array([1]), art: (f) => `https://app.example/deck/${f}`,
    store: async (_db, path) => { stored.push(path); return `https://signed.example/${path}`; },
    unstore: async (_db, paths) => { removed.push(...paths); },
    email: async () => "someone@moburst.com",
    ...over,
  };
  return { d, stored, removed };
}

const tables = (): Record<string, Any[]> => ({
  content_strategy_exports: [{ id: "e1", client_id: "c1", status: "queued", requested_by: "u1" }],
  report_slides: [{ id: "s1", client_id: "c1", report_id: "r1", competitive_report_id: null, status: "queued", requested_by: "u1" }],
  google_connection: [{ id: true, connected_at: "2026-11-01T00:00:00Z", folder_id: null, template_id: null, template_version: null }],
  clients: [{ id: "c1", name: "Acme" }],
  reports: [{ id: "r1", client_id: "c1", status: "completed", date_range_start: "2026-11-01", date_range_end: "2026-11-30", report_data: { ai_analysis: { sprout_performance_analysis: { key_insights: ["Reach grew."] } } } }],
  report_insights: [],
  content_strategies: [{
    client_id: "c1", written_at: "2026-11-03T09:00:00.000Z", pillars: [{ name: "Captain Life", share: null }],
    platforms: [{ platform: "Instagram", state: "posting", cadence: { per_week: 2, source: "published_8w" }, figures: { platform: "Instagram", basis: "measured", posts: 20, posts_per_week: 1.6, median_engagement: 40, rate: 0.03, rate_kind: "impression", followers: null }, competitors: [{ company: "BenchApp", platform: "Instagram", posts: 30, posts_per_week: 2.3, median_engagement: 18, followers: 900 }] }],
    sections: { audience: { who: "Captains.", wants: ["a"], where: ["Instagram"] }, "pillar:Captain Life": { purpose: "Save time.", formats: ["carousel"], planned_share: 100, ideas: [] } },
  }],
  content_strategy_edits: [],
});
const run = (db: Any, g: ReturnType<typeof google>, o: { job?: Partial<ScheduledJob>; deps?: Partial<DeckJobDeps> } = {}) => runDeck(db, job(o.job), deps(g, o.deps).d, strategySource);

describe("a deck job", () => {
  it("draws the template once, fills a new copy in one batchUpdate, shares it with no email and saves the link", async () => {
    const db = fakeDb(tables(), { trend_themes_in_range: () => ({ collected: false, themes: [] }) });
    const g = google();
    const { d, stored, removed } = deps(g);
    const out = await runDeck(db, job(), d, strategySource);
    expect(out).toMatchObject({ status: "done", result: { file_id: "copy2", shared: true } });
    expect(g.calls).toEqual([
      "POST /drive/v3/files?fields=id",
      "POST /drive/v3/files?fields=id",
      "GET /v1/presentations/slides1",
      "POST /v1/presentations/slides1:batchUpdate",
      "POST /drive/v3/files/slides1/copy?fields=id",
      "GET /v1/presentations/copy2",
      "POST /v1/presentations/copy2:batchUpdate",
      "POST /drive/v3/files/copy2/permissions?sendNotificationEmail=false&fields=id",
    ]);
    expect(g.files.get("slides1")!.slides).toHaveLength(ARCHETYPES.length);
    expect(g.bodies[4]).toEqual({ name: "Acme | Social Strategy | Nov 2026", parents: ["folder1"] });
    expect(g.shared).toEqual([["copy2", { type: "user", role: "writer", emailAddress: "someone@moburst.com" }]]);
    expect(textsOf(g.files.get("copy2")!.slides[0])).toEqual(["Acme | Social Strategy", "Our plan for Nov 3, 2026 to Feb 1, 2027"]);
    expect(db.tables.content_strategy_exports[0]).toMatchObject({ status: "done", file_id: "copy2", url: "https://docs.google.com/presentation/d/copy2/edit", made_at: NOW.toISOString() });
    expect(db.tables.google_connection[0]).toMatchObject({ folder_id: "folder1", template_id: "slides1", template_version: TEMPLATE_VERSION });
    expect(stored.sort()).toEqual(["charts/e1/mix.png", "charts/e1/start.png"]);
    expect(removed.sort()).toEqual(stored);

    // A report's deck, made next, is a copy of the same template.
    const report = await runDeck(db, job({ kind: "report_slides", payload: { export_id: "s1" } }), deps(g).d, reportSource);
    expect(report).toMatchObject({ status: "done", result: { file_id: "copy3" } });
    expect(g.calls.filter((c) => c.startsWith("POST /drive/v3/files?"))).toHaveLength(2);
    expect(db.tables.report_slides[0]).toMatchObject({ status: "done", url: "https://docs.google.com/presentation/d/copy3/edit" });
  });

  it("draws the template again when its version moved, as it does over the one the first strategy decks used", async () => {
    const db = fakeDb({ ...tables(), google_connection: [{ id: true, folder_id: "folder1", template_id: "old", template_version: "strategy-v1" }] });
    const g = google();
    expect((await run(db, g)).status).toBe("done");
    expect(g.trashed.has("old")).toBe(false);
    expect(db.tables.google_connection[0]).toMatchObject({ folder_id: "folder1", template_id: "slides1", template_version: TEMPLATE_VERSION });
  });

  it("uses the still cover when Google does not take the animated one", async () => {
    const db = fakeDb(tables());
    const g = google({ noAnimatedCover: true });
    expect((await run(db, g)).status).toBe("done");
    expect(g.files.get("slides1")!.slides[0].background).toBe("https://app.example/deck/cover.jpg");
    expect(g.files.get("slides1")!.slides).toHaveLength(ARCHETYPES.length);
  });

  it("moves a copy that did not fill to the trash and ends with a log line", async () => {
    const db = fakeDb(tables());
    const g = google({ lose: "{{title}}" });
    const out = await run(db, g);
    expect(out).toMatchObject({ status: "failed", reason: expect.stringContaining("did not fill") });
    expect([...g.trashed]).toEqual(["copy2"]);
    expect(g.shared).toEqual([]);
    expect(db.tables.content_strategy_exports[0].status).toBe("failed");
  });

  it("ends the deck at once when Google is not connected, or when there is nothing to make it of", async () => {
    const db = fakeDb(tables());
    const g = google();
    expect(await run(db, g, { deps: { accessToken: async () => { throw new GoogleNotConnected(); } } })).toEqual({ status: "skipped", reason: "Google is not connected." });
    expect(db.tables.content_strategy_exports[0].status).toBe("failed");
    const none = fakeDb({ ...tables(), content_strategies: [] });
    expect((await run(none, g)).status).toBe("skipped");
    expect(none.tables.content_strategy_exports[0].status).toBe("failed");
    expect(g.calls).toEqual([]);
  });

  it("lets the worker try again quietly, and marks the deck failed only when the tries run out", async () => {
    const db = fakeDb(tables());
    const g = google();
    const broken = { png: async () => { throw new Error("The renderer is down."); } };
    await expect(run(db, g, { deps: broken })).rejects.toThrow("renderer is down");
    expect(db.tables.content_strategy_exports[0].status).toBe("making");
    await expect(run(db, g, { deps: broken, job: { attempts: 3 } })).rejects.toThrow();
    expect(db.tables.content_strategy_exports[0].status).toBe("failed");
    // The lease can hand back a job past its last try: the deck ends, with no call.
    const late = fakeDb(tables());
    const idle = google();
    expect((await run(late, idle, { job: { attempts: 4 } })).status).toBe("failed");
    expect(late.tables.content_strategy_exports[0].status).toBe("failed");
    expect(idle.calls).toEqual([]);
  });

  it("trashes the copy when the deck was closed while it was being made, and the row stays closed", async () => {
    const db = fakeDb(tables());
    const g = google();
    const out = await run(db, g, { deps: { email: async () => { db.tables.content_strategy_exports[0].status = "failed"; return "someone@moburst.com"; } } });
    expect(out.status).toBe("failed");
    expect(g.trashed.has("copy2")).toBe(true);
    expect(db.tables.content_strategy_exports[0].status).toBe("failed");
    expect(db.tables.content_strategy_exports[0].url ?? null).toBeNull();
  });
});

describe("a deck whose worker died", () => {
  const rows = () => ({
    content_strategy_exports: [{ id: "failed", status: "making" }, { id: "skipped", status: "queued" }, { id: "gone", status: "queued" }, { id: "live", status: "making" }, { id: "made", status: "done" }],
    report_slides: [{ id: "report-failed", status: "making" }, { id: "report-waiting", status: "queued" }],
    scheduled_jobs: [
      { id: "j1", kind: "strategy_deck", status: "failed", payload: { export_id: "failed" } },
      { id: "j2", kind: "strategy_deck", status: "skipped", payload: { export_id: "skipped" } },
      { id: "j4", kind: "strategy_deck", status: "running", payload: { export_id: "live" } },
      { id: "j5", kind: "report_slides", status: "failed", payload: { export_id: "report-failed" } },
      { id: "j6", kind: "report_slides", status: "queued", payload: { export_id: "report-waiting" } },
    ],
  });
  it("is closed as failed when its job has ended or is gone, and one with a live job is left alone however long it takes", async () => {
    const db = fakeDb(rows());
    const closed = await closeStalledDecks(db, NOW);
    expect(closed.map((c) => c.id).sort()).toEqual(["failed", "gone", "report-failed", "skipped"]);
    const status = (t: string, id: string) => db.tables[t].find((r) => r.id === id)!.status;
    expect([status("content_strategy_exports", "live"), status("content_strategy_exports", "made"), status("report_slides", "report-waiting"), status("report_slides", "report-failed")]).toEqual(["making", "done", "queued", "failed"]);
  });

  it("is checked by the worker's every-minute sweep, and one sweep that throws leaves the other's rows", async () => {
    const reports = async () => [{ table: "report_runs", id: "r1" }];
    expect(await closeAbandonedAll({ reports, decks: async () => { throw new Error("boom"); } })).toEqual([{ table: "report_runs", id: "r1" }]);
    expect((await closeAbandonedAll({ reports, decks: async () => [{ table: "report_slides", id: "s1" }] })).map((r) => r.id)).toEqual(["r1", "s1"]);
  });
});
