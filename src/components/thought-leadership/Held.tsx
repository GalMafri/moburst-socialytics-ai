/**
 * A button held because a press could not do anything yet (2 Dec 2026: "some
 * of the buttons don't work"). It stays in its place, turned off, and says why
 * in its tooltip and to a screen reader, never as a note on the page. Without
 * a reason it is the plain button. The saying itself is the Button's own `why`
 * (QA 6 Dec 2026), so every screen holds a button the same way.
 */

import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";

export function HeldButton({ why, disabled, ...props }: ComponentProps<typeof Button> & { why?: string | null }) {
  return <Button {...props} disabled={disabled || !!why} why={why} />;
}
