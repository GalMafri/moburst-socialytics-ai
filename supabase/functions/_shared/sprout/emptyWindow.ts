// Sprout's answer for a page with nothing in the window asked for.
//
// Live check, 30 Dec 2026: from late December, analytics/profiles answers a
// window in which a page has no figures with a row that names the page and has
// no day, where it used to send no row. The readers took it for bad data and
// refused the client's whole read: Answerburst's Analytics (its comparison
// reached back before its pages had figures) and the weekly feed of BetterBee,
// Buzznow and Uproar (a page with no follower reading in the last days).
//
// Such a row says "nothing here", so every reader leaves it out, as if Sprout
// had sent no row. A row with no day that does carry a figure is not one: its
// figure belongs to no day, so the readers still refuse it.

/** True for a row with no day and no figure: Sprout has nothing for the page in the window. */
export function isEmptyWindowRow(row: { dimensions?: Record<string, unknown> | null; metrics?: Record<string, unknown> | null } | null | undefined): boolean {
  const dimensions = row?.dimensions ?? {};
  const field = Object.keys(dimensions).find((key) => key.startsWith("reporting_period"));
  if (field && String(dimensions[field] ?? "").trim()) return false;
  return Object.values(row?.metrics ?? {}).every(noFigure);
}

const noFigure = (value: unknown): boolean =>
  value === null || value === undefined || value === "" || Number(value) === 0 ||
  (typeof value === "object" && Object.values(value as object).every(noFigure));
