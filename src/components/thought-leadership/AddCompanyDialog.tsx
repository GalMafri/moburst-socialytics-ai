/**
 * Add a company for thought leadership (3 Dec 2026). Lital: "i don't want to
 * have to setup a client if they only have TL as a service", and "it should
 * be able to identify an existing client TL if it exists and if not, set it
 * up with that guardrail".
 *
 * What is typed is looked up among the clients as it is typed (company.find:
 * website, LinkedIn page, name). A client found is used ("Use this one"; an
 * archived one is brought back for thought leadership only). When nothing
 * matches, the company is added as one that buys only thought leadership, so
 * no social work runs for it. A name that only looks like a client's can be
 * passed over; a website or LinkedIn page that matches cannot. The server
 * checks the same again. Staff only.
 */

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { ClientLogo } from "@/components/clients/ClientLogo";
import { useAuth } from "@/hooks/useAuth";
import { callTl, useTlAction } from "@/hooks/useThoughtLeadership";

interface Match {
  client_id: string;
  name: string;
  website_url: string | null;
  logo_url: string | null;
  archived: boolean;
  tl_only: boolean;
  tl_on: boolean;
  by: Array<"website" | "linkedin" | "name">;
}

const LOOKUP_MS = 300;
/** Turning the tab on for an active client is an admin's call (the server says the same); an archived one is brought back by any staff. */
const adminOnly = (m: Match, isAdmin: boolean) => !isAdmin && !m.archived && !m.tl_on;
const hostOf = (url: string | null) => (url ?? "").replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");

export function AddCompanyDialog() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [linkedin, setLinkedin] = useState("");
  // null: nothing typed yet, or still looking.
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [again, setAgain] = useState(0);
  const { run, busy } = useTlAction();
  const { isAdmin } = useAuth();

  useEffect(() => {
    if (!open) return;
    const q = { name: name.trim(), website: website.trim(), linkedin: linkedin.trim() };
    setMatches(null);
    if (!q.name && !q.website && !q.linkedin) return;
    let live = true;
    const t = setTimeout(async () => {
      const answer = await callTl("company.find", q);
      // A lookup that did not go through finds nothing; adding is checked again on the server.
      if (live) setMatches(answer.ok ? ((answer.data?.matches as Match[] | undefined) ?? []) : []);
    }, LOOKUP_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [open, name, website, linkedin, again]);

  const close = () => {
    setOpen(false);
    setName("");
    setWebsite("");
    setLinkedin("");
    setMatches(null);
  };

  const add = async (fields: Record<string, unknown>) => {
    const out = await run("company.add", fields);
    if (!out?.client_id) {
      setAgain((n) => n + 1);
      return;
    }
    close();
    navigate(`/clients/${String(out.client_id)}/thought-leadership`);
  };

  const strong = !!matches?.some((m) => m.by.includes("website") || m.by.includes("linkedin"));
  const ready = !!name.trim() && matches !== null && !busy;

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <Building2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />Add a company
      </Button>
      <Dialog open={open} onOpenChange={(o) => {
        if (busy) return;
        if (o) setOpen(true);
        else close();
      }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a company</DialogTitle>
            <DialogDescription>If the company is already a client, use that client. Otherwise it is added for thought leadership only.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="tl-company-name">Company name</Label>
              <Input id="tl-company-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-company-website">Website</Label>
              <Input id="tl-company-website" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="example.com" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-company-linkedin">LinkedIn company page</Label>
              <Input id="tl-company-linkedin" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder="https://www.linkedin.com/company/name" />
            </div>
            {!!matches?.length && (
              <div className="space-y-2 pt-1">
                <p className="t-label">{strong ? "This company is already a client" : "Clients with a similar name"}</p>
                <ul className="space-y-2" aria-label="Matching clients">
                  {matches.map((m) => (
                    <li key={m.client_id} className="glass-inner flex min-w-0 items-center gap-3 p-3">
                      <ClientLogo client={{ name: m.name, logo_url: m.logo_url }} size="compact" />
                      <span className="min-w-0 flex-1">
                        <span className="t-h4 block break-words">{m.name}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          {m.website_url && <span className="t-label break-all">{hostOf(m.website_url)}</span>}
                          {m.archived && <StatusBadge tone="neutral">Archived</StatusBadge>}
                          {m.tl_on && !m.archived && <StatusBadge tone="success">Has thought leadership</StatusBadge>}
                        </span>
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!!busy || adminOnly(m, isAdmin)}
                        why={adminOnly(m, isAdmin) ? "An admin turns thought leadership on for an existing client." : null}
                        onClick={() => void add({ client_id: m.client_id })}
                      >
                        Use this one
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={!!busy}>Cancel</Button>
            {matches === null || matches.length === 0 ? (
              <Button onClick={() => void add({ name: name.trim(), website: website.trim(), linkedin: linkedin.trim() })} disabled={!ready} why={!name.trim() ? "Type the company's name first." : matches === null ? "Checking whether the company is already added." : null}>
                {busy === "company.add" && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden />}
                Add as a new company
              </Button>
            ) : !strong ? (
              <Button variant="outline" onClick={() => void add({ name: name.trim(), website: website.trim(), linkedin: linkedin.trim(), new_anyway: true })} disabled={!ready} why={!name.trim() ? "Type the company's name first." : null}>
                It's a different company
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
