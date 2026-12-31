/**
 * The company's proof library (spec 8.4): the pages pieces may cite, read
 * from its own site and from links people add, as cards with the site's icon
 * and a coloured state. A page from outside the company's own site carries a
 * small "outside source" label. Reading the site again shows only while
 * spend is on; adding a link always works. The site is read in the
 * background, so once asked for the button shows the read as under way (and
 * takes no second press, which would queue nothing) until a page changes or
 * five minutes pass, while the library is looked at again.
 */

import { useState } from "react";
import { ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Favicon, SiteHost } from "@/components/ui/favicon";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { STUCK_MS, useAsked, useClientSweep, useTlAction, useTlProof } from "@/hooks/useThoughtLeadership";
import type { TlProof } from "@/lib/thoughtLeadership";

// "pending" is in line for a read; it is under way only while paid work can run (spend on). QA 8 Dec 2026, A8-05.
const STATE: Record<string, [string, StatusTone]> = { pending: ["Being read", "info"], read: ["Read", "success"], failed: ["Not read", "warning"] };

export function OutsideSource() {
  return <Badge variant="outline" className="t-label">outside source</Badge>;
}

export function ProofLibrary({ clientId, proof }: { clientId: string; proof: TlProof[] }) {
  const [url, setUrl] = useState("");
  const { run, busy } = useTlAction();
  const { spend } = useClientSweep(clientId);
  const [watchUntil, setWatchUntil] = useState(0);
  useTlProof(clientId, watchUntil);
  const reading = useAsked(proof.map((p) => `${p.id}:${p.status}:${p.read_at ?? ""}`).join(","));
  const readAgain = async () => {
    // Shown as under way only when the read was taken. QA 2 Dec 2026, T1-04.
    if ((await run("proof.refresh", { client_id: clientId }))?.queued !== true) return;
    reading.ask();
    setWatchUntil(Date.now() + STUCK_MS);
  };
  const add = async () => {
    if (await run("proof.add", { client_id: clientId, url: url.trim() })) setUrl("");
  };
  return (
    <Section
      layout="card"
      title="Proof library"
      meta={proof.length ? `${proof.length} ${proof.length === 1 ? "page" : "pages"}` : undefined}
      action={spend && (reading.waiting ? (
        <Button size="sm" variant="outline" disabled>
          <Loader2 className="animate-spin" aria-hidden />Reading the site
        </Button>
      ) : (
        <Button size="sm" variant="outline" onClick={() => void readAgain()} disabled={!!busy}>
          <RefreshCw aria-hidden />Read the site again
        </Button>
      ))}
    >
      <div className="flex max-w-2xl gap-2">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="A page to add as proof" />
        <Button size="sm" onClick={add} disabled={!!busy || !url.trim()} why={!url.trim() ? "Paste the page's link first." : null}>
          {busy === "proof.add" && <Loader2 className="animate-spin" aria-hidden />}
          Add
        </Button>
      </div>
      {proof.length > 0 && (
        <ul className="grid gap-inner sm:grid-cols-2 xl:grid-cols-3" aria-label="Proof pages">
          {proof.map((p) => {
            const [label, tone] = p.status === "pending" && !spend ? ["Waiting to be read", "neutral" as StatusTone] : STATE[p.status] ?? STATE.read;
            return (
              <li key={p.id} className="glass-inner flex min-w-0 flex-col gap-3 p-inner">
                <div className="flex min-w-0 items-start gap-3">
                  <Favicon url={p.url} className="mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-1">
                    {/* The title and the site are two lines of their own: side by side they ran together ("...Ad Accountmoburst.com"). QA 6 Dec 2026. */}
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="t-h4 block break-words hover:text-primary" title={p.title || p.url}>
                      {p.title || p.url}
                    </a>
                    <div className="t-label flex max-w-full items-center gap-1" data-testid="proof-site"><SiteHost url={p.url} /><ExternalLink className="h-3 w-3 shrink-0" aria-hidden /></div>
                  </div>
                  <Button variant="ghost" size="icon-sm" className="-mr-1 -mt-1" aria-label={`Remove ${p.title || p.url}`} onClick={() => void run("proof.remove", { proof_id: p.id })} disabled={!!busy}>
                    <X aria-hidden />
                  </Button>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <StatusBadge tone={tone}>{label}</StatusBadge>
                  {p.outside_domain && <OutsideSource />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
