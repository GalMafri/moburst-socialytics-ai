/**
 * The company's proof library (spec 8.4): the pages pieces may cite, read
 * from its own site and from links people add. A page from outside the
 * company's own site carries a small "outside source" label. Reading the
 * site again shows only while spend is on; adding a link always works.
 */

import { useState } from "react";
import { ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { useClientSweep, useTlAction } from "@/hooks/useThoughtLeadership";
import type { TlProof } from "@/lib/thoughtLeadership";

const STATE: Record<string, string> = { pending: "Being read", read: "Read", failed: "Not read" };

export function OutsideSource() {
  return <Badge variant="outline" className="t-label">outside source</Badge>;
}

export function ProofLibrary({ clientId, proof }: { clientId: string; proof: TlProof[] }) {
  const [url, setUrl] = useState("");
  const { run, busy } = useTlAction();
  const { spend } = useClientSweep(clientId);
  const add = async () => {
    if (await run("proof.add", { client_id: clientId, url: url.trim() })) setUrl("");
  };
  return (
    <Section
      layout="split"
      eyebrow="Proof"
      title="Proof library"
      description="Pages from the company's site and links you add. Pieces cite only what is on these pages."
    >
      <div className="space-y-3">
        <div className="flex gap-2">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="A page to add as proof" />
          <Button size="sm" onClick={add} disabled={!!busy || !url.trim()}>
            {busy === "proof.add" && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden />}
            Add
          </Button>
          {spend && (
            <Button size="sm" variant="outline" onClick={() => void run("proof.refresh", { client_id: clientId })} disabled={!!busy}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden />Read the site again
            </Button>
          )}
        </div>
        {proof.length > 0 && (
          <ul className="space-y-2" aria-label="Proof pages">
            {proof.map((p) => (
              <li key={p.id} className="glass-inner flex items-center gap-3 p-inner">
                <a href={p.url} target="_blank" rel="noopener noreferrer" className="t-link min-w-0 flex-1 truncate">
                  {p.title || p.url}
                  <ExternalLink className="ml-1 inline h-3 w-3" aria-hidden />
                </a>
                {p.outside_domain && <OutsideSource />}
                <span className="t-label">{STATE[p.status] ?? "Read"}</span>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${p.title || p.url}`} onClick={() => void run("proof.remove", { proof_id: p.id })} disabled={!!busy}>
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}
