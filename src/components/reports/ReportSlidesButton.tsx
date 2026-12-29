/**
 * A report as a Google Slides deck (spec: docs/superpowers/specs/2026-12-29-slides-claude-context-lookback-design.md,
 * part 1), for Moburst staff: a new copy of the Moburst template in ai@moburst.com's Drive, shared with whoever asks,
 * the same way a strategy's deck is made (components/strategy/StrategyExports.tsx). A report's wording can change after
 * its deck was made, so a finished deck always comes with "Make a new deck". While Google is not connected there is no
 * button to make one, and no note about it; a deck made earlier still opens. A request that does not get through is
 * sent again quietly; when it still does not, the button is back for another press (Lital, 26 Nov 2026).
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Presentation } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { sendQuietly, writeResendable } from "@/lib/quietSend";
import { madeOn } from "@/lib/strategyView";

interface Deck { id: string; status: string; url: string | null; made_at: string | null; created_at: string }

const OPEN = (d: Deck) => d.status === "queued" || d.status === "making";

export function ReportSlidesButton({ reportId, kind }: { reportId: string; kind: "social" | "competitive" }) {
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
  const decks = useQuery({
    queryKey: ["report-slides", kind, reportId],
    queryFn: async () => {
      const { data, error } = await supabase.from("report_slides").select("id, status, url, made_at, created_at")
        .eq(kind === "competitive" ? "competitive_report_id" : "report_id", reportId).order("created_at", { ascending: false }).limit(5);
      if (error) throw error;
      return (data ?? []) as Deck[];
    },
    // While a deck is being made, look again every few seconds.
    refetchInterval: (q) => ((q.state.data ?? []).some(OPEN) ? 5000 : false),
  });

  const ask = async () => {
    setAsking(true);
    const { error } = await sendQuietly(() => supabase.rpc("report_slides_request", { p_table: kind === "competitive" ? "competitive_reports" : "reports", p_report: reportId }), { again: writeResendable });
    if (error) console.warn("[report deck] not asked yet", error);
    await decks.refetch();
    setAsking(false);
  };

  const made = (decks.data ?? []).find((d) => d.status === "done" && d.url);
  if (asking || (decks.data ?? []).some(OPEN)) return <Button size="sm" disabled><Loader2 className="animate-spin" /> Making the deck</Button>;
  const connected = google.data?.connected === true;
  return (
    <>
      {made && (
        <Button size="sm" variant="outline" asChild>
          <a href={made.url as string} target="_blank" rel="noopener noreferrer" title={`Google Slides deck, ${madeOn(made.made_at ?? made.created_at)}`}><Presentation /> Open the Google Slides deck</a>
        </Button>
      )}
      {connected && <Button size="sm" variant={made ? "ghost" : "default"} onClick={() => void ask()}><Presentation /> {made ? "Make a new deck" : "Google Slides deck"}</Button>}
    </>
  );
}
