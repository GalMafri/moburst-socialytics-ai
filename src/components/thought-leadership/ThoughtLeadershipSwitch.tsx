/**
 * The admin's switch for a client's Thought leadership tab (spec 7). It
 * changes only through the function's client.switch action; the database
 * refuses the change from anyone but an admin. Staff see the tab either way.
 */

import { Feather } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Section } from "@/components/ui/section";
import { Switch } from "@/components/ui/switch";
import { useTlAction } from "@/hooks/useThoughtLeadership";

export function ThoughtLeadershipSwitch({ clientId, on }: { clientId: string; on: boolean }) {
  const qc = useQueryClient();
  const { run, busy } = useTlAction();
  const turn = async (next: boolean) => {
    await run("client.switch", { client_id: clientId, on: next });
    void qc.invalidateQueries({ queryKey: ["client", clientId] });
  };
  return (
    <Section
      layout="split"
      eyebrow="Thought leadership"
      title={<><Feather className="h-4 w-4 text-[#b9e045]" aria-hidden /> Thought leadership tab</>}
      description="Moburst's team always sees it. The client's own users see it when this is on."
    >
      <div className="flex items-center gap-4 glass-inner p-inner">
        <Switch id={`tl-switch-${clientId}`} checked={on} disabled={!!busy} onCheckedChange={(v) => void turn(v)} />
        <label htmlFor={`tl-switch-${clientId}`} className="t-body">Show the tab to the client's users</label>
      </div>
    </Section>
  );
}
