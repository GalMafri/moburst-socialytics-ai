// supabase/functions/thought-leadership/http.ts
//
// How the thought leadership function answers: CORS on every response (the
// screens call it from the browser, like revise-suggestion), JSON bodies, a
// refusal as an HttpError, and never a stack or an internal message (those go
// to the server log only).

import { AuthzError } from "../_shared/auth/authz.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

/** A refusal the caller may read: its message is shown as it is, so it is plain words. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** What a handler returns when it answers with another status than 200 (202 for queued work). */
export class Reply {
  readonly body: unknown;
  readonly status: number;
  constructor(body: unknown, status = 200) {
    this.body = body;
    this.status = status;
  }
}

/** Anything thrown, as the Response to return: a refusal keeps its status and message; anything else is a plain 500. */
export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError || e instanceof AuthzError) {
    if (e.status >= 500) console.error("[thought-leadership]", e.message);
    return json({ error: e.message }, e.status);
  }
  console.error("[thought-leadership]", e);
  return json({ error: "Something went wrong. Try again." }, 500);
}
