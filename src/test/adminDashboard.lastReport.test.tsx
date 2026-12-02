// QA 2 Dec 2026, F2-08: the selected client's "Last report <date> · N reports" names and counts finished
// monthly reports only. A run that failed or is still running is not a report.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/components/dashboard/ClientOverview", () => ({ ClientOverview: () => null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ canManageClients: false, canRunAnalysis: true, canDelete: true }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
  removeChannel: vi.fn(),
  from: () => ({ select: () => ({ order: async () => ({ data: [{
    id: "a", name: "Alpha", archived_at: null, primary_platforms: [], competitive_reports: [],
    reports: [
      { id: "ok", status: "completed", created_at: "2026-11-03T08:00:00Z" },
      { id: "bad1", status: "failed", created_at: "2026-12-01T08:00:00Z" },
      { id: "bad2", status: "failed", created_at: "2026-12-01T09:00:00Z" },
    ],
  }], error: null }) }) }),
  storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }) }) },
} }));
import { AdminDashboard } from "@/components/dashboard/AdminDashboard";

describe("F2-08 the card's last report line", () => {
  it("names the last finished report and counts finished reports only", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AdminDashboard /></MemoryRouter></QueryClientProvider>);
    const line = await screen.findByText(/Last report/);
    expect(line.textContent).toMatch(/· 1 report\b/); // the two failed runs are not reports
    expect(line.textContent).not.toMatch(/Dec/); // the newest finished one is Nov 3
  });
});
