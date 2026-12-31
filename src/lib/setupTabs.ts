// The four tabs of a client's setup (31 Dec 2026; there were seven). A link
// to an old tab opens the one that holds its content now.

export type SetupTab = "basics" | "brand" | "competitors" | "advanced";

const TABS = new Map<string, SetupTab>([
  ["basics", "basics"], ["brand", "brand"], ["competitors", "competitors"], ["advanced", "advanced"],
  ["info", "basics"], ["sprout", "basics"], ["schedule", "basics"], ["strategy", "brand"], ["brief", "brand"], ["designs", "advanced"],
]);

/** The tab a link's `tab` opens; Basics for none, or one the page does not know. */
export function setupTab(param: string | null | undefined): SetupTab {
  return TABS.get(param ?? "") ?? "basics";
}
