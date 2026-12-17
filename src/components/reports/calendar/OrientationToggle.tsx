import { Button } from "@/components/ui/button";
import type { Orientation } from "@/lib/carouselOrientation";

const CHOICES: Array<{ value: Orientation; label: string; hint: string }> = [
  { value: "vertical", label: "Vertical", hint: "Tall slides (4:5)" },
  { value: "horizontal", label: "Horizontal", hint: "Wide slides (16:9)" },
];

/**
 * Vertical or Horizontal for a LinkedIn carousel or document (17 Dec 2026).
 * Neither is pressed while the post has no choice: it is then made the way it
 * always was. The choice goes with the next design that is made and is kept on
 * the post.
 */
export function OrientationToggle({ value, onChange, held }: { value: Orientation | null; onChange: (v: Orientation) => void; held?: string | null }) {
  return (
    <div className="space-y-1.5">
      <div role="group" aria-label="Carousel shape" className="flex items-center gap-2">
        <span className="t-secondary shrink-0">Shape</span>
        {CHOICES.map((c) => (
          <Button key={c.value} data-track={`post.design.shape.${c.value}`} type="button" size="sm" variant={value === c.value ? "default" : "outline"}
            aria-pressed={value === c.value} title={c.hint} onClick={() => onChange(c.value)} disabled={!!held} why={held ?? null}>
            {c.label}
          </Button>
        ))}
      </div>
      <p className="t-secondary">{value ? "The next design is made in this shape." : "Not chosen yet: the next design is made square, as before."}</p>
    </div>
  );
}
