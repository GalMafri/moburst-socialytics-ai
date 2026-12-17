/**
 * The client's answers on approval links, read once for the whole calendar
 * (Lital, 17 Dec 2026): every card and the post's panel read them from here.
 * Read again every 20 seconds, so an answer the client gives shows without a
 * reload. Staff also read the links, to tell when a post changed after the
 * client saw it; a client's own users read only the answers.
 */

import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { FeedbackRow, LinkRow } from "@/lib/calendarApproval";

export interface ClientFeedbackValue {
  feedback: FeedbackRow[];
  links: Array<Pick<LinkRow, "id" | "created_at" | "snapshot">>;
}

const Ctx = createContext<ClientFeedbackValue | null>(null);

/** How often the answers are read again, so one the client gives shows within seconds. */
export const FEEDBACK_REFRESH_MS = 20_000;

/** The client's answers and links: one read, shared by the cards, the panel and the feedback bar. */
export function useClientFeedbackQuery(clientId: string | undefined) {
  return useQuery({
    queryKey: ["client-approval-feedback", clientId],
    enabled: !!clientId,
    refetchInterval: FEEDBACK_REFRESH_MS,
    queryFn: async (): Promise<ClientFeedbackValue> => {
      const [f, l] = await Promise.all([
        supabase.from("calendar_approval_feedback")
          .select("id, link_id, client_id, post_key, kind, comment, author_name, created_at")
          .eq("client_id", clientId!)
          .order("created_at", { ascending: false })
          .limit(2000),
        supabase.from("calendar_approval_links")
          .select("id, created_at, snapshot")
          .eq("client_id", clientId!)
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      if (f.error) throw f.error;
      // A client's own users cannot read the links: they get the answers alone.
      return { feedback: (f.data ?? []) as unknown as FeedbackRow[], links: l.error ? [] : ((l.data ?? []) as unknown as ClientFeedbackValue["links"]) };
    },
  });
}

export function ClientFeedbackProvider({ clientId, children }: { clientId: string | undefined; children: ReactNode }) {
  const q = useClientFeedbackQuery(clientId);
  return <Ctx.Provider value={q.data ?? { feedback: [], links: [] }}>{children}</Ctx.Provider>;
}

/** The client's answers, or null outside the calendar. */
export function useClientFeedback(): ClientFeedbackValue | null {
  return useContext(Ctx);
}
