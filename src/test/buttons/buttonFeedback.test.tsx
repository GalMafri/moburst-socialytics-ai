// The shared rules that make a press visible (QA 6 Dec 2026, "some buttons are
// not functional"): a busy button turns off at once and says so, a handler that
// returns its promise gets that for free, a turned-off button carries its
// reason, a Copy button says when the browser refused, an info icon answers a
// press. Fixed once in the shared pieces so every screen inherits it.

import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/hint";
import { HeldButton } from "@/components/thought-leadership/Held";
import { useCopy } from "@/hooks/useCopy";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

describe("a busy button", () => {
  it("turns off at once, says aria-busy and shows a spinner, and ignores a second press", () => {
    const press = vi.fn();
    render(<Button busy onClick={press}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button.querySelector("svg.animate-spin")).not.toBeNull();
    fireEvent.click(button);
    expect(press).not.toHaveBeenCalled();
  });

  it("adds no second spinner when its own label already shows one", () => {
    render(<Button busy><Loader2 className="animate-spin" />Saving</Button>);
    expect(screen.getByRole("button").querySelectorAll("svg.animate-spin")).toHaveLength(1);
  });

  it("is busy from the press until the handler's promise settles, with no flag of the screen's own", async () => {
    let finish: () => void = () => undefined;
    const press = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<Button onClick={press}>Start</Button>);
    const button = screen.getByRole("button", { name: "Start" });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button);
    expect(press).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    await waitFor(() => expect(button).not.toBeDisabled());
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it("stays a plain button when the handler returns nothing", () => {
    const press = vi.fn();
    render(<Button onClick={press}>Open</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.getByRole("button", { name: "Open" })).not.toBeDisabled();
    expect(press).toHaveBeenCalledTimes(1);
  });
});

describe("a turned-off button says why", () => {
  it("carries its reason for a screen reader and in a tooltip wrapper while turned off", () => {
    render(<Button disabled why="Give the token a name first.">Create</Button>);
    const button = screen.getByRole("button", { name: "Create" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Give the token a name first.");
  });

  it("draws the reason outside the card it sits in, which would cut it off", async () => {
    render(<div data-testid="card" className="overflow-hidden"><Button disabled why="This is the first image.">Earlier</Button></div>);
    const card = screen.getByTestId("card");
    fireEvent.focus(card.querySelector("[tabindex='0']")!);
    const reason = await screen.findByRole("tooltip");
    expect(reason).toHaveTextContent("This is the first image.");
    expect(card).not.toContainElement(reason);
  });

  it("adds nothing around an enabled button, or a turned-off one with no reason", () => {
    const { container, rerender } = render(<Button why="Give the token a name first.">Create</Button>);
    expect(container.querySelector("[tabindex='0']")).toBeNull();
    rerender(<Button disabled>Create</Button>);
    expect(container.querySelector("[tabindex='0']")).toBeNull();
  });

  it("is what a held button is: held with a reason, plain without one", () => {
    const { rerender } = render(<HeldButton why="Connect LinkedIn first.">Post</HeldButton>);
    expect(screen.getByRole("button", { name: "Post" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Post" })).toHaveAccessibleDescription("Connect LinkedIn first.");
    rerender(<HeldButton why={null}>Post</HeldButton>);
    expect(screen.getByRole("button", { name: "Post" })).not.toBeDisabled();
  });
});

describe("a Copy button answers", () => {
  it("says Copied once the write goes through", async () => {
    const { result } = renderHook(() => useCopy());
    await act(async () => { expect(await result.current.copy(async () => undefined)).toBe(true); });
    expect(result.current.copied).toBe(true);
    expect(result.current.line).toBeNull();
  });

  it("says Not copied yet when the browser refuses", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = renderHook(() => useCopy());
    await act(async () => { expect(await result.current.copy(async () => { throw new Error("denied"); })).toBe(false); });
    expect(result.current.copied).toBe(false);
    expect(result.current.line).toBe("Not copied yet.");
    await act(async () => { await result.current.copy(async () => undefined); });
    expect(result.current.line).toBeNull();
  });
});

describe("an info icon answers a press", () => {
  it("shows its detail when pressed and hides it when pressed again, as a tap on a screen with no hover needs", async () => {
    render(<InfoTip label="About the website" text="Read from the website." />);
    const icon = screen.getByRole("button", { name: "About the website" });
    fireEvent.click(icon);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Read from the website.");
    fireEvent.click(icon);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("still opens on focus and closes on blur, as before", async () => {
    render(<InfoTip label="About the website" text="Read from the website." />);
    const icon = screen.getByRole("button", { name: "About the website" });
    fireEvent.focus(icon);
    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    fireEvent.blur(icon);
    fireEvent.keyDown(icon, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });
});
