// The design status bar (31 Dec 2026, the social team: "collapse it, stack the
// running designs, and keep it on every screen until the design is ready").
// Everything the signed-in person asked for, on any client, as one list and
// one line. The rules are here; the bar only draws them.
//
// Words: nothing here says why a design was not made (src/lib/designRequests.ts).

import { endedWithoutDesign, isPreparing, latestPerPost, progressPercent, stageLine, type DesignRequest } from "@/lib/designRequests";
import { postLabel } from "@/lib/designRequestLabels";
import { weekProgress, type WeekRun } from "@/lib/designWeek";
import { shortDate } from "@/lib/calendarPosts";

/** A design that ended stays this long, so its result is seen. */
export const STAYS_FOR_MS = 30 * 60 * 1000;

export interface DesignStatusRow {
  /** Changes when the same post is asked for again, so a bar that was closed comes back for it. */
  id: string;
  clientId: string;
  /** The post Open goes to. */
  postKey: string | null;
  title: string;
  stage: string;
  running: boolean;
  /** Posts this row stands for, and how many of them are designed. One for a post; the week's for a week. */
  total: number;
  ready: number;
  percent: number;
}

/** The rows of the bar: running ones first, then what ended lately. `requests` and `runs` are the person's own. */
export function designStatusRows(requests: DesignRequest[], runs: WeekRun[], now: number): DesignStatusRow[] {
  const at = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);
  const byId = new Map(requests.map((r) => [r.id, r]));
  const running = [
    ...requests.filter((r) => isPreparing(r)).map((r) => at(r.started_at ?? r.created_at)),
    ...runs.filter((r) => weekProgress(r, byId).active).map((r) => at(r.created_at)),
  ];
  // While something is still being made, what ended since it began stays with it, so "2 of 3 ready" never becomes "0 of 1".
  const since = Math.min(now - STAYS_FOR_MS, ...running);
  const lately = (iso: string | null | undefined) => at(iso) >= since;

  // A week being designed is one row; its posts' requests carry its id.
  const weeks = runs.flatMap((run): DesignStatusRow[] => {
    const own = requests.filter((r) => r.batch_id === run.id);
    const { total, ready, active } = weekProgress(run, byId);
    const lastReady = own.filter((r) => r.status === "ready").map((r) => r.updated_at).sort().pop();
    // A week that ended with nothing designed says so for as long as any other result; one a person stopped before
    // its first design has nothing to say.
    const ended = lately(run.finished_at ?? lastReady ?? run.updated_at) && (ready > 0 || run.status !== "stopped");
    if (!total || (!active && !ended)) return [];
    const target = own.find((r) => r.status === "preparing") ?? own.find((r) => r.status === "ready") ?? own[0];
    return [{
      id: `week:${run.id}`, clientId: run.client_id, postKey: target?.calendar_post_key ?? null,
      title: `Week of ${shortDate(run.week_start)}`, stage: `${ready} of ${total} ${total === 1 ? "post" : "posts"} designed`,
      running: active, total, ready, percent: Math.round((ready / total) * 100),
    }];
  });

  // One row per post: where the person's requests for it stand now.
  const known = new Set(runs.map((r) => r.id));
  const single = requests.filter((r) => !r.batch_id || !known.has(r.batch_id));
  const posts = [...new Set(single.map((r) => r.client_id))]
    .flatMap((client) => [...latestPerPost(single.filter((r) => r.client_id === client)).values()])
    .filter((r) => isPreparing(r) || ((r.status === "ready" || r.status === "needs_filming") && lately(r.updated_at)) || (endedWithoutDesign(r) && lately(r.ended_at ?? r.updated_at)))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((r): DesignStatusRow => ({
      // The "this video is filmed" answer is one row per post, stamped anew each time it is asked.
      id: r.status === "needs_filming" ? `${r.id}:${r.updated_at}` : r.id,
      clientId: r.client_id, postKey: r.calendar_post_key, title: postLabel(r), stage: stageLine(r),
      running: isPreparing(r), total: 1, ready: r.status === "ready" ? 1 : 0, percent: isPreparing(r) ? progressPercent(r) : 100,
    }));

  return [...weeks, ...posts].sort((a, b) => Number(b.running) - Number(a.running));
}

/** The one line of the bar when it is closed up. */
export function designStatusLine(rows: DesignStatusRow[]): { title: string; percent: number; running: boolean } {
  const total = rows.reduce((n, r) => n + r.total, 0);
  const ready = rows.reduce((n, r) => n + r.ready, 0);
  const running = rows.some((r) => r.running);
  const percent = total ? Math.round(rows.reduce((n, r) => n + r.percent * r.total, 0) / total) : 0;
  const designs = (n: number) => `${n} ${n === 1 ? "design" : "designs"}`;
  const title = running
    ? ready ? `${ready} of ${designs(total)} ready` : `${designs(total)} in progress`
    : ready === total ? `${designs(total)} ready`
      : ready ? `${ready} of ${designs(total)} ready`
        : rows.length === 1 ? rows[0].stage : `${designs(total)} to look at`;
  return { title, percent, running };
}
