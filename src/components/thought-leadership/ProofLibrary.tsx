/**
 * The company's proof library (spec 8.4): the pages pieces may cite, read
 * from its own site and from links people add, as cards with the site's icon
 * and a coloured state. A page from outside the company's own site carries a
 * small "outside source" label. Reading the site again shows only while
 * spend is on; adding a link always works.
 */

import { useState } from "react";
import { ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { useClientSweep, useTlAction } from "@/hooks/useThoughtLeadership";
import type { TlProof } from "@/lib/thoughtLeadership";

const STATE: Record<string, [string, StatusTone]> = { pending: ["Being read", "info"], read: ["Read", "success"], failed: ["Not read", "warning"] };

export function OutsideSource() {
  return <Badge variant="outline" className="t-label">outside source</Badge>;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The site's small icon, from its host. */
export function Favicon({ url, className = "h-5 w-5" }: { url: string; className?: string }) {
  const host = hostOf(url);
  return <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`} alt="" loading="lazy" className={`${className} shrink-0 rounded-[8px] bg-white/10`} />;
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
      title="Proof library"
      meta={proof.length ? `${proof.length} pages` : undefined}
      action={spend && (
        <Button size="sm" variant="outline" onClick={() => void run("proof.refresh", { client_id: clientId })} disabled={!!busy}>
          <RefreshCw aria-hidden />Read the site again
        </Button>
      )}
    >
      <div className="flex max-w-2xl gap-2">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="A page to add as proof" />
        <Button size="sm" onClick={add} disabled={!!busy || !url.trim()}>
          {busy === "proof.add" && <Loader2 className="animate-spin" aria-hidden />}
          Add
        </Button>
      </div>
      {proof.length > 0 && (
        <ul className="grid gap-inner sm:grid-cols-2 xl:grid-cols-3" aria-label="Proof pages">
          {proof.map((p) => {
            const [label, tone] = STATE[p.status] ?? STATE.read;
            return (
              <li key={p.id} className="glass-inner flex min-w-0 flex-col gap-3 p-inner">
                <div className="flex min-w-0 items-start gap-3">
                  <Favicon url={p.url} />
                  <div className="min-w-0 flex-1">
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="t-h4 line-clamp-2 hover:text-primary" title={p.title || p.url}>
                      {p.title || p.url}
                    </a>
                    <span className="t-label inline-flex max-w-full items-center gap-1"><span className="truncate">{hostOf(p.url)}</span><ExternalLink className="h-3 w-3 shrink-0" aria-hidden /></span>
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
