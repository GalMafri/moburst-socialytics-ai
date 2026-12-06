// supabase/functions/_shared/design-prompts/personShape.ts
//
// The shape of a thought leadership person's image. 6 Dec 2026, owner: the
// remade images were "fully off-brand for that person". One cause: every post
// image was 16:9 (the LinkedIn feed default), while Gilad Bechar posts square
// cards. A person's card now takes the shape of the person's own graphics, and
// an AI photo the shape of the person's own photos. An article's cover stays
// the cover's shape (it is cropped by LinkedIn to about 1.91:1).

/** The shapes a post image can take on LinkedIn, all of which the image model accepts. */
export const POST_ASPECTS = ["1:1", "4:5", "5:4", "4:3", "3:2", "16:9"] as const;

const ratioOf = (aspect: string): number => {
  const [w, h] = aspect.split(":").map(Number);
  return w / h;
};

/** The allowed shape nearest to a picture's width and height (by ratio, on a log scale). Null for a size that is not a picture. */
export function snapAspect(width: number, height: number, allowed: readonly string[] = POST_ASPECTS): string | null {
  if (!(width > 0) || !(height > 0)) return null;
  const r = Math.log(width / height);
  let best: string | null = null;
  let gap = Infinity;
  for (const a of allowed) {
    const d = Math.abs(Math.log(ratioOf(a)) - r);
    if (d < gap - 1e-9) {
      gap = d;
      best = a;
    }
  }
  return best;
}

/** The shape most of these pictures share (the first one's on a tie); null with no readable sizes. */
export function commonAspect(sizes: Array<readonly [number, number] | null | undefined>, allowed: readonly string[] = POST_ASPECTS): string | null {
  const counts = new Map<string, number>();
  for (const s of sizes) {
    const a = s ? snapAspect(s[0], s[1], allowed) : null;
    if (a) counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [a, n] of counts) if (!best || n > counts.get(best)!) best = a;
  return best;
}

/** A stored shape kept only when it is one the image can take. */
export const validAspect = (v: unknown): string | null => (typeof v === "string" && (POST_ASPECTS as readonly string[]).includes(v) ? v : null);

export interface PersonAspectInput {
  kind: "post" | "article";
  style: "card" | "photo";
  /** The sizes of the person's graphics sent with this image. */
  refSizes: Array<readonly [number, number] | null>;
  /** The shape of the person's own photos, learned with their look. */
  photoAspect: string | null;
  /** The surface's own shape (platformDesignSpec), used when the person's own posts say nothing. */
  fallback: string;
}

export function personAspect(i: PersonAspectInput): string {
  if (i.kind === "article") return i.fallback;
  if (i.style === "photo") return validAspect(i.photoAspect) ?? i.fallback;
  return commonAspect(i.refSizes) ?? i.fallback;
}
