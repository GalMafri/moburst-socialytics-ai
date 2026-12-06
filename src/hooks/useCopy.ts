// A Copy button that answers (QA 6 Dec 2026, "some buttons are not functional"):
// the button says Copied for two seconds, and when the browser refuses (a page
// with no clipboard access, a blocked permission) it says "Not copied yet."
// next to the button instead of doing nothing. One rule for every Copy button.

import { useCallback, useEffect, useRef, useState } from "react";
import { NOT_YET, useNotYet } from "@/components/ui/not-yet";

export function useCopy() {
  const [copied, setCopied] = useState(false);
  const { line, say, clear } = useNotYet();
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  /** Runs the write (navigator.clipboard.writeText, say). Resolves true when it went through. */
  const copy = useCallback(async (write: () => Promise<void>): Promise<boolean> => {
    clear();
    try {
      await write();
      setCopied(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
      return true;
    } catch (e) {
      console.warn("[copy] not copied yet", e);
      setCopied(false);
      say(NOT_YET.copy);
      return false;
    }
  }, [clear, say]);

  return { copied, line, copy };
}
