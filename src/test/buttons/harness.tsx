/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// What every page's button test shares: the router, the query client, the
// probe the harness reads (requests, location, toasts) and the staff identity.
// Each test file mocks the supabase client, useAuth, the layout and the toasts
// itself (vi.mock is hoisted per file) and hands its `who` here.
import React from "react";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Backend } from "./fakeBackend";
import type { Probe } from "./pressEvery";

export interface Who { auth: any; b: Backend; toasts: any[]; href: string }

export const staffAuth = {
  isLoading: false, isAuthenticated: true, isMoburstStaff: true, isClient: false, isAdmin: true,
  canManageClients: true, canRunAnalysis: true, canDelete: true, userRole: "admin", isGosSession: false,
  user: { name: "Neria", email: "neria@moburst.com" }, refreshIdentity: async () => undefined,
};

function Where({ who }: { who: Who }) { who.href = useLocation().pathname + useLocation().search; return null; }

/** Renders `element` at `route` (a path pattern) opened at `at`, on a fresh query client. Other paths show a plain marker. */
export function mountPage(who: Who, element: React.ReactElement, route: string, at: string) {
  return () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}>
        <Where who={who} />
        <Routes>
          <Route path={route} element={element} />
          <Route path="*" element={<p>Somewhere else</p>} />
        </Routes>
      </MemoryRouter></QueryClientProvider>,
    );
  };
}

export const probeOf = (who: Who, ignore?: (c: Backend["calls"][number]) => boolean): Probe => ({
  requests: () => who.b.calls.filter((c) => !ignore?.(c)).length,
  recorded: () => who.b.calls.filter((c) => !ignore?.(c)).map((c) => `${c.kind}:${c.name}`),
  href: () => who.href,
  toasts: () => who.toasts.length,
});

export const describePress = (r: Array<{ path: string[]; near: string; changed: boolean; requested: boolean; navigated: boolean; toasted: boolean; native: boolean; started: boolean; said: boolean }>) =>
  r.map((p) => `${p.path.join(" > ")} [${p.near}]  changed=${p.changed} req=${p.requested} nav=${p.navigated} toast=${p.toasted} native=${p.native} started=${p.started} said=${p.said}`).join("\n");
