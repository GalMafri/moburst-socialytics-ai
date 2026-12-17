/**
 * The calendar-approval function, as staff call it from the calendar: Send for
 * approval and Export PDF both make a client's approval link with it.
 */

import { supabase } from "@/integrations/supabase/client";

/** A refusal that carries the function's own line for the person (400, 403, 404), read from its answer. */
export class Refused extends Error {
  line: string | null;
  constructor(line: string | null) { super(line ?? "refused"); this.line = line; }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- supabase-js puts the Response on error.context.
async function refusalOf(error: any): Promise<Refused> {
  const ctx = error?.context;
  const status = typeof ctx?.status === "number" ? ctx.status : null;
  let line: string | null = null;
  try {
    const res = typeof ctx?.clone === "function" ? ctx.clone() : ctx;
    const body = typeof res?.json === "function" ? await res.json() : null;
    if (body && typeof body.error === "string") line = body.error;
  } catch {
    line = null;
  }
  return new Refused(status === 400 || status === 403 || status === 404 ? line : null);
}

export async function invoke(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("calendar-approval", { body });
  if (error) throw await refusalOf(error);
  return data as { ok?: boolean; link?: { id: string; token: string; expires_at: string } };
}
