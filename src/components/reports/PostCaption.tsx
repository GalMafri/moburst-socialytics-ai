import { useState } from "react";
import { cn } from "@/lib/utils";

/** Up to this long a caption is shown whole; anything longer opens with "Show full caption". */
const SHORT = 160;

/**
 * A post's caption on a card (top posts, trend posts, competitor posts, the
 * feed). It used to be cut at two to four lines with no way to read the rest
 * (Lital, 2 Dec 2026: "weird cut off text"). A short caption is shown whole; a
 * long one starts at three lines with a button that opens it in place, so a
 * grid of cards keeps an even rhythm and every word is one press away. A PDF
 * prints it whole (exportPdf unclamps, and the button is never printed).
 */
export function PostCaption({ text, empty = "No caption.", className }: { text: string | null | undefined; empty?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const caption = String(text ?? "").trim();
  if (!caption) return <p className={cn("t-body text-[#b1b7c1]", className)}>{empty}</p>;
  const long = caption.length > SHORT;
  return (
    <div className={cn("space-y-1", className)}>
      <p className={cn("t-body whitespace-pre-line break-words", long && !open && "line-clamp-3")}>{caption}</p>
      {long && (
        <button type="button" data-print="hide" className="t-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Show less" : "Show full caption"}
        </button>
      )}
    </div>
  );
}
