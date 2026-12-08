/**
 * Add a person by their LinkedIn profile address (spec 8.1), or a company page by its address; their posts are read and
 * learned from once they are added. A company page has a name and no role.
 */

import { useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { COMPANY_PAGE_IN_CALENDAR, isCompanyPageUrl, MAX_PEOPLE } from "@/lib/thoughtLeadership";
import { HeldButton } from "./Held";

/**
 * `active` is how many active people the company has: at the limit the button is held with its reason (QA 2 Dec 2026, T1-05).
 * `pagesAllowed`: only a company with thought leadership alone has its company page here; otherwise its content calendar
 * plans that page, and Add is held with the server's words (Lital, 8 Dec 2026).
 */
export function AddPersonDialog({ clientId, active, pagesAllowed = false }: { clientId: string; active: number; pagesAllowed?: boolean }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const { run, busy } = useTlAction();
  const page = isCompanyPageUrl(url);

  const add = async () => {
    const fields: Record<string, unknown> = { client_id: clientId, linkedin_url: url.trim() };
    if (name.trim()) fields.full_name = name.trim();
    if (role.trim() && !page) fields.role = role.trim();
    if (!(await run("person.add", fields))) return;
    setOpen(false);
    setUrl("");
    setName("");
    setRole("");
  };

  return (
    <>
      <HeldButton size="sm" onClick={() => setOpen(true)} why={active >= MAX_PEOPLE ? `A company can have at most ${MAX_PEOPLE} active people. Archive someone first.` : null}>
        <UserPlus className="h-3.5 w-3.5 mr-1.5" aria-hidden />Add a person
      </HeldButton>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{pagesAllowed ? "Add a person or company page" : "Add a person"}</DialogTitle>
            <DialogDescription>Their recent LinkedIn posts are read to learn how they write and what they talk about.{pagesAllowed ? " A company page writes as the company." : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="tl-person-url">{pagesAllowed ? "LinkedIn profile or company page address" : "LinkedIn profile address"}</Label>
              <Input id="tl-person-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.linkedin.com/in/name" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-person-name">{page ? "Company name" : "Name"}</Label>
              <Input id="tl-person-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            {!page && (
              <div className="space-y-1">
                <Label htmlFor="tl-person-role">Role</Label>
                <Input id="tl-person-role" value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} placeholder="For example: CEO" />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={!!busy}>Cancel</Button>
            <Button onClick={add} disabled={!!busy || !url.trim() || (page && !pagesAllowed)} why={!url.trim() ? "Paste the person's LinkedIn link first." : page && !pagesAllowed ? COMPANY_PAGE_IN_CALENDAR : null}>
              {busy && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden />}
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
