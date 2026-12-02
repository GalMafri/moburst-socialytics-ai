/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// QA 2 Dec 2026, L9: Settings > Hub company mapping said "No clients yet" for a
// workspace of 20 clients. The screen named the logo embed and the shared
// reader added it again; the database refused a select naming it twice (400),
// and the failed read was shown as an empty list.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const f = vi.hoisted(() => ({ selects: [] as string[], fail: false }));
vi.mock("@/integrations/supabase/client", () => {
  const chain: any = {
    select: (s: string) => { f.selects.push(s); return chain; },
    is: () => chain, in: () => chain, eq: () => chain,
    order: () => Promise.resolve(f.fail ? { data: null, error: { message: "column specified more than once" } } : { data: [{ id: "c1", name: "Moburst", hub_company_name: null, logo_url: null }], error: null }),
  };
  return { supabase: { from: () => chain } };
});
vi.mock("@/utils/hubAuth", () => ({ getHubToken: () => null }));

import { fetchActiveClients, LOGO_SURFACE_SELECT } from "@/lib/activeClients";
import { HubCompanySync } from "@/components/HubCompanySync";

afterEach(() => { cleanup(); f.selects = []; f.fail = false; });

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={qc}><HubCompanySync /></QueryClientProvider>);
};

describe("the active clients' read", () => {
  it("names the logo embed once, also when the caller already names it", async () => {
    await fetchActiveClients(`id, name, ${LOGO_SURFACE_SELECT}`);
    expect(f.selects.at(-1)!.split("design_brand_settings(").length - 1).toBe(1);
  });
});

describe("Hub company mapping", () => {
  it("lists the clients", async () => {
    mount();
    expect(await screen.findByText("Moburst")).toBeTruthy();
    expect(f.selects.every((s) => s.split("design_brand_settings(").length - 1 === 1)).toBe(true);
  });

  it("never shows a failed read as 'No clients yet'", async () => {
    f.fail = true;
    mount();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("No clients yet")).toBeNull();
  });
});
