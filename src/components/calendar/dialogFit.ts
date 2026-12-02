/**
 * The calendar's dialogs fit the window (UI pass, 2 Dec 2026). The shared
 * DialogContent is centred with no height limit, so a dialog taller than the
 * window (Send to Sprout with its media, New post, What's not right) ran off
 * the top and bottom at 1280x800 and on a phone, its buttons out of reach.
 *
 * DIALOG_FIT caps the dialog at the window with a 16px margin and scrolls it
 * inside itself; DIALOG_ACTIONS is its row of buttons, held at the bottom of
 * the dialog while the rest scrolls (the same bar as the thought leadership
 * editor's actions). It sticks at -24px, the dialog's padding, so nothing
 * scrolls into view under it. Both merge over the shared classes with cn.
 */
export const DIALOG_FIT = "w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain";

export const DIALOG_ACTIONS =
  "sticky -bottom-6 z-10 -mx-6 -mb-6 mt-2 flex flex-row flex-wrap items-center justify-end gap-2 sm:space-x-0 border-t border-[rgba(255,255,255,0.08)] bg-[rgba(10,11,15,0.94)] px-6 py-4 [backdrop-filter:blur(60px)_saturate(1.4)]";
