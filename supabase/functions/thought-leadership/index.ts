// supabase/functions/thought-leadership/index.ts
//
// Placeholder until the function's door is built (plan
// docs/superpowers/plans/2026-11-29-thought-leadership-release-1.md, Task 3):
// it answers nothing and reads no secret. It exists so the folder deploys and
// type-checks with its config entry; no job of this function is queued yet
// (spend is off and nothing schedules one).

import "./jobs.ts";

Deno.serve(() => new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } }));
