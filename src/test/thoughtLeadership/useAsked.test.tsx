// QA 6 Dec 2026, TLS-06: a read asked for is never shown as under way again once it has finished.
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAsked } from "@/hooks/useThoughtLeadership";
describe("TLS-06", () => {
  it("does not hold a finished read as under way again when the status returns to ready within 5 minutes", () => {
    const { result, rerender } = renderHook(({ s }) => useAsked(s), { initialProps: { s: "ready" } });
    act(() => result.current.ask());
    expect(result.current.waiting).toBe(true);
    rerender({ s: "reading" });
    expect(result.current.waiting).toBe(false);
    rerender({ s: "ready" }); // the read finished
    expect(result.current.waiting).toBe(false);
  });
});
