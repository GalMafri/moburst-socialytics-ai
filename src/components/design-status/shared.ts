/** The query the design status bar reads; anything that starts or finishes a design has it read again. */
export const MY_DESIGNS_KEY = ["my-designs"] as const;

/** Whether a press outside a panel or pop-up landed on the design status bar, which leaves it open. */
export function inDesignStatusBar(event: { target: EventTarget | null; detail?: { originalEvent?: Event } }): boolean {
  const target = event.detail?.originalEvent?.target ?? event.target;
  return target instanceof Element && !!target.closest("[data-design-status]");
}
