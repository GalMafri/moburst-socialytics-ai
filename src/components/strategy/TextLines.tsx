import { reflowParagraph } from "@/lib/prose";

/**
 * A strategy section kept as text (a 2 Nov version, or one saved from the
 * connector), one item per line. A line can be a whole paragraph the writer or
 * a person typed in one go, which read as a slab in a card (Lital, 2 Dec 2026).
 * A long line is broken on sentence boundaries into short paragraphs; no word
 * changes, only where the breaks fall.
 */
export function TextLines({ lines }: { lines: string[] }) {
  return (
    <ul className="space-y-3">
      {lines.map((line, i) => (
        <li key={i} className="space-y-2">
          {reflowParagraph(line, { min: 200, target: 160 }).map((p, j) => (
            <p key={j} className="t-read">{p}</p>
          ))}
        </li>
      ))}
    </ul>
  );
}
