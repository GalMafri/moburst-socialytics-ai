/**
 * The telemetry name of one control inside a shared component that is given a base name: `trackSub("post.design.delete",
 * "cancel")` is "post.design.delete.cancel". No base, no name. The suffix is a fixed word written in the component,
 * never data (see the rule in src/lib/telemetry.ts and src/test/telemetry/namedControls.test.tsx).
 */
export function trackSub(base: string | undefined, suffix: string): string | undefined {
  return base ? `${base}.${suffix}` : undefined;
}
