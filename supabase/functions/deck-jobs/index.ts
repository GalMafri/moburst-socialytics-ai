// Google Slides decks: the scheduled-jobs worker hands each deck job here with the operational secret. A strategy's
// deck (strategy_deck) and a monthly or competitive report's (report_slides) are made the same way (deck/job.ts).

import { createClient } from "../_shared/supabase.ts";
import { secretEquals } from "../_shared/auth/secretEquals.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { runDeck, type DeckJobDeps, type DeckSource } from "./deck/job.ts";
import { strategySource } from "./decks/strategy.ts";
import { reportSource } from "./decks/report.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const SOURCES: Record<string, DeckSource> = { strategy_deck: strategySource, report_slides: reportSource };

export interface DoorDeps {
  db: () => Db;
  secret: string | undefined;
  deck: () => Promise<DeckJobDeps>;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function handle(req: Request, deps: DoorDeps): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  if (!deps.secret) return json({ error: "Not configured." }, 500);
  const presented = req.headers.get("x-socialytics-secret") ?? req.headers.get("x-cron-secret");
  if (!(await secretEquals(presented, deps.secret))) return json({ error: "Unauthorized." }, 401);
  const body = await req.json().catch(() => null) as { mode?: string; job?: ScheduledJob } | null;
  const source = body?.mode === "job" && body.job ? SOURCES[body.job.kind] : undefined;
  if (!source || !body?.job?.payload?.export_id) return json({ error: "A deck job is required." }, 400);
  try {
    const outcome: JobOutcome = await runDeck(deps.db(), body.job, await deps.deck(), source);
    return json(outcome);
  } catch (e) {
    // The worker tries again on any answer that is not an outcome.
    console.error(`[deck-jobs] ${body.job.kind} ${body.job.id}:`, e instanceof Error ? e.message : String(e));
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
}

if (typeof Deno !== "undefined") {
  Deno.serve((req) =>
    handle(req, {
      db: () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }),
      secret: Deno.env.get("SOCIALYTICS_N8N_SECRET"),
      // The renderer is loaded only when a deck is made.
      deck: () => import("./deck/live.ts").then((m) => m.liveDeckDeps((k) => Deno.env.get(k))),
    })
  );
}
