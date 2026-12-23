/** The reads behind the thought leadership Performance page. Row access decides which people a viewer gets. */

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { readAll } from "@/lib/readAll";
import type { Counts, ResultsRange } from "@/lib/tlPerformance";
import { sinceFor } from "@/lib/tlPerformance";
import type { TlPerson, TlPersonPost, TlPiece } from "@/lib/thoughtLeadership";

export type ResultsPerson = Pick<TlPerson, "id" | "client_id" | "full_name" | "linkedin_slug" | "kind" | "role" | "photo_path" | "status" | "performance" | "archived_at">;

/** Everyone the viewer can see, by name. */
export function useTlEveryone() {
  return useQuery({
    queryKey: ["tl", "performance", "people"],
    queryFn: () => readAll<ResultsPerson>((a, b) => supabase.from("tl_people").select("id, client_id, full_name, linkedin_slug, kind, role, photo_path, status, performance, archived_at")
      .is("archived_at", null).order("full_name").order("id").range(a, b) as never),
  });
}

/** Each person's posts of the period and the one before it, counts only. */
export function useTlEveryonesPosts(range: ResultsRange) {
  return useQuery({
    queryKey: ["tl", "performance", "posts", range],
    queryFn: async () => {
      const since = sinceFor(range);
      const rows = await readAll<Counts & { id: string; person_id: string }>((a, b) => {
        let q = supabase.from("tl_person_posts").select("id, person_id, published_at, reactions, comments, reposts");
        if (since) q = q.gte("published_at", since);
        return q.order("id").range(a, b) as never;
      });
      const out = new Map<string, Counts[]>();
      for (const r of rows) (out.get(r.person_id) ?? out.set(r.person_id, []).get(r.person_id)!).push(r);
      return out;
    },
  });
}

/** One person's posts and pieces, whole. */
export function useTlPersonResults(personId: string | null) {
  return useQuery({
    queryKey: ["tl", "performance", "person", personId],
    enabled: !!personId,
    queryFn: async () => {
      const [posts, pieces] = await Promise.all([
        readAll<TlPersonPost>((a, b) => supabase.from("tl_person_posts").select("*").eq("person_id", personId!).order("id").range(a, b) as never),
        readAll<TlPiece>((a, b) => supabase.from("tl_pieces").select("*").eq("person_id", personId!).order("id").range(a, b) as never),
      ]);
      return { posts, pieces };
    },
  });
}
