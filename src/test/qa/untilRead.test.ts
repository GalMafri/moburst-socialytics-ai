// QA 15 Dec 2026 (TL5): a control waits for the read that follows its change, but never for ever.
import { afterEach, describe, expect, it, vi } from "vitest";
import { READ_WAIT_MS, untilRead } from "@/lib/untilRead";
afterEach(() => vi.useRealTimers());

describe("untilRead", () => {
  it("returns as soon as the read lands", async () => {
    await expect(untilRead(Promise.resolve("rows"))).resolves.toBeUndefined();
  });
  it("swallows a failed read: the control is free and the screen says what it says", async () => {
    await expect(untilRead(Promise.reject(new Error("offline")))).resolves.toBeUndefined();
  });
  it("stops waiting after the cap when the read never lands", async () => {
    vi.useFakeTimers();
    let ended = false;
    void untilRead(new Promise(() => undefined)).then(() => { ended = true; });
    await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1);
    expect(ended).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(ended).toBe(true);
  });
});
