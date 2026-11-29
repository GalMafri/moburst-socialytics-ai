import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ReadProfile } from "@/lib/competitiveFlow";

/**
 * The public profiles the weekly reads cover for these clients (social_profiles,
 * competitiveFlow.ts describeProfiles and profileStatus). Staff only: a client
 * cannot read the table, gets no rows, and the screens then say nothing about
 * profiles.
 */
export function useReadProfiles(clientIds: string[], enabled = true) {
  const ids = [...new Set(clientIds.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["read-profiles", ...ids],
    enabled: enabled && ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from("social_profiles")
        .select("client_id, competitor_id, platform, handle, active, confirmed, confirmed_reason, last_read_at, last_read_status")
        .in("client_id", ids).eq("active", true);
      if (error) throw error;
      return (data ?? []) as ReadProfile[];
    },
    staleTime: 60_000,
  });
}
