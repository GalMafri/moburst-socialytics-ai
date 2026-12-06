/** Add a person by their LinkedIn profile address (spec 8.1); their posts are read and learned from once they are added. */

import { useState } from "react";
import { Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { MAX_PEOPLE } from "@/lib/thoughtLeadership";
import { HeldButton } from "./Held";

/** `active` is how many active people the company has: at the limit the button is held with its reason (QA 2 Dec 2026, T1-05). */
export function AddPersonDialog({ clientId, active }: { clientId: string; active: number }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const { run, busy } = useTlAction();

  const add = async () => {
    const fields: Record<string, unknown> = { client_id: clientId, linkedin_url: url.trim() };
    if (name.trim()) fields.full_name = name.trim();
    if (role.trim()) fields.role = role.trim();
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
            <DialogTitle>Add a person</DialogTitle>
            <DialogDescription>Their recent LinkedIn posts are read to learn how they write and what they talk about.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="tl-person-url">LinkedIn profile address</Label>
              <Input id="tl-person-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.linkedin.com/in/name" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-person-name">Name</Label>
              <Input id="tl-person-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tl-person-role">Role</Label>
              <Input id="tl-person-role" value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} placeholder="For example: CEO" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={!!busy}>Cancel</Button>
            <Button onClick={add} disabled={!!busy || !url.trim()} why={!url.trim() ? "Paste the person's LinkedIn link first." : null}>
              {busy && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" aria-hidden />}
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
