import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

/**
 * The signed-in user's database id, kept current: a session that was not
 * ready when the page opened (a sign-in still being handed over) is known as
 * soon as it is. Null while nobody is signed in.
 */
export function useSessionUserId(): string | null {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const auth = supabase.auth as Partial<typeof supabase.auth> | undefined;
    let live = true;
    if (typeof auth?.getSession === "function") {
      void auth.getSession().then(({ data }) => { if (live) setId((known) => data.session?.user?.id ?? known); });
    }
    const listening = typeof auth?.onAuthStateChange === "function"
      ? auth.onAuthStateChange((_event, session) => { if (live) setId(session?.user?.id ?? null); })
      : null;
    return () => { live = false; listening?.data?.subscription?.unsubscribe?.(); };
  }, []);
  return id;
}
