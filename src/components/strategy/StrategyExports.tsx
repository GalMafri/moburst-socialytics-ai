/**
 * The strategy's exports (spec: docs/superpowers/specs/2026-11-03-strategy-v2-
 * design.md, section 4): the PDF, from the page itself, which works whatever
 * Google's state; and a Google Slides deck, a new copy in ai@moburst.com's
 * Drive shared with whoever asks. The deck button says what is true: the
 * deck being made, the deck made on a date with Open, "Make a new deck" when
 * the strategy or a person's version changed since, a deck that failed with
 * a way to try again. While Google is not connected there is no Slides
 * button. A request that does not get through is sent again quietly; when it
 * still does not, the button is back for another press. No on-screen notes
 * about the tool's own state (Lital, 26 Nov 2026).
 */

import { useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Loader2, Presentation } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { ExportPdfButton } from "@/components/reports/ExportPdfButton";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { madeOn } from "@/lib/strategyView";

export interface DeckExport {
  id: string;
  status: string;
  url: string | null;
  strategy_written_at: string;
  edits_at: string | null;
  /** How many people's versions there were when the deck was asked for; absent for decks asked for before 2 Dec 2026. */
  edits_count?: number | null;
  made_at: string | null;
  created_at: string;
}

/** What the deck button says and does, from Google's state, the exports and the strategy. */
export function deckState(a: { connected: boolean | null; exports: DeckExport[]; writtenAt: string; newestEdit: string | null; edits?: number }):
  | { kind: "not_connected"; url?: string; on?: string } | { kind: "failed"; url?: string; on?: string } | { kind: "making" } | { kind: "made"; url: string; on: string } | { kind: "stale"; url: string; on: string } | { kind: "none" } {
  const latest = a.exports[0];
  if (latest && (latest.status === "queued" || latest.status === "making")) return { kind: "making" };
  const done = a.exports.find((e) => e.status === "done" && e.url);
  // A deck made earlier stays in Drive and can still be opened.
  if (a.connected === false) return done ? { kind: "not_connected", url: done.url as string, on: madeOn(done.made_at ?? done.created_at) } : { kind: "not_connected" };
  // The newest deck failed: say so, and keep an earlier deck that can still be opened.
  if (latest?.status === "failed") return done ? { kind: "failed", url: done.url as string, on: madeOn(done.made_at ?? done.created_at) } : { kind: "failed" };
  if (!done) return { kind: "none" };
  // QA 2 Dec 2026, S1-02: the deck matches the page while the people's versions are the ones it was asked with.
  // Handing a section back deletes its version, so the newest time can move backwards or go away, and with an
  // older section handed back only the count shows it: any difference makes the deck out of date.
  const editsMoved = (a.newestEdit ? Date.parse(a.newestEdit) : null) !== (done.edits_at ? Date.parse(done.edits_at) : null);
  const editsCounted = typeof done.edits_count === "number" && typeof a.edits === "number" && done.edits_count !== a.edits;
  const changed = Date.parse(done.strategy_written_at) !== Date.parse(a.writtenAt) || editsMoved || editsCounted;
  return { kind: changed ? "stale" : "made", url: done.url as string, on: madeOn(done.made_at ?? done.created_at) };
}

export function StrategyExports({ clientId, client, writtenAt, newestEdit, edits, contentRef }: {
  clientId: string;
  client: string;
  writtenAt: string;
  newestEdit: string | null;
  /** How many people's versions the page shows. */
  edits?: number;
  contentRef: RefObject<HTMLDivElement>;
}) {
  const [asking, setAsking] = useState(false);
  const google = useQuery({
    queryKey: ["google-status"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("google-auth", { body: { action: "status" } });
      if (error || data?.error) throw error ?? new Error(String(data.error));
      return data as { ready: boolean; connected: boolean };
    },
    staleTime: 60_000,
  });
  const exports = useQuery({
    queryKey: ["strategy-exports", clientId],
    queryFn: async () => {
      const { data, error } = await supabase.from("content_strategy_exports")
        .select("id, status, url, strategy_written_at, edits_at, edits_count, made_at, created_at").eq("client_id", clientId).order("created_at", { ascending: false }).limit(5);
      if (error) throw error;
      return (data ?? []) as DeckExport[];
    },
    // While a deck is being made, look again every few seconds.
    refetchInterval: (q) => ((q.state.data ?? []).some((e: DeckExport) => e.status === "queued" || e.status === "making") ? 5000 : false),
  });

  const state = deckState({ connected: google.data ? google.data.connected : null, exports: exports.data ?? [], writtenAt, newestEdit, edits });
  // A request that still did not get through after the quiet resends leaves the button for another press, with no
  // on-screen note (Lital, 26 Nov 2026); the reason goes to the console.
  const ask = async () => {
    setAsking(true);
    const { error } = await sendQuietly(() => supabase.rpc("strategy_deck_request", { p_client: clientId }), { again: writeResendable });
    if (error) console.warn("[strategy deck] not asked yet", error);
    await exports.refetch();
    setAsking(false);
  };

  return (
    <div className="flex flex-col items-start gap-1.5 lg:items-end" data-print="hide">
      <div className="flex flex-wrap items-center gap-2">
        <ExportPdfButton contentRef={contentRef} filename={`${client} Social strategy`} title={`${client} | Social strategy`} />
        {state.kind === "making" || asking ? (
          <Button size="sm" disabled><Loader2 className="animate-spin" /> Making the deck</Button>
        ) : state.kind === "made" ? (
          <Button size="sm" variant="outline" asChild>
            <a href={state.url} target="_blank" rel="noopener noreferrer"><Presentation /> Open the Google Slides deck</a>
          </Button>
        ) : state.kind === "stale" ? (
          <>
            <Button size="sm" onClick={() => void ask()}><Presentation /> Make a new deck</Button>
            <a className="t-link inline-flex items-center gap-1" href={state.url} target="_blank" rel="noopener noreferrer">Open the deck {state.on} <ExternalLink className="h-3 w-3" aria-hidden /></a>
          </>
        ) : state.kind === "failed" ? (
          // Nothing fails visibly (rule 7). A deck that was not made leaves the
          // true state: no deck for this strategy yet, and an earlier one, if
          // there is one, still opens.
          <>
            <Button size="sm" onClick={() => void ask()}><Presentation /> {state.url ? "Make a new deck" : "Google Slides deck"}</Button>
            {state.url && <a className="t-link inline-flex items-center gap-1" href={state.url} target="_blank" rel="noopener noreferrer">Open the deck {state.on} <ExternalLink className="h-3 w-3" aria-hidden /></a>}
          </>
        ) : (
          <>
            {/* Google not connected: no Slides button and no note about it (Lital, 26 Nov 2026). The PDF works. */}
            {state.kind !== "not_connected" && <Button size="sm" onClick={() => void ask()}><Presentation /> Google Slides deck</Button>}
            {state.kind === "not_connected" && state.url && (
              <a className="t-link inline-flex items-center gap-1" href={state.url} target="_blank" rel="noopener noreferrer">Open the deck {state.on} <ExternalLink className="h-3 w-3" aria-hidden /></a>
            )}
          </>
        )}
      </div>
      {state.kind === "made" && <p className="t-label">Google Slides deck, {state.on}</p>}
    </div>
  );
}
