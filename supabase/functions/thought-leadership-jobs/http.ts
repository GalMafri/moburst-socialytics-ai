// Copy of thought-leadership/http.ts; edit the source and run scripts/tl-copy-shared.mjs
// JSON answers with CORS; a refusal is plain words, never a stack.

import { AuthzError } from "../_shared/auth/authz.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Reply {
  readonly body: unknown;
  readonly status: number;
  constructor(body: unknown, status = 200) {
    this.body = body;
    this.status = status;
  }
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError || e instanceof AuthzError) {
    if (e.status >= 500) console.error("[thought-leadership]", e.message);
    return json({ error: e.message }, e.status);
  }
  console.error("[thought-leadership]", e);
  return json({ error: "Something went wrong. Try again." }, 500);
}
