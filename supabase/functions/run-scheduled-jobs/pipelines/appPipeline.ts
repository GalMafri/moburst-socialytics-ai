// The in-app pipeline that makes a kind of report in this deployment: an
// app-capable one with all its secrets set. With none, the reason is given for
// the logs and the caller tries again later (dispatch.ts).

import type { Registry } from "../../_shared/pipelines/registry.ts";
import type { PipelineDefinition, ReportKind } from "../../_shared/pipelines/types.ts";

export function appPipeline(kind: ReportKind, registry: Registry, env: (name: string) => string | undefined): { pipeline?: PipelineDefinition; refused?: string } {
  const pipeline = registry.forKind(kind, "app", env);
  if (pipeline) return { pipeline };
  const refused = `No app-capable ${kind} pipeline with its secrets set is in this deployment.`;
  console.warn(`[pipelines] ${refused}`);
  return { refused };
}
