/* eslint-disable @typescript-eslint/no-explicit-any -- Partial query doubles. */
// Client setup, "Share Facebook and Instagram posts": off to start, saved at once, and back to what it was when it is
// not saved.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const f = vi.hoisted(() => ({ update: vi.fn(), answer: null as any }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ update: (v: any) => { f.update(v); return { eq: () => ({ select: () => f.answer }) }; } }) } }));
vi.mock("@/lib/quietSend", () => ({ sendQuietly: (send: () => Promise<unknown>) => send(), writeResendable: () => false }));

import { SharePostsSwitch } from "@/components/onboarding/SharePostsSwitch";

const box = () => screen.getByRole("switch", { name: "Make one post for both" });
beforeEach(() => { f.update.mockReset(); });
afterEach(cleanup);

describe("one post for both in weekly plans", () => {
  it("shows what is saved, and saves a change at once", async () => {
    let answer!: (v: unknown) => void;
    f.answer = new Promise((r) => { answer = r; });
    const onSaved = vi.fn();
    render(<SharePostsSwitch clientId="c1" on={false} onSaved={onSaved} />);
    expect(box()).not.toBeChecked();
    fireEvent.click(box());
    expect(f.update).toHaveBeenCalledWith({ share_meta_posts: true });
    expect(box()).toBeChecked();
    expect(box()).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    await act(async () => { answer({ data: [{ id: "c1" }], error: null }); });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it.each([["an error", { data: null, error: { message: "no" } }], ["no row changed", { data: [], error: null }]])("goes back when it is not saved: %s", async (_, result) => {
    f.answer = Promise.resolve(result);
    const onSaved = vi.fn();
    render(<SharePostsSwitch clientId="c1" on onSaved={onSaved} />);
    fireEvent.click(box());
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Not saved yet."));
    expect(box()).toBeChecked();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
