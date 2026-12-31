import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useActiveClients } from "@/lib/activeClients";
import { rememberClient } from "@/lib/rememberedClient";

/**
 * Which client a staff page is about, changed in place. The client on screen is the one the menu's Strategy and
 * Analytics open next time (31 Dec 2026), so a person working on one client is not asked for it again.
 */
export function ClientSwitcher({ value, page }: { value: string; page: "strategy" | "analytics" }) {
  const navigate = useNavigate();
  const { data: clients = [] } = useActiveClients("id, name");
  useEffect(() => { rememberClient(value); }, [value]);
  return (
    <div data-print="hide">
      <Select value={value} onValueChange={(v) => navigate(`/clients/${v}/${page}`)}>
        <SelectTrigger className="w-[220px]" aria-label="Client"><SelectValue placeholder="Client" /></SelectTrigger>
        <SelectContent>
          {clients.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}
