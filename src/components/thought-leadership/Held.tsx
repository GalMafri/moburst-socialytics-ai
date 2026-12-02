/**
 * A button held because a press could not do anything yet (2 Dec 2026: "some
 * of the buttons don't work"). It stays in its place, turned off, and says why
 * in its tooltip and to a screen reader, never as a note on the page. Without
 * a reason it is the plain button.
 */

import { useId, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/hint";

export function HeldButton({ why, disabled, ...props }: ComponentProps<typeof Button> & { why?: string | null }) {
  const id = useId();
  if (!why) return <Button disabled={disabled} {...props} />;
  return (
    <Hint text={why}>
      {/* A turned-off button takes no pointer or focus, so its wrapper carries the tooltip. */}
      <span tabIndex={0} className="inline-flex rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <Button {...props} disabled aria-describedby={id} />
        <span id={id} className="sr-only">{why}</span>
      </span>
    </Hint>
  );
}
