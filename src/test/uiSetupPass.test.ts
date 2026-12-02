// UI pass, 2 Dec 2026 (Client setup, dashboard, settings, API, analytics).
// The owner saw names, handles, keywords, upload notes and tile labels cut off
// with an ellipsis, and section titles sitting in a band above a separate box.
// jsdom computes no Tailwind, so these read the class lists in the source:
// each line that shows a value people must read carries no `truncate` or
// `line-clamp`, and the analytics sections that hold one block are cards.

import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** The class list of the element whose JSX line contains `marker`. */
function classesAt(path: string, marker: string): string {
  const line = read(path).split("\n").find((l) => l.includes(marker));
  if (!line) throw new Error(`${path}: no line with ${marker}`);
  return line.match(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{cn\(([^)]*)\))/)?.slice(1).find(Boolean) ?? "";
}

const CUT = /\b(truncate|line-clamp-\d)\b/;

const NEVER_CUT: Array<[string, string]> = [
  // Client setup: the Sprout accounts, connected and not used.
  ["src/pages/ClientSetup.tsx", "{profile.name}</span>"],
  ["src/pages/ClientSetup.tsx", "@{profile.native_name}</span>"],
  ["src/components/onboarding/ParkedAccounts.tsx", "{account.profile_name}</span>"],
  ["src/components/onboarding/ParkedAccounts.tsx", "@{account.native_name}</span>"],
  ["src/components/clients/PublicProfiles.tsx", "@{r.handle}</span>"],
  // Uploads: the file and the sentence saying it is not uploaded yet.
  ["src/components/onboarding/BrandBookUpload.tsx", "{uploadedFileName}</span>"],
  ["src/components/onboarding/BrandBookUpload.tsx", "is not uploaded yet.</span>"],
  ["src/components/onboarding/StrategyDocUpload.tsx", "{name}</span>"],
  ["src/components/onboarding/StrategyDocUpload.tsx", "is not uploaded yet.</span>"],
  ["src/components/onboarding/LogoFileField.tsx", "is not uploaded yet.</span>"],
  ["src/components/onboarding/DesignReferencesUpload.tsx", "not uploaded yet.</span>"],
  ["src/components/onboarding/DesignSettingsCard.tsx", "{logo.pending.name} is not uploaded yet.</span>"],
  ["src/components/onboarding/DesignSettingsCard.tsx", "{otherWaiting} is not uploaded yet.</span>"],
  ["src/components/onboarding/ClientNotes.tsx", "are\"} not uploaded yet.</span>"],
  ["src/components/onboarding/ClientNotes.tsx", "className=\"t-body text-left"],
  // Competitors: the name of each chosen one and of each candidate.
  ["src/components/clients/CompetitorEditor.tsx", "title={name}>{name}</p>"],
  ["src/components/clients/CompetitorEditor.tsx", "{displayCompanyName(c.name)}</span>"],
  // Dashboard: the client's page tiles and the overview's figure names.
  ["src/components/dashboard/AdminDashboard.tsx", "\">{label}</span>"],
  ["src/components/dashboard/ClientOverview.tsx", "{m.label}</p>"],
  // Analytics: client names on the index, profile names on the page.
  ["src/pages/AnalyticsIndex.tsx", "{c.name}</div>"],
  ["src/pages/Analytics.tsx", "{p.name}</span>"],
  ["src/components/analytics/ConnectedProfiles.tsx", "{p.name}</span>"],
  // Settings: the clients and their Hub company names.
  ["src/components/HubCompanySync.tsx", "{c.name}</p>"],
  ["src/components/HubCompanySync.tsx", "{c.hub_company_name}</span>"],
];

describe("values people read are never cut off", () => {
  it.each(NEVER_CUT)("%s: %s wraps", (path, marker) => {
    expect(classesAt(path, marker)).not.toMatch(CUT);
  });

  it("keyword and trend chips wrap a long phrase inside the card", () => {
    for (const [path, marker] of [
      ["src/pages/ClientSetup.tsx", "aria-label={`Remove keyword"],
      ["src/components/clients/TrendsWeTrack.tsx", "aria-label={`Remove ${spec.noun}"],
    ] as const) {
      const lines = read(path).split("\n");
      const at = lines.findIndex((l) => l.includes(marker));
      const badge = lines.slice(Math.max(0, at - 3), at).reverse().find((l) => l.includes("<Badge")) ?? "";
      expect(badge, path).toMatch(/max-w-full/);
      expect(badge, path).toMatch(/\[overflow-wrap:anywhere\]/);
    }
  });

  it("a top post's caption is read in full when asked", () => {
    const text = read("src/pages/Analytics.tsx");
    expect(text).toMatch(/aria-expanded=\{captionOpen/);
  });
});

describe("cramped inputs get the room their placeholder needs", () => {
  it("the competitor slots are two to a row until the screen is wide", () => {
    expect(classesAt("src/components/clients/CompetitorEditor.tsx", 'aria-label="Chosen competitors"')).toMatch(/sm:grid-cols-2 xl:grid-cols-3/);
  });

  it("the competitor handle box keeps a usable width and wraps its buttons below", () => {
    const text = read("src/components/clients/CompetitorEditor.tsx");
    expect(text).toMatch(/placeholder="handle or profile link"\s*\n\s*className="h-9 min-w-\[12rem\] flex-1"/);
  });
});

describe("sections that hold one block are one card", () => {
  it("analytics draws its single-block sections as cards", () => {
    const text = read("src/pages/Analytics.tsx");
    for (const id of ['id="mom"', 'id="over-time"', 'id="engagement-rate"', 'id="history"', "-by-profile`", "-top-posts`"]) {
      const line = text.split("\n").find((l) => l.includes("<Section") && l.includes(id)) ?? "";
      expect(line, id).toMatch(/layout="card"/);
    }
  });
});

describe("pop-ups fit the window", () => {
  it("the create token dialog scrolls inside itself", () => {
    expect(read("src/components/api/TokensCard.tsx")).toMatch(/max-h-\[calc\(100dvh-2rem\)\] overflow-y-auto/);
  });
});
