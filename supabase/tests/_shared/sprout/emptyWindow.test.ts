// @vitest-environment node
// Live check, 30 Dec 2026: a page with nothing in the window is answered with a row that has no day. One such row
// refused the whole client: Answerburst's Analytics never loaded, and the weekly feed of BetterBee, Buzznow and Uproar
// failed every day from 27 Dec ("Sprout audience date is missing"). The monthly report reads the same rows.
import { describe, expect, it } from "vitest";
import { isEmptyWindowRow } from "../../../functions/_shared/sprout/emptyWindow";
import { newestFollowers, normalizeOwnedCompetitive } from "../../../functions/_shared/competitive/ownedSource";
import { aggregateSprout } from "../../../functions/_shared/pipelines/social/nodes";

const DAY = "reporting_period.by(day)";
const FOLLOWERS = "lifetime_snapshot.followers_count";

describe("a row for a page with nothing in the window", () => {
  it("has no day and no figure, however Sprout leaves them out", () => {
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1 }, metrics: {} })).toBe(true);
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1, [DAY]: null }, metrics: { impressions: null, reactions: 0 } })).toBe(true);
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1, [DAY]: "" } })).toBe(true);
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1 }, metrics: { "lifetime_snapshot.followers_by_country": {} } })).toBe(true);
  });

  it("is not a row with a day, nor one with a figure that belongs to no day", () => {
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1, [DAY]: "2026-12-01" }, metrics: {} })).toBe(false);
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1 }, metrics: { impressions: 7 } })).toBe(false);
    expect(isEmptyWindowRow({ dimensions: { customer_profile_id: 1 }, metrics: { "lifetime_snapshot.followers_by_country": { US: 3 } } })).toBe(false);
  });
});

describe("the weekly feed and the followers", () => {
  const profiles = [
    { sprout_profile_id: 1, network_type: "instagram", profile_name: "Brand" },
    { sprout_profile_id: 2, network_type: "facebook", profile_name: "Brand Page" },
  ];
  const reading = (id: number, date: string | null, followers: number | null) => ({ dimensions: { customer_profile_id: id, [DAY]: date }, metrics: { [FOLLOWERS]: followers } });
  const post = { customer_profile_id: 2, network: "FACEBOOK", guid: "p:1", created_time: "2026-12-22T12:00:00Z", post_type: "FACEBOOK_POST", content_category: "PHOTO", perma_link: "https://example.com/1", metrics: { "lifetime.reactions": 4 } };
  const normalize = (rows: Parameters<typeof newestFollowers>[1]) => normalizeOwnedCompetitive(profiles, { start: "2026-12-20", end: "2026-12-26" }, [post], rows, "2026-12-27T05:00:00Z");

  it("reads the client, with no followers for the page that has no reading", () => {
    const rows = [reading(1, "2026-12-26", 900), reading(2, null, null)];
    const got = normalize(rows);
    expect(got.posts).toHaveLength(1);
    expect(got.metrics.audience_snapshot.by_network).toEqual({ instagram: { followers: 900, as_of: "2026-12-26" }, facebook: { followers: null, as_of: null } });
    expect(newestFollowers(profiles, rows)).toEqual({ instagram: 900, facebook: null });
  });

  it("keeps a page's other readings when only one of the windows was empty", () => {
    expect(normalize([reading(2, "2026-12-24", 50), reading(2, null, null)]).metrics.by_network.facebook.followers.current).toBe(50);
  });

  it("still refuses a follower count with no day, and a page that is not the client's", () => {
    expect(() => normalize([reading(1, null, 900)])).toThrow("Sprout audience date is missing");
    expect(() => normalize([reading(9, null, null)])).toThrow("unassigned profile");
  });
});

describe("the monthly report", () => {
  const page = (data: unknown[]) => ({ data, paging: { current_page: 1, total_pages: 1 } });
  const config = { current_month_start: "2026-12-01", current_month_end: "2026-12-31", previous_month_start: "2026-11-01", previous_month_end: "2026-11-30" };
  const setup = { profiles: [{ id: 1, network: "facebook", name: "Brand Page" }] };
  const run = (previous: unknown[]) => aggregateSprout({
    pages: { current: [page([{ dimensions: { customer_profile_id: 1, [DAY]: "2026-12-03" }, metrics: { impressions: 12 } }])], previous: [page(previous)], posts: [page([])], previous_posts: [page([])] } as never,
    combined: null, config, setup,
  });

  it("reads a month before the page had figures as a month with none", () => {
    expect(run([{ dimensions: { customer_profile_id: 1, [DAY]: null }, metrics: { impressions: null } }])).toEqual(run([]));
  });

  it("still refuses figures with no day, and a day outside the month", () => {
    expect(() => run([{ dimensions: { customer_profile_id: 1 }, metrics: { impressions: 5 } }])).toThrow("outside the requested reporting period");
    expect(() => run([{ dimensions: { customer_profile_id: 1, [DAY]: "2026-12-01" }, metrics: {} }])).toThrow("outside the requested reporting period");
  });
});
