// Client setup, "Past posts to learn from" (Social AI sync, 23 Dec 2026): how
// many months back a client's past posts count for its writing style and its
// artwork. Staff only, as the page is. A choice is saved at once and the
// server reads the posts again (client_lookback_set), so what that costs is
// said beside it. Performance figures do not follow it.

import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { SetupSection } from "@/components/onboarding/SetupSection";
import { Label } from "@/components/ui/label";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sendQuietly, writeResendable } from "@/lib/quietSend";

/** The same choices as the server's (supabase/functions/_shared/lookback.ts). */
const MONTHS = [1, 2, 3, 6, 12];
const words = (m: number) => (m === 1 ? "Last month" : `Last ${m} months`);

export function PostsLookback({ clientId, months, onSaved }: { clientId: string; months: number | null | undefined; onSaved: () => void }) {
  const saved = MONTHS.includes(Number(months)) ? Number(months) : 3;
  // What was chosen here, until the client's own row says the same.
  const [picked, setPicked] = useState<number | null>(null);
  const [state, setState] = useState<"saving" | "saved" | "refused" | null>(null);

  const choose = async (value: string) => {
    const next = Number(value);
    if (!MONTHS.includes(next) || next === (picked ?? saved)) return;
    const before = picked;
    setPicked(next);
    setState("saving");
    const { error } = await sendQuietly(() => supabase.rpc("client_lookback_set", { p_client: clientId, p_months: next }), { again: writeResendable });
    if (error) {
      setPicked(before);
      setState("refused");
      return;
    }
    setState("saved");
    onSaved();
  };

  return (
    <SetupSection
      eyebrow="Learning"
      title="Past posts to learn from"
      description="How far back this client's posts count for its writing style, emojis, example posts and artwork, on each platform. When the period has too few designed posts, the artwork looks further back. Performance figures always cover 90 days."
    >
      <div className="space-y-2 max-w-sm">
        <Label htmlFor="posts-lookback">How far back</Label>
        <Select value={String(picked ?? saved)} onValueChange={(v) => void choose(v)} disabled={state === "saving"}>
          <SelectTrigger id="posts-lookback" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MONTHS.map((m) => <SelectItem key={m} value={String(m)}>{words(m)}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="t-label">A change reads the posts again right away: about $0.10 for the writing style and a little more for the artwork, charged to this client.</p>
        {state === "saving" && <p role="status" className="t-secondary">Saving…</p>}
        {state === "saved" && <p role="status" className="t-secondary">Saved. The posts are being read again.</p>}
        {state === "refused" && <NotYet>{NOT_YET.feedback}</NotYet>}
      </div>
    </SetupSection>
  );
}
