// @vitest-environment node
// Which in-app pipeline makes a kind of report, the pipeline registry, and the
// secrets each needs. With no app-capable pipeline whose secrets are set, the
// reason is given and the report waits.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { appPipeline } from "../../../functions/run-scheduled-jobs/pipelines/appPipeline";
import { makeRegistry, REGISTRY } from "../../../functions/_shared/pipelines/registry";
import { missingSecrets, PIPELINE_SECRETS } from "../../../functions/_shared/pipelines/secrets";
import { functionsDir } from "../../paths.ts";

const noEnv = () => undefined;
const keys = (...names: string[]) => (n: string) => (names.includes(n) ? "set" : undefined);
const SOCIAL_KEYS = ["ANTHROPIC_API_KEY", "SPROUT_CLIENT_ID", "SPROUT_CLIENT_SECRET"];
const REFUSED = { refused: expect.stringContaining("app-capable") };

describe("appPipeline", () => {
  const warn = vi.spyOn(console, "warn");
  beforeEach(() => { warn.mockReset().mockImplementation(() => {}); });

  it("gives no pipeline, and the reason, while a kind's secrets are missing", () => {
    for (const kind of ["social", "competitive", "linkedin_source"] as const) expect(appPipeline(kind, REGISTRY, noEnv)).toEqual(REFUSED);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it("makes the social report once Claude and Sprout are set; stored trends need no Apify token", () => {
    expect(appPipeline("social", REGISTRY, keys(...SOCIAL_KEYS)).pipeline?.name).toBe("social_v1");
    expect(appPipeline("social", REGISTRY, keys("ANTHROPIC_API_KEY", "APIFY_API_TOKEN"))).toEqual(REFUSED);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("makes the competitive analysis once Claude is set: its posts come from the stored profile reads", () => {
    expect(appPipeline("competitive", REGISTRY, keys("ANTHROPIC_API_KEY")).pipeline?.name).toBe("competitive_v1");
  });

  it("makes nothing of a kind this deployment has no writer for", () => {
    expect(appPipeline("social", makeRegistry(REGISTRY.all()), keys(...SOCIAL_KEYS))).toEqual(REFUSED);
  });
});

describe("registry", () => {
  it("registers the in-app LinkedIn source, competitive and social pipelines, and one shadow-only placeholder per kind, needing no secret", () => {
    expect(REGISTRY.all().map((d) => d.name).sort()).toEqual(["competitive_v1", "linkedin_source_v1", "placeholder_competitive", "placeholder_linkedin_source", "placeholder_social", "social_v1", "trends_v1"]);
    for (const d of REGISTRY.all().filter((x) => x.name.startsWith("placeholder_"))) {
      expect(d.modes).toEqual(["shadow"]);
      expect(d.appCapable).toBe(false);
      expect(d.secrets).toEqual([]);
    }
    expect(REGISTRY.get("linkedin_source_v1")).toMatchObject({ kind: "linkedin_source", modes: ["shadow", "app"], appCapable: true, secrets: [], awaitedSecrets: ["APIFY_API_TOKEN"] });
    expect(REGISTRY.get("competitive_v1")).toMatchObject({ kind: "competitive", modes: ["shadow", "app"], appCapable: true, secrets: ["ANTHROPIC_API_KEY"] });
    expect(REGISTRY.get("competitive_v1")?.awaitedSecrets).toBeUndefined();
    expect(REGISTRY.get("social_v1")).toMatchObject({ kind: "social", modes: ["shadow", "app"], appCapable: true, secrets: ["ANTHROPIC_API_KEY", "SPROUT_CLIENT_ID", "SPROUT_CLIENT_SECRET"] });
    expect(REGISTRY.get("social_v1")!.awaitedSecrets ?? []).toEqual([]);
  });

  it("refuses two pipelines with one name, a missing first step, and an app-capable pipeline without app mode", () => {
    const one = REGISTRY.get("placeholder_social")!;
    expect(() => makeRegistry([one, one])).toThrow("Two pipelines");
    expect(() => makeRegistry([{ ...one, first: "nope" }])).toThrow("does not define");
    expect(() => makeRegistry([{ ...one, appCapable: true }])).toThrow("does not allow app mode");
  });
});

describe("pipeline definitions", () => {
  it("write only through ctx.output and ctx.payloads, never straight to a table or storage", () => {
    const dir = join(functionsDir, "_shared", "pipelines", "definitions");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(join(dir, f), "utf8");
      expect(src, f).not.toMatch(/\.(insert|update|upsert|delete|remove|upload)\(/);
      expect(src, f).not.toMatch(/\.rpc\(|\.storage\b|createClient|SUPABASE_SERVICE_ROLE_KEY/);
    }
  });
});

describe("secrets", () => {
  it("names what each kind's real pipeline will read, with Claude and no OpenAI and no Gamma", () => {
    const all = Object.values(PIPELINE_SECRETS).flat().map((s) => s.name);
    expect(new Set(all)).toEqual(new Set(["ANTHROPIC_API_KEY", "SPROUT_CLIENT_ID", "SPROUT_CLIENT_SECRET", "APIFY_API_TOKEN"]));
    expect(all.some((n) => /OPENAI/i.test(n))).toBe(false);
    // Every one is set on the project (APIFY_API_TOKEN since 20 Oct 2026).
    expect(Object.values(PIPELINE_SECRETS).flat().filter((s) => !s.set)).toEqual([]);
    expect(PIPELINE_SECRETS.linkedin_source.map((s) => s.name)).toEqual(["APIFY_API_TOKEN"]);
  });

  it("lists the ones the environment lacks", () => {
    expect(missingSecrets(["A", "B", "C"], (n) => ({ A: "x", B: " " } as Record<string, string>)[n])).toEqual(["B", "C"]);
  });
});
