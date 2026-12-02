// supabase/functions/linkedin-auth/index.ts
//
// LinkedIn's callback for connecting a thought leadership person's LinkedIn
// (the LinkedAI developer app). The sign-in starts with the thought-leadership
// action linkedin.connect; LinkedIn sends the browser back here:
//
//   GET ?code=..&state=..        (or ?error=..&state=..)
//
// There is no session on a browser redirect, so the single-use state is the
// proof (_shared/linkedin/connect.ts). The browser is always sent on to the
// person's page with a short outcome word; nothing here answers a token.
//
// Exact address to add in the LinkedIn app's Auth tab (Authorized redirect
// URLs): https://rwouwxqggjjacbpbhqsn.supabase.co/functions/v1/linkedin-auth

import { createClient } from "../_shared/supabase.ts";
import { finishConnect, returnUrl } from "../_shared/linkedin/connect.ts";
import { callbackUrl, linkedinConfig } from "../_shared/linkedin/oauth.ts";

const back = (to: string) => new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method !== "GET" || !url.searchParams.has("state")) return new Response("Not found", { status: 404 });
  const config = linkedinConfig((k) => Deno.env.get(k));
  if (!config) return back(returnUrl({ outcome: "refused" }));
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const done = await finishConnect(db, config, {
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
    error: url.searchParams.get("error"),
    redirectUri: callbackUrl(Deno.env.get("SUPABASE_URL") ?? ""),
  }, new Date()).catch((e) => {
    console.warn("[linkedin-auth] the sign-in did not finish", e instanceof Error ? e.message : String(e));
    return { outcome: "not_saved" as const };
  });
  if (done.outcome !== "connected") console.warn("[linkedin-auth] not connected:", done.outcome);
  return back(returnUrl(done));
});
