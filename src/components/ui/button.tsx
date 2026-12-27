import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { Tooltip, TooltipContent, TooltipPortal, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// The gap between icon and label is the button's own (gap-2), and every icon
// is 16px: icon margins (mr-1, ml-2) and sizes (h-3.5) written at call sites
// are ignored on purpose, so one button looks the same on every screen.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[8px] text-[15px] font-bold tracking-[-0.3px] leading-[20px] transition-all duration-200 ease-out press-effect cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:m-0",
  {
    variants: {
      variant: {
        default: "bg-[#b9e045] text-black hover:bg-[#c5e85c] shadow-[0px_10px_15px_0px_#3a441d]",
        destructive: "bg-[rgba(239,68,68,0.2)] text-red-400 hover:bg-[rgba(239,68,68,0.3)]",
        outline: "border border-[rgba(255,255,255,0.1)] bg-[rgba(21,23,28,0.2)] text-white hover:bg-[rgba(255,255,255,0.06)] font-medium",
        secondary: "bg-[rgba(255,255,255,0.08)] text-white hover:bg-[rgba(255,255,255,0.14)] font-medium",
        ghost: "border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.04)] text-white hover:bg-[rgba(255,255,255,0.10)] hover:border-[rgba(255,255,255,0.2)] font-medium",
        link: "text-[#b9e045] underline-offset-4 hover:underline font-medium",
      },
      size: {
        default: "h-[40px] px-[20px]",
        sm: "h-[36px] px-[12px]",
        lg: "h-[44px] px-[32px]",
        icon: "h-10 w-10",
        // Square icon button at the height of a sm button, for rows of sm
        // buttons (row menus, remove buttons). Replaces h-8/h-9 w-8/w-9 p-0.
        "icon-sm": "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /**
   * Why the button cannot be pressed right now, said while it is turned off
   * (QA 6 Dec 2026: "some buttons are not functional"). A turned-off button
   * takes no pointer or focus, so a tooltip wrapper carries the reason and a
   * screen reader reads it with the button. Pass null while the button is ready
   * (the button then keeps its place in the page); leave it out when the button
   * can never be held. Leave it null also when the button's own
   * label already says (a busy label) or when it is enabled.
   */
  why?: string | null;
  /** An action is under way: the button turns off at once, shows a spinner and says aria-busy. */
  busy?: boolean;
}

/** True when something in the children already shows a spinner, so the button adds none. */
function showsSpinner(node: React.ReactNode): boolean {
  let found = false;
  React.Children.forEach(node, (child) => {
    if (found || !React.isValidElement(child)) return;
    const props = child.props as { className?: unknown; children?: React.ReactNode };
    if (child.type === Loader2 || (typeof props.className === "string" && props.className.includes("animate-spin")) || showsSpinner(props.children)) found = true;
  });
  return found;
}

const isThenable = (v: unknown): v is PromiseLike<unknown> => !!v && typeof (v as PromiseLike<unknown>).then === "function";

/** The layout classes a button carries that its tooltip wrapper must carry too, so a turned-off button keeps its place. */
const wrapperClasses = (className?: string) => (className ?? "").split(/\s+/).filter((c) => /^(w-full|flex-1|ml-auto|mr-auto|self-|shrink-0|justify-self-)/.test(c)).join(" ");

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, why, busy = false, onClick, disabled, children, ...props }, ref) => {
    const id = React.useId();
    // A press that returns its promise (an async handler) shows its own busy state until it settles.
    const [running, setRunning] = React.useState(false);
    // The reason's tooltip is always controlled, so a button that turns from held to ready never switches modes.
    const [tipOpen, setTipOpen] = React.useState(false);
    const mounted = React.useRef(true);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const isBusy = busy || running;
    const saying = !!disabled && !!why && !asChild;

    const press = onClick && !asChild
      ? (e: React.MouseEvent<HTMLButtonElement>) => {
          if (isBusy) return;
          const out: unknown = onClick(e);
          if (!isThenable(out)) return;
          setRunning(true);
          const done = () => { if (mounted.current) setRunning(false); };
          // A failure still reaches whoever handles it (the page's status line, or the console): only the busy state ends here.
          out.then(done, (err) => { done(); throw err; });
        }
      : onClick;

    const Comp = asChild ? Slot : "button";
    const content = asChild ? children : (
      <>
        {isBusy && !showsSpinner(children) && <Loader2 className="animate-spin" aria-hidden />}
        {children}
      </>
    );
    const button = (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        onClick={press}
        disabled={asChild ? disabled : disabled || isBusy}
        aria-busy={isBusy || undefined}
        aria-describedby={saying ? id : props["aria-describedby"]}
        {...props}
      >
        {content}
      </Comp>
    );
    // No `why` given: the plain button. With `why` (even null) the button always sits in the same wrapper, so it is the same
    // element whether it is held or ready; the wrapper takes no space (display: contents) until the button says why.
    if (why === undefined || asChild) return button;
    return (
      <TooltipProvider delayDuration={150}>
        <Tooltip open={saying && tipOpen} onOpenChange={setTipOpen}>
          <TooltipTrigger asChild>
            {/* A turned-off button takes no pointer or focus, so its wrapper carries the tooltip. */}
            <span tabIndex={saying ? 0 : undefined} className={saying ? cn("inline-flex rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", wrapperClasses(className)) : "contents"}>
              {button}
              {saying && <span id={id} className="sr-only">{why}</span>}
            </span>
          </TooltipTrigger>
          {/* Drawn on the page itself: a card or pop-up that hides what runs past its edge would cut the reason off. */}
          <TooltipPortal>
            <TooltipContent side="top" className="max-w-[280px] text-[13px] leading-[18px]">{why}</TooltipContent>
          </TooltipPortal>
        </Tooltip>
      </TooltipProvider>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
