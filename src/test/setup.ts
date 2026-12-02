import "@testing-library/jest-dom";

// The full suite runs about 330 files on parallel workers, and a screen's
// mocked reads can take more than Testing Library's default 1 second to land
// under that load (two Trends screen tests failed that way on 9 Nov 2026).
// Every findBy and waitFor waits up to 4 seconds; a passing test is no slower.
if (typeof window !== "undefined") {
  const { cleanup, configure } = await import("@testing-library/react");
  configure({ asyncUtilTimeout: 4000 });
  // Every test leaves an empty page. Testing Library registers its own cleanup only once per process, when the
  // package is first loaded, so with several files in one process (the one-worker run, singleFork) every file after
  // the first kept the screens of its earlier tests: Trends counted 7 example posts for 5, Usage found "No data"
  // twice (29 Nov 2026). This setup file runs for each test file, so the cleanup holds in any pool.
  afterEach(() => cleanup());
  // What a screen kept for the tab (the Dashboard's last chosen client, rememberedClient.ts) is not carried
  // from one test to the next (2 Dec 2026).
  afterEach(() => { try { window.sessionStorage.clear(); } catch { /* no storage */ } });
}

if (typeof window !== "undefined") Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});
