/**
 * Link a person to the account that approves as them (spec 7, staff only).
 * The function lists who may be linked: the company's own client users, and
 * for an admin also Moburst's people. A change sends the person's approved
 * and waiting pieces back to draft.
 */

import { useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTlAction } from "@/hooks/useThoughtLeadership";
import { firstName, type TlPerson } from "@/lib/thoughtLeadership";

type Linkable = { user_id: string; name: string | null; email: string | null; staff: boolean };
const NOBODY = "";

export function LinkPersonDialog({ person }: { person: TlPerson }) {
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState<Linkable[] | null>(null);
  const [chosen, setChosen] = useState<string>(person.user_id ?? NOBODY);
  const { run, busy } = useTlAction();
  const first = firstName(person.full_name);

  const show = async () => {
    setOpen(true);
    setChosen(person.user_id ?? NOBODY);
    setUsers(null);
    const answer = await run("person.linkable_users", { person_id: person.id });
    setUsers(Array.isArray(answer?.users) ? (answer.users as Linkable[]) : []);
  };
  const save = async () => {
    if (await run("person.link", { person_id: person.id, user_id: chosen || null })) setOpen(false);
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={show}><Link2 className="h-3.5 w-3.5 mr-1.5" aria-hidden />Link to an account</Button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Who approves as {first}</DialogTitle>
            <DialogDescription>The linked account approves {first}'s pieces in their own session. Changing it sends approved and waiting pieces back to draft.</DialogDescription>
          </DialogHeader>
          {users === null ? (
            <p className="t-secondary inline-flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />Loading the accounts</p>
          ) : (
            <fieldset className="space-y-2">
              <legend className="sr-only">Account</legend>
              {[{ user_id: NOBODY, name: "Nobody yet", email: null, staff: false }, ...users].map((u) => (
                <label key={u.user_id || "nobody"} className="glass-inner flex items-center gap-3 p-inner cursor-pointer">
                  <input type="radio" name={`link-${person.id}`} value={u.user_id} checked={chosen === u.user_id} onChange={() => setChosen(u.user_id)} />
                  <span className="t-body">{[u.name, u.email].filter(Boolean).join(" · ")}{u.staff ? " (Moburst)" : ""}</span>
                </label>
              ))}
            </fieldset>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={!!busy}>Cancel</Button>
            <Button onClick={save} disabled={!!busy || users === null || chosen === (person.user_id ?? NOBODY)}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
