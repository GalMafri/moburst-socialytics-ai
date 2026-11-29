// Copy of thought-leadership/common.ts; edit the source and run scripts/tl-copy-shared.mjs
// The few values the actions and the jobs both use.

export const IMAGE_BUCKET = "generated-media";
export const DEFAULT_CADENCE = { posts_per_week: 2, articles_per_month: 1 } as const;
export const PLAN_WEEKS = 4;

export function articleMarkdown(d: { hook: string; sections: Array<{ heading: string; body: string }> }): string {
  return [d.hook, ...d.sections.map((s) => `## ${s.heading}\n\n${s.body}`)].filter((x) => x && x.trim()).join("\n\n");
}
