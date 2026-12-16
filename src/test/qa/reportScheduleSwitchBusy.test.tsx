/* eslint-disable @typescript-eslint/no-explicit-any -- Partial doubles. */
// QA 15 Dec 2026 (TL5, same pattern): the two report-schedule switches in Client Setup were free again as soon as the
// save was answered, while the schedules were still being read again, so a switch showed its old state and could be
// pressed on it. It now stays busy until the schedules have been read again.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const f = vi.hoisted(() => ({ scheduleReads: 0, saved: 0, release: () => {}, gate: null as null | Promise<void> }));
vi.mock("sonner", () => ({ toast: Object.assign(() => undefined, { success: () => undefined, error: () => undefined }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isMoburstStaff: true, isAdmin: true, isClient: false }) }));
vi.mock("@/lib/strategyOnly", () => ({ useStrategyOnlyClients: () => Object.assign(new Set<string>(), { isLoading: false }) }));
vi.mock("@/lib/quietSend", async (orig) => ({ ...(await orig<any>()), sendQuietly: (send: any) => Promise.resolve(send()) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (table: string) => {
  const q: any = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: () => q,
    update: () => ({ eq: async () => { f.saved++; return { error: null, data: null }; } }),
    upsert: async () => { f.saved++; return { error: null, data: null }; },
    then(ok: any, bad: any) {
      if (table === "report_schedules") {
        f.scheduleReads++;
        const rows = [{ id: "s1", client_id: "c1", report_kind: "social", is_active: true, next_run_at: "2027-01-07T07:15:00Z", last_result: null }];
        const answer = { data: rows, error: null };
        return (f.scheduleReads > 1 && f.gate ? f.gate.then(() => answer) : Promise.resolve(answer)).then(ok, bad);
      }
      return Promise.resolve({ data: table === "competitive_reports" ? [] : null, error: null }).then(ok, bad);
    } };
  return q;
} } }));
import { ReportScheduleManager } from "@/pages/ClientSetup";
afterEach(() => { cleanup(); Object.assign(f, { scheduleReads: 0, saved: 0, gate: null }); });

describe("TL5 a report-schedule switch stays busy until the schedules are read again", () => {
  it("is off while the read after the save is going, and back once it lands", async () => {
    f.gate = new Promise<void>((r) => { f.release = r; });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter><ReportScheduleManager clientId="c1" /></MemoryRouter></QueryClientProvider>);
    const sw = await screen.findByRole("switch", { name: "Monthly social report on or off" });
    expect(sw).not.toBeDisabled();
    fireEvent.click(sw);
    await waitFor(() => expect(f.saved).toBe(1));
    await new Promise((r) => setTimeout(r, 30));
    // Saved; the schedules are still being read again.
    expect(f.scheduleReads).toBe(2);
    expect(screen.getByRole("switch", { name: "Monthly social report on or off" })).toBeDisabled();
    f.release();
    await waitFor(() => expect(screen.getByRole("switch", { name: "Monthly social report on or off" })).not.toBeDisabled());
  });
});
