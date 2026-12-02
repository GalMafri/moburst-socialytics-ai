import * as React from "react";

import { cn } from "@/lib/utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /**
   * Grow with the text instead of scrolling inside a small box. A long field
   * in a scrolling panel otherwise catches the wheel, so the panel's own
   * buttons below it cannot be reached by scrolling over it.
   */
  autoGrow?: boolean;
}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, autoGrow = false, value, ...props }, ref) => {
  const own = React.useRef<HTMLTextAreaElement | null>(null);
  const setRef = (el: HTMLTextAreaElement | null) => {
    own.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  };
  React.useLayoutEffect(() => {
    const el = own.current;
    if (!autoGrow || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [autoGrow, value]);
  return (
    <textarea
      className={cn(
        "flex min-h-[80px] w-full input-glass rounded-xl text-white placeholder:text-[#b1b7c1] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[rgba(185,224,69,0.3)] disabled:cursor-not-allowed disabled:opacity-50",
        autoGrow && "resize-none overflow-hidden",
        className,
      )}
      ref={setRef}
      value={value}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";

export { Textarea };
