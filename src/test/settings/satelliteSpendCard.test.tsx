/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// The admin card for Satellite spending: the switch, the three caps, the linked sites and Save.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const w = vi.hoisted(() => ({ calls: [] as any[], state: null as any, admin: true, refuse: null as string | null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: w.admin }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: () => undefined, useToast: () => ({ toast: () => undefined }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: {
      invoke: async (name: string, opts: { body: any }) => {
        w.calls.push({ name, body: opts.body });
        if (opts.body.action === "spend.set") {
          if (w.refuse) return { data: { error: w.refuse }, error: { message: "refused", context: { status: 400 } } };
          if (opts.body.on !== undefined) w.state = { ...w.state, on: opts.body.on };
          if (opts.body.caps) w.state = { ...w.state, caps: { ...w.state.caps, ...opts.body.caps } };
        }
        return { data: w.state, error: null };
      },
    },
  },
}));

import { SatelliteSpendCard } from "@/components/settings/SatelliteSpendCard";

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><SatelliteSpendCard /></QueryClientProvider>);
};

beforeEach(() => {
  w.calls = []; w.admin = true; w.refuse = null;
  w.state = { on: false, caps: { sites: 10, posts_per_week: 5, platforms: 4 }, linked_sites: 3 };
});
afterEach(cleanup);

describe("Satellite spend card", () => {
  it("shows the switch off and the default caps", async () => {
    mount();
    expect(await screen.findByText("Satellite spending is off")).toBeTruthy();
    expect((screen.getByLabelText("Sites") as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText("Posts per platform per week") as HTMLInputElement).value).toBe("5");
    expect((screen.getByLabelText("Platforms per site") as HTMLInputElement).value).toBe("4");
    expect(screen.getByText(/3 sites linked/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getAllByText("Nothing changed yet.").length).toBeGreaterThan(0);
  });

  it("saves new caps", async () => {
    mount();
    const sites = (await screen.findByLabelText("Sites")) as HTMLInputElement;
    fireEvent.change(sites, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(w.calls.some((c) => c.body.action === "spend.set")).toBe(true));
    const set = w.calls.find((c) => c.body.action === "spend.set")!;
    expect(set.name).toBe("satellite");
    expect(set.body).toEqual({ action: "spend.set", on: true, caps: { sites: 25, posts_per_week: 5, platforms: 4 } });
    expect(await screen.findByText("Satellite spending is on")).toBeTruthy();
  });

  it("holds Save and names the range when a cap is out of range", async () => {
    mount();
    const sites = (await screen.findByLabelText("Sites")) as HTMLInputElement;
    fireEvent.change(sites, { target: { value: "501" } });
    expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getAllByText("Sites must be a whole number from 1 to 500.").length).toBeGreaterThan(0);
  });

  it("says so when the server refuses the save", async () => {
    w.refuse = "Satellite spend is an admin setting.";
    mount();
    fireEvent.click(await screen.findByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Not saved yet.")).toBeTruthy();
  });

  it("is not shown to staff who are not admins", async () => {
    w.admin = false;
    const { container } = mount();
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).toBe("");
    expect(w.calls).toEqual([]);
  });
});
