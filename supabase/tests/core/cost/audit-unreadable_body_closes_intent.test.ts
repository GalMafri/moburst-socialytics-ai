// Audit 29 Nov 2026: the provider answered (and charged) but the body cannot be read to the end (caller's AbortSignal.timeout
// fires mid-body, or the connection drops). The meter swallows the read error, records nothing and marks the
// intent COMPLETE with 0 events, so the reconciliation's "unrecorded calls" check never sees the call.
import { expect, it } from "vitest";
import { createMeter, type CostEventRow, type IntentRow } from "../../../functions/_shared/cost/meter";
import { PRICES } from "../../../functions/_shared/cost/pricing";

function broken(contentType: string, firstChunk: string): Response {
  const enc = new TextEncoder();
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (!sent) { sent = true; c.enqueue(enc.encode(firstChunk)); return; }
      c.error(new DOMException("The signal has been aborted", "AbortError"));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": contentType } });
}

async function run(answer: Response) {
  const rows: CostEventRow[] = [];
  const started: IntentRow[] = [];
  const completed: Array<{ id: string; events: number }> = [];
  const logs: string[] = [];
  const pending: Promise<unknown>[] = [];
  const meter = createMeter({
    tool: "advisor", env: "test", prices: PRICES, sharedFeatures: new Set(),
    sink: { insert: async (r) => { rows.push(...r); } },
    intents: { start: async (r) => { started.push(r); }, complete: async (id, _at, events) => { completed.push({ id, events }); } },
    fetch: (async () => answer) as typeof fetch,
    waitUntil: (p) => pending.push(p),
    log: (l) => logs.push(l),
  });
  const res = await meter.fetch({ tool: "advisor", clientId: "c1", feature: "deck.generate", actor: "schedule" }, "anthropic", "/v1/messages", { method: "POST", body: JSON.stringify({ model: "claude-sonnet-5-5" }) });
  await Promise.all(pending);
  void res;
  return { rows, started, completed, logs };
}

it("a streamed Claude reply cut off mid-stream is not closed as 'complete, 0 events'", async () => {
  const start = `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: "msg_1", model: "claude-sonnet-5-5", usage: { input_tokens: 5000, output_tokens: 1 } } })}\n\n`;
  const r = await run(broken("text/event-stream", start));
  // Either the input tokens already seen are recorded, or the intent stays open so the daily check counts the call.
  const recorded = r.rows.length > 0;
  const intentLeftOpen = r.completed.length === 0;
  expect(recorded || intentLeftOpen).toBe(true);
});

it("a JSON reply whose body read fails is not closed as 'complete, 0 events'", async () => {
  const r = await run(broken("application/json", '{"id":"msg_2","model":"claude-sonnet-5-5","usage":{"input_tok'));
  expect(r.rows.length > 0 || r.completed.length === 0).toBe(true);
});
