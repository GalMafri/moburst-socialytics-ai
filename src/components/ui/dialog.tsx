import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { inDesignStatusBar } from "@/components/design-status/shared";
import { cn } from "@/lib/utils";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/85 backdrop-blur-[3px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

/*
 * Every pop-up (Dialog, AlertDialog, Sheet) is held to the window and scrolls
 * inside itself, with its title, its close button and its actions kept in view
 * while the body scrolls (UI pass, 2 Dec 2026: pop-ups ran past the bottom of a
 * 768px screen with Save below the fold). The pop-up is the scroll container,
 * so no screen has to wrap its body in anything: the header sticks to the top,
 * the footer to the bottom, each on the pop-up glass (the popover surface,
 * rgb(10,11,15), made opaque: at 0.94 or even 0.98 white text scrolling under
 * the buttons still showed through on a phone) with a hairline between it and
 * the body, as a Section card's header has. They reach to the pop-up's edges
 * through its 24px padding (p-6), and their sticky offsets equal that padding,
 * so they meet the edge whichever way the browser measures it.
 *
 * The pin, the padding on the outer side and the cover are !important: a
 * screen that pinned its own footer before this (bottom-0, py-3, a 0.94
 * background) would otherwise win the class merge and stop 24px short of the
 * edge, with the scrolled body showing in the strip under the buttons.
 */
export const POPUP_HEADER =
  "sticky !-top-6 z-10 -mx-6 !-mt-6 px-6 !pt-6 pb-4 pr-14 border-b border-[rgba(255,255,255,0.06)] !bg-[rgb(10,11,15)] [backdrop-filter:blur(60px)_saturate(1.4)]";
export const POPUP_FOOTER =
  "sticky !-bottom-6 z-10 -mx-6 !-mb-6 mt-auto px-6 pt-4 !pb-6 !gap-2 border-t border-[rgba(255,255,255,0.06)] !bg-[rgb(10,11,15)] [backdrop-filter:blur(60px)_saturate(1.4)]";

/**
 * The close button: first on screen (order-first) but last in the DOM, so the
 * first field still takes the focus when the pop-up opens. It is a sticky
 * point of no height at the top right, so it stays in reach while the body
 * scrolls and takes no room from the content; the visible button hangs from
 * it. A pop-up drawn without padding (an image lightbox, p-0) gets the inset
 * back from the corner.
 */
export function PopupClose({ className, gap = true }: { className?: string; gap?: boolean }) {
  return (
    <DialogPrimitive.Close
      className={cn(
        "group/close sticky top-0 z-20 order-first self-end h-0 w-0 shrink-0 overflow-visible focus:outline-none disabled:pointer-events-none",
        gap ? "-mb-4" : "!m-0",
        className,
      )}
    >
      <span className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(255,255,255,0.06)] text-[#b1b7c1] opacity-80 transition-opacity group-hover/close:opacity-100 group-hover/close:text-white group-focus-visible/close:ring-2 group-focus-visible/close:ring-ring [.p-0>button>&]:right-3 [.p-0>button>&]:top-3">
        <X className="h-4 w-4" />
      </span>
      <span className="sr-only">Close</span>
    </DialogPrimitive.Close>
  );
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, onInteractOutside, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "popup-center fixed left-[50%] top-[50%] z-50 flex flex-col w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain translate-x-[-50%] translate-y-[-50%] gap-4 border border-[rgba(255,255,255,0.08)] border-t-[rgba(255,255,255,0.14)] bg-[rgba(0,0,0,0.35)] [backdrop-filter:blur(60px)_saturate(1.4)] rounded-[20px] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_24px_64px_rgba(0,0,0,0.55)] p-6 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]",
        className,
      )}
      // The design status bar lies over an open pop-up: pressing it leaves the pop-up as it is.
      onInteractOutside={(e) => { if (inDesignStatusBar(e)) e.preventDefault(); onInteractOutside?.(e); }}
      {...props}
    >
      {children}
      <PopupClose />
    </DialogPrimitive.Content>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-left", POPUP_HEADER, className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:flex-wrap sm:justify-end", POPUP_FOOTER, className)} {...props} />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold leading-none tracking-tight text-white", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-[#d1d5db]", className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
