/**
 * The admin's Satellite spending setting: the switch, the three caps and how
 * many sites are linked. Read and changed only through the satellite
 * function's spend.get and spend.set actions (admins only).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type SatelliteCaps = { sites: number; posts_per_week: number; platforms: number };
export type SatelliteSpend = { on: boolean; caps: SatelliteCaps; linked_sites: number };

const KEY = ["satellite-spend"];

async function call(body: Record<string, unknown>): Promise<SatelliteSpend> {
  const { data, error } = await supabase.functions.invoke("satellite", { body });
  if (error || data?.error) throw new Error(typeof data?.error === "string" ? data.error : error?.message ?? "Not saved.");
  return data as SatelliteSpend;
}

export function useSatelliteSpend(enabled = true) {
  return useQuery({ queryKey: KEY, enabled, queryFn: () => call({ action: "spend.get" }) });
}

export function useSetSatelliteSpend() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: { on?: boolean; caps?: Partial<SatelliteCaps> }) => call({ action: "spend.set", ...change }),
    onSuccess: (data) => { qc.setQueryData(KEY, data); void qc.invalidateQueries({ queryKey: KEY }); },
  });
}
