// Client setup, "Share Facebook and Instagram posts" (approved by Lital, 29
// Dec 2026): with it on, the client's weekly plans make one post for both
// instead of one for each. Staff only, as the page is. A change is saved at
// once and starts with the next week that is planned.

import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { SetupSection } from "@/components/onboarding/SetupSection";
import { NOT_YET, NotYet } from "@/components/ui/not-yet";
import { Switch } from "@/components/ui/switch";
import { sendQuietly, writeResendable } from "@/lib/quietSend";

export function SharePostsSwitch({ clientId, on, onSaved }: { clientId: string; on: boolean; onSaved: () => void }) {
  // What was chosen here, until the client's own row says the same.
  const [picked, setPicked] = useState<boolean | null>(null);
  const [state, setState] = useState<"saving" | "saved" | "refused" | null>(null);

  const turn = async (next: boolean) => {
    const before = picked;
    setPicked(next);
    setState("saving");
    // A client this person cannot change answers with no row and no error.
    const { data, error } = await sendQuietly(() => supabase.from("clients").update({ share_meta_posts: next }).eq("id", clientId).select("id"), { again: writeResendable });
    if (error || !data?.length) {
      setPicked(before);
      setState("refused");
      return;
    }
    setState("saved");
    onSaved();
  };

  return (
    <SetupSection
      eyebrow="Weekly plans"
      title="Share Facebook and Instagram posts"
      description="Weekly plans make one post that goes out on both, with the same copy and design, instead of one for each. It starts with the next week that is planned. Stories stay on Instagram, and any single post can still be changed on the calendar."
    >
      <div className="space-y-2">
        <div className="flex items-center gap-4">
          <Switch id="share-meta-posts" checked={picked ?? on} disabled={state === "saving"} onCheckedChange={(v) => void turn(v)} />
          <label htmlFor="share-meta-posts" className="t-body">Make one post for both</label>
        </div>
        {state === "saving" && <p role="status" className="t-secondary">Saving…</p>}
        {state === "saved" && <p role="status" className="t-secondary">Saved.</p>}
        {state === "refused" && <NotYet>{NOT_YET.feedback}</NotYet>}
      </div>
    </SetupSection>
  );
}
